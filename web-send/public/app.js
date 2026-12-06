// Browser sender: mic → AudioWorklet → WebCodecs Opus → WebTransport datagrams.
// Datagram types: 1 audio, 2 ping, 3 pong, 4 receiver stats (JSON).
const $ = (id) => document.getElementById(id);
const REDUNDANCY = 2; // each packet also carries the 2 previous frames

let target = null; // { addr, token, hash: Uint8Array }
let running = null;

function b64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function parseTarget(text) {
  const i = text.indexOf("#");
  const p = new URLSearchParams(i >= 0 ? text.slice(i + 1) : text);
  const addr = p.get("a"), token = p.get("t"), h = p.get("h");
  if (!addr || !token || !h) return null;
  return { addr, token, hash: b64url(h) };
}

function setTarget(t) {
  target = t;
  $("target").textContent = t ? `Receiver ${t.addr}` : "No receiver";
  $("go").disabled = !t;
  $("pair").classList.toggle("hidden", !!t);
}

function status(msg, err = false) {
  $("status").textContent = msg;
  $("status").className = err ? "err" : "";
}

function missingFeatures() {
  const m = [];
  if (!window.isSecureContext) m.push("HTTPS");
  if (!("WebTransport" in window)) m.push("WebTransport");
  if (!("AudioEncoder" in window)) m.push("WebCodecs AudioEncoder");
  if (!navigator.mediaDevices?.getUserMedia) m.push("microphone access");
  return m;
}

async function start() {
  const frameMs = Number($("frame").value);
  const frame = 48 * frameMs;
  const st = { seq: 0, sent: 0, history: [], pings: new Map(), closed: false };

  status("Connecting…");
  const wt = new WebTransport(`https://${target.addr}/${target.token}`, {
    serverCertificateHashes: [{ algorithm: "sha-256", value: target.hash }],
    congestionControl: "low-latency",
  });
  await wt.ready;
  // Safari implements the newer createWritable(); Chrome/Firefox the older writable.
  const dg = wt.datagrams;
  const writer = (dg.createWritable ? dg.createWritable() : dg.writable).getWriter();

  status("Opening microphone…");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: $("ns").checked, autoGainControl: $("agc").checked },
  });
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  await ctx.audioWorklet.addModule("worklet.js");
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "capture", { processorOptions: { frame } });
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(node).connect(mute).connect(ctx.destination);

  const send = (bytes) => writer.write(bytes).catch(() => {});

  const encoder = new AudioEncoder({
    output(chunk) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      st.history.unshift(data);
      st.history.length = Math.min(st.history.length, REDUNDANCY + 1);
      let size = 6;
      for (const f of st.history) size += 2 + f.length;
      const pkt = new Uint8Array(size);
      const dv = new DataView(pkt.buffer);
      pkt[0] = 1;
      pkt[1] = st.history.length;
      dv.setUint32(2, st.seq);
      let off = 6;
      for (const f of st.history) {
        dv.setUint16(off, f.length);
        pkt.set(f, off + 2);
        off += 2 + f.length;
      }
      st.seq = (st.seq + 1) >>> 0;
      st.sent++;
      send(pkt);
    },
    error(e) { status(`Encoder error: ${e.message}`, true); },
  });
  let cfg = {
    codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: 32000,
    opus: { frameDuration: frameMs * 1000, complexity: 9, usedtx: false, useinbandfec: false },
  };
  if (!(await AudioEncoder.isConfigSupported(cfg)).supported) {
    cfg = { codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: 32000 };
  }
  encoder.configure(cfg);
  $("enc").textContent = `Opus ${cfg.opus ? frameMs + " ms" : "default frame"}, 32 kbit/s`;

  let ts = 0;
  node.port.onmessage = ({ data: pcm }) => {
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    $("level").style.width = `${Math.min(100, peak * 140)}%`;
    const ad = new AudioData({ format: "f32", sampleRate: 48000, numberOfFrames: pcm.length, numberOfChannels: 1, timestamp: ts, data: pcm });
    ts += (pcm.length / 48000) * 1e6;
    encoder.encode(ad);
    ad.close();
  };

  // Pings for round-trip time; receiver stats come back as JSON.
  let pingId = 0;
  const pinger = setInterval(() => {
    const p = new Uint8Array(13);
    const dv = new DataView(p.buffer);
    p[0] = 2;
    dv.setUint32(1, ++pingId);
    dv.setFloat64(5, performance.now());
    send(p);
    $("sent").textContent = st.sent;
  }, 500);
  (async () => {
    const reader = wt.datagrams.readable.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value[0] === 3 && value.length >= 13) {
        const t0 = new DataView(value.buffer, value.byteOffset).getFloat64(5);
        $("rtt").textContent = `${(performance.now() - t0).toFixed(1)} ms`;
      } else if (value[0] === 4) {
        const s = JSON.parse(dec.decode(value.subarray(1)));
        $("rpk").textContent = s.packets;
        $("rrec").textContent = s.recovered;
        $("rcon").textContent = s.concealed;
        $("rlate").textContent = s.late;
        $("rjit").textContent = `${s.jitterMs} ms`;
      }
    }
  })().catch(() => {});

  let wake = null;
  try { wake = await navigator.wakeLock?.request("screen"); } catch {}

  const stop = async () => {
    if (st.closed) return;
    st.closed = true;
    clearInterval(pinger);
    node.port.onmessage = null;
    stream.getTracks().forEach((t) => t.stop());
    try { encoder.close(); } catch {}
    try { await ctx.close(); } catch {}
    try { wake?.release(); } catch {}
    try { wt.close(); } catch {}
    $("level").style.width = "0";
  };
  wt.closed.then(
    () => { if (!st.closed) status("Receiver closed the connection.", true); stop(); setRunning(null); },
    (e) => { if (!st.closed) status(`Connection lost: ${e.message}`, true); stop(); setRunning(null); },
  );
  status(`Sending to ${target.addr}`);
  return stop;
}

function setRunning(stop) {
  running = stop;
  $("go").textContent = stop ? "Stop" : "Start";
  $("go").classList.toggle("on", !!stop);
}

$("go").onclick = async () => {
  if (running) {
    await running();
    setRunning(null);
    status("Stopped.");
    return;
  }
  $("go").disabled = true;
  try {
    setRunning(await start());
  } catch (e) {
    status(e.name === "WebTransportError"
      ? "Can't reach the receiver. Check it is running and the link is current, and allow local network access if the browser asks."
      : `Error: ${e.message}`, true);
  } finally {
    $("go").disabled = !target;
  }
};

$("link").oninput = () => {
  const t = parseTarget($("link").value.trim());
  if (t) { history.replaceState(null, "", "#" + $("link").value.split("#").pop()); setTarget(t); }
};

const missing = missingFeatures();
if (missing.length) status(`This browser lacks: ${missing.join(", ")}. Try Chrome, Edge, Firefox or Safari 26.4+.`, true);
setTarget(parseTarget(location.hash));
