import workletUrl from "../worklets/captureProcessor.ts?worker&url";
import {
  STANDARD_REDUNDANCY_COUNT,
  buildPairingFragment,
  buildSessionUrl,
  createControlLineDecoder,
  decodeBase64Url,
  decodeDatagram,
  encodeAudioDatagram,
  encodeControlMessage,
  encodePing,
  normalizeCertHashes,
  pairingExpired,
  type ReceiverTarget,
} from "./protocol";
import type { AudioSettings } from "./storage";

export type SenderState =
  | "idle"
  | "connecting"
  | "pending"
  | "active"
  | "standby"
  | "reconnecting"
  | "denied"
  | "expired"
  | "error";

export interface SenderSessionOptions {
  target: ReceiverTarget;
  deviceId: string;
  deviceName: string;
  settings: AudioSettings;
  onState(state: SenderState): void;
  onStatus(key: string, args?: unknown[], level?: string): void;
  onTargetChanged(target: ReceiverTarget): void;
  onLevel(level: number): void;
  onLatency(latency: number): void;
  onLoss(packets: number, concealed: number): void;
  onReconnectHint(show: boolean): void;
  onLocalNetworkHint(show: boolean): void;
  onExpired(): void;
  onStopped(): void;
}

interface ActiveConnection {
  transport: WebTransport;
  datagramWriter: WritableStreamDefaultWriter<Uint8Array>;
  controlWriter: WritableStreamDefaultWriter<Uint8Array> | null;
  pinger: ReturnType<typeof setInterval> | null;
  sequence: number;
  history: Uint8Array[];
  maxDatagramSize: number | undefined;
  closed: boolean;
}

interface StatusMessage {
  type?: unknown;
  state?: unknown;
  cert_hashes?: unknown;
  cert_hashes_valid_until?: unknown;
  receiver_name?: unknown;
  device_token?: unknown;
  packets?: unknown;
  concealed?: unknown;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return String(error);
}

function errorName(error: unknown): string | null {
  if (error && typeof error === "object" && "name" in error) {
    return String(error.name);
  }
  return null;
}

export function createSenderSession(options: SenderSessionOptions) {
  const target = options.target;
  let settings = { ...options.settings };
  let deviceName = options.deviceName;
  let wantRunning = true;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectFailures = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectCountdownTimer: ReturnType<typeof setInterval> | null = null;
  let stream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let encoder: AudioEncoder | null = null;
  let wakeLock: WakeLockSentinel | null = null;
  let activeConnection: ActiveConnection | null = null;
  let latestPackets: number | null = null;
  let latestConcealed: number | null = null;
  let stoppedCallbackCalled = false;

  function setState(state: SenderState): void {
    options.onState(state);
  }

  function clearReconnectTimers(): void {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (reconnectCountdownTimer !== null) {
      clearInterval(reconnectCountdownTimer);
      reconnectCountdownTimer = null;
    }
  }

  async function closeTransport(
    connection: ActiveConnection | null,
    { sendBye = false, reason = "user_stop" }: { sendBye?: boolean; reason?: string } = {},
  ): Promise<void> {
    if (!connection || connection.closed) return;
    connection.closed = true;
    if (connection.pinger !== null) clearInterval(connection.pinger);
    if (activeConnection === connection) activeConnection = null;

    if (sendBye && connection.controlWriter) {
      try {
        await Promise.race([
          connection.controlWriter.write(encodeControlMessage({ type: "bye", reason })),
          new Promise<void>((resolve) => setTimeout(resolve, 300)),
        ]);
        await Promise.race([
          connection.controlWriter.close(),
          new Promise<void>((resolve) => setTimeout(resolve, 200)),
        ]);
      } catch {
      }
    }
    try {
      connection.datagramWriter.releaseLock();
    } catch {}
    try {
      connection.controlWriter?.releaseLock();
    } catch {}
    try {
      connection.transport.close();
    } catch {}
  }

  async function releaseAudioResources(): Promise<void> {
    if (workletNode) {
      workletNode.port.onmessage = null;
      try {
        workletNode.disconnect();
      } catch {
        workletNode = null;
      }
      workletNode = null;
    }
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    if (encoder) {
      try {
        encoder.close();
      } catch {
        encoder = null;
      }
      encoder = null;
    }
    if (audioContext) {
      try {
        await audioContext.close();
      } catch {
        audioContext = null;
      }
      audioContext = null;
    }
    if (wakeLock) {
      try {
        await wakeLock.release();
      } catch {
        wakeLock = null;
      }
      wakeLock = null;
    }
    options.onLevel(0);
  }

  async function stopAll(
    { sendBye = true, keepStatus = false }: { sendBye?: boolean; keepStatus?: boolean } = {},
  ): Promise<void> {
    if (stopped) return;
    stopped = true;
    wantRunning = false;
    clearReconnectTimers();
    reconnectFailures = 0;
    options.onReconnectHint(false);
    await closeTransport(activeConnection, { sendBye });
    await releaseAudioResources();
    if (!keepStatus) {
      setState("idle");
      options.onStatus("statusStopped");
    }
    if (!stoppedCallbackCalled) {
      stoppedCallbackCalled = true;
      options.onStopped();
    }
  }

  async function setupAudio({ preserveStatus = false }: { preserveStatus?: boolean } = {}): Promise<void> {
    if (!preserveStatus) {
      setState("connecting");
      options.onStatus("statusOpeningMic");
    }

    let microphoneStream: MediaStream;
    try {
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: settings.ns,
          autoGainControl: settings.agc,
        },
      });
      stream = microphoneStream;
    } catch (error) {
      if (stopped || !wantRunning) return;
      setState("error");
      options.onStatus("statusMicError", [errorMessage(error)], "error");
      throw error;
    }
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }

    const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
    audioContext = context;
    if (context.state === "suspended") await context.resume();
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }

    await context.audioWorklet.addModule(workletUrl);
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }

    const source = context.createMediaStreamSource(microphoneStream);
    const frameSamples = 48 * settings.frameMs;
    const node = new AudioWorkletNode(context, "capture", {
      processorOptions: { frame: frameSamples },
    });
    workletNode = node;
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(workletNode).connect(mute).connect(audioContext.destination);

    const audioEncoder = new AudioEncoder({
      output(chunk) {
        const connection = activeConnection;
        if (!connection || connection.closed) return;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        connection.history.unshift(data);
        if (connection.history.length > STANDARD_REDUNDANCY_COUNT) {
          connection.history.length = STANDARD_REDUNDANCY_COUNT;
        }
        const packet = encodeAudioDatagram({
          frameMs: settings.frameMs,
          seq: connection.sequence,
          timestampMs: Math.floor(performance.now()) >>> 0,
          frames: connection.history,
          ...(connection.maxDatagramSize === undefined
            ? {}
            : { maxDatagramSize: connection.maxDatagramSize }),
        });
        connection.sequence = (connection.sequence + 1) >>> 0;
        connection.datagramWriter.write(packet).catch(() => {});
      },
      error(error) {
        setState("error");
        options.onStatus("statusEncoderError", [error.message || String(error)], "error");
      },
    });
    encoder = audioEncoder;

    const config = {
      codec: "opus",
      sampleRate: 48_000,
      numberOfChannels: 1,
      bitrate: 32_000,
      opus: {
        frameDuration: settings.frameMs * 1_000,
        complexity: 9,
        usedtx: false,
        useinbandfec: false,
      },
    } as AudioEncoderConfig & {
      opus: {
        frameDuration: number;
        complexity: number;
        usedtx: boolean;
        useinbandfec: boolean;
      };
    };
    const support = await AudioEncoder.isConfigSupported(config);
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }
    if (!support.supported) {
      audioEncoder.configure({
        codec: "opus",
        sampleRate: 48_000,
        numberOfChannels: 1,
        bitrate: 32_000,
      });
    } else {
      audioEncoder.configure(config);
    }

    let timestampUs = 0;
    node.port.onmessage = (event: MessageEvent) => {
      const pcm = event.data as Float32Array;
      let peak = 0;
      for (const sample of pcm) {
        peak = Math.max(peak, Math.abs(sample));
      }
      options.onLevel(Math.min(1, peak * 1.4));
      if (!encoder || encoder.state !== "configured") return;
      const audioData = new AudioData({
        format: "f32",
        sampleRate: 48_000,
        numberOfFrames: pcm.length,
        numberOfChannels: 1,
        timestamp: timestampUs,
        data: new Float32Array(pcm).buffer,
      });
      timestampUs += Math.round((pcm.length / 48_000) * 1_000_000);
      encoder.encode(audioData);
      audioData.close();
    };

    try {
      wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
    } catch {
      wakeLock = null;
    }
    if (stopped || !wantRunning) await releaseAudioResources();
  }

  async function restartAudioPipeline(): Promise<void> {
    if (stopped || !wantRunning) return;
    await releaseAudioResources();
    if (activeConnection) activeConnection.history = [];
    await setupAudio({ preserveStatus: true });
  }

  async function openWebTransport(): Promise<WebTransport | null> {
    const optionsForTransport: WebTransportOptions = { congestionControl: "low-latency" };
    const certificateHashes = normalizeCertHashes(target.certHashes);
    if (certificateHashes.length > 0) {
      optionsForTransport.serverCertificateHashes = certificateHashes.flatMap((hash) => {
        const value = decodeBase64Url(hash);
        return value ? [{ algorithm: "sha-256", value: new Uint8Array(value).buffer }] : [];
      });
    }

    const existingDeviceToken = target.deviceToken || null;
    if (existingDeviceToken) {
      const url = buildSessionUrl(target.addr, { deviceToken: existingDeviceToken });
      const transport = new WebTransport(url, optionsForTransport);
      try {
        await transport.ready;
        if (stopped || !wantRunning) {
          transport.close();
          return null;
        }
        return transport;
      } catch (error) {
        transport.close();
        if (stopped || !wantRunning) return null;
        if (!target.token) throw error;
      }
    }

    const url = buildSessionUrl(target.addr, { pairingToken: target.token });
    const transport = new WebTransport(url, optionsForTransport);
    await transport.ready;
    if (stopped || !wantRunning) {
      transport.close();
      return null;
    }
    if (existingDeviceToken && target.deviceToken === existingDeviceToken) {
      target.deviceToken = null;
      options.onTargetChanged({ ...target, certHashes: [...target.certHashes] });
    }
    return transport;
  }

  function handleControlMessage(message: Record<string, unknown>): void {
    const msg = message as StatusMessage;
    if (msg.type === "status") {
      reconnectAttempt = 0;
      reconnectFailures = 0;
      options.onReconnectHint(false);
      let targetChanged = false;
      let pinsChanged = false;
      const certHashes = normalizeCertHashes(msg.cert_hashes);
      if (
        certHashes.length > 0 &&
        JSON.stringify(certHashes) !== JSON.stringify(target.certHashes)
      ) {
        target.certHashes = certHashes;
        target.certHashB64Url = certHashes[0] || null;
        target.certHash = certHashes[0] ? decodeBase64Url(certHashes[0]) : null;
        targetChanged = true;
        pinsChanged = true;
      }
      if (
        Number.isSafeInteger(msg.cert_hashes_valid_until) &&
        (msg.cert_hashes_valid_until as number) >= 0 &&
        target.certHashesValidUntil !== msg.cert_hashes_valid_until
      ) {
        target.certHashesValidUntil = msg.cert_hashes_valid_until as number;
        targetChanged = true;
      }
      if (typeof msg.receiver_name === "string" && msg.receiver_name) {
        if (target.name !== msg.receiver_name) {
          target.name = msg.receiver_name;
          targetChanged = true;
        }
      }
      if (typeof msg.device_token === "string" && msg.device_token) {
        if (target.deviceToken !== msg.device_token) {
          target.deviceToken = msg.device_token;
          targetChanged = true;
        }
      }
      if (pinsChanged && location.hash) {
        history.replaceState(null, "", buildPairingFragment(target));
      }
      if (targetChanged) {
        options.onTargetChanged({ ...target, certHashes: [...target.certHashes] });
      }

      const receiverName = target.name || target.addr;
      switch (msg.state) {
        case "pending":
          setState("pending");
          options.onStatus("statusPending", [receiverName], "warning");
          break;
        case "active":
          setState("active");
          options.onStatus("statusActive", [receiverName], "success");
          options.onLocalNetworkHint(false);
          break;
        case "standby":
          setState("standby");
          options.onStatus("statusStandby", [receiverName], "warning");
          options.onLocalNetworkHint(false);
          break;
        case "denied":
          setState("denied");
          options.onStatus("statusDenied", [receiverName], "error");
          void stopAll({ sendBye: false, keepStatus: true });
          break;
        default:
          break;
      }
      return;
    }

    if (msg.type === "stats") {
      if (typeof msg.packets === "number") latestPackets = msg.packets;
      if (typeof msg.concealed === "number") latestConcealed = msg.concealed;
      if (latestPackets !== null && latestConcealed !== null) {
        options.onLoss(latestPackets, latestConcealed);
      }
    }
  }

  function scheduleReconnect({ failedAttempt = false }: { failedAttempt?: boolean } = {}): void {
    if (!wantRunning || stopped) return;
    clearReconnectTimers();
    if (failedAttempt) {
      reconnectFailures++;
      if (reconnectFailures >= 3) options.onReconnectHint(true);
    }

    const delayMs = Math.min(15_000, 1_000 * 2 ** reconnectAttempt);
    reconnectAttempt++;
    let remainingSeconds = Math.ceil(delayMs / 1_000);
    setState("reconnecting");
    options.onStatus("statusReconnecting", [remainingSeconds], "warning");
    options.onLocalNetworkHint(true);

    reconnectCountdownTimer = setInterval(() => {
      remainingSeconds = Math.max(1, remainingSeconds - 1);
      if (wantRunning && !stopped) {
        options.onStatus("statusReconnecting", [remainingSeconds], "warning");
      }
    }, 1_000);

    reconnectTimer = setTimeout(() => {
      clearReconnectTimers();
      if (wantRunning && !stopped) void connectTransport();
    }, delayMs);
  }

  async function expirePairing(): Promise<void> {
    await stopAll({ sendBye: false, keepStatus: true });
    setState("expired");
    options.onExpired();
  }

  async function connectTransport(): Promise<void> {
    if (!wantRunning || stopped) return;
    latestPackets = null;
    latestConcealed = null;
    setState("connecting");
    options.onStatus("statusConnecting", [target.name || target.addr]);

    let transport: WebTransport | null;
    try {
      transport = await openWebTransport();
    } catch (error) {
      if (!wantRunning || stopped) return;
      if (pairingExpired(target.certHashesValidUntil, Date.now() / 1_000)) {
        await expirePairing();
        return;
      }
      if (errorName(error) === "WebTransportError") {
        options.onLocalNetworkHint(true);
        options.onStatus("statusUnreachable", [], "error");
      } else {
        options.onStatus("statusError", [errorMessage(error)], "error");
      }
      scheduleReconnect({ failedAttempt: true });
      return;
    }

    if (!transport || !wantRunning || stopped) {
      transport?.close();
      return;
    }

    const datagrams = transport.datagrams as typeof transport.datagrams & {
      createWritable?: () => WritableStream<Uint8Array>;
    };
    const datagramWriter = (datagrams.createWritable
      ? datagrams.createWritable()
      : datagrams.writable
    ).getWriter();

    let controlWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
    let controlReadable: ReadableStream<Uint8Array> | null = null;
    try {
      const control = await transport.createBidirectionalStream();
      controlWriter = control.writable.getWriter();
      controlReadable = control.readable;
      await controlWriter.write(
        encodeControlMessage({
          type: "hello",
          device_id: options.deviceId,
          name: deviceName,
          client: "web",
          version: "1.0.0",
        }),
      );
    } catch (error) {
      try {
        datagramWriter.releaseLock();
      } catch {
        transport.close();
      }
      transport.close();
      if (!wantRunning || stopped) return;
      if (pairingExpired(target.certHashesValidUntil, Date.now() / 1_000)) {
        await expirePairing();
        return;
      }
      options.onStatus("statusError", [errorMessage(error)], "error");
      scheduleReconnect({ failedAttempt: true });
      return;
    }

    if (!controlReadable) {
      transport.close();
      scheduleReconnect({ failedAttempt: true });
      return;
    }

    const connection: ActiveConnection = {
      transport,
      datagramWriter,
      controlWriter,
      pinger: null,
      sequence: 0,
      history: [],
      maxDatagramSize:
        typeof datagrams.maxDatagramSize === "number" ? datagrams.maxDatagramSize : undefined,
      closed: false,
    };
    activeConnection = connection;

    void (async () => {
      const reader = controlReadable.getReader();
      const decoder = createControlLineDecoder(handleControlMessage);
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) decoder.push(value);
        }
      } catch {
        return;
      } finally {
        try {
          reader.releaseLock();
        } catch {}
      }
    })();

    let pingId = 0;
    connection.pinger = setInterval(() => {
      if (connection.closed) return;
      pingId = (pingId + 1) >>> 0;
      const sentUs = BigInt(Math.round(performance.now() * 1_000));
      connection.datagramWriter.write(encodePing(pingId, sentUs)).catch(() => {});
    }, 1_000);

    void (async () => {
      const reader = transport.datagrams.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          const decoded = decodeDatagram(value);
          if (decoded?.kind === "pong") {
            const nowUs = BigInt(Math.round(performance.now() * 1_000));
            const latency = Number(nowUs - decoded.sentUs) / 1_000;
            if (latency >= 0 && latency < 60_000) options.onLatency(latency);
          }
        }
      } catch {
        return;
      } finally {
        try {
          reader.releaseLock();
        } catch {}
      }
    })();

    transport.closed.then(
      () => {
        void closeTransport(connection, { sendBye: false });
        if (wantRunning && !stopped) scheduleReconnect({ failedAttempt: true });
      },
      () => {
        void closeTransport(connection, { sendBye: false });
        if (wantRunning && !stopped) scheduleReconnect({ failedAttempt: true });
      },
    );
  }

  return {
    async start(): Promise<void> {
      try {
        await setupAudio();
      } catch (error) {
        if (!stopped) {
          setState("error");
          options.onStatus("statusError", [errorMessage(error)], "error");
        }
        await stopAll({ sendBye: false, keepStatus: true });
        throw error;
      }
      if (!wantRunning || stopped) return;
      void connectTransport();
    },
    stop: () => stopAll({ sendBye: true, keepStatus: false }),
    async updateSettings(next: AudioSettings): Promise<void> {
      const previous = settings;
      settings = { ...next };
      if (stopped || !wantRunning || !stream) return;
      if (previous.frameMs !== next.frameMs) {
        await restartAudioPipeline();
        return;
      }
      const track = stream.getAudioTracks()[0];
      if (!track) return;
      try {
        await track.applyConstraints({
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: next.ns,
          autoGainControl: next.agc,
        });
      } catch {
        await restartAudioPipeline();
      }
    },
    setDeviceName(name: string): void {
      deviceName = name;
    },
  };
}
