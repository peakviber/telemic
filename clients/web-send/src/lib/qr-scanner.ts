interface BarcodeResult {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<BarcodeResult[]>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats(): Promise<string[]>;
}

export interface QrScannerElements {
  button: HTMLButtonElement;
  box: HTMLElement;
  video: HTMLVideoElement;
  status: HTMLElement;
  error: HTMLElement;
}

interface ScanState {
  stream: MediaStream | null;
  animationFrame: number | null;
  cancelled: boolean;
}

type Translate = (key: string, ...args: unknown[]) => string;
type Detector = (video: HTMLVideoElement) => Promise<string[]>;

let jsQrLoad: Promise<typeof import("jsqr").default> | null = null;

async function loadJsQr(): Promise<typeof import("jsqr").default> {
  if (!jsQrLoad) {
    jsQrLoad = import("jsqr").then((module) => module.default);
  }
  return jsQrLoad;
}

async function createDetector(): Promise<Detector> {
  const DetectorClass = (window as Window & { BarcodeDetector?: BarcodeDetectorConstructor })
    .BarcodeDetector;
  if (DetectorClass) {
    try {
      const formats = await DetectorClass.getSupportedFormats();
      if (formats.includes("qr_code")) {
        const detector = new DetectorClass({ formats: ["qr_code"] });
        return async (video) => {
          const codes = await detector.detect(video);
          return codes.map((code) => code.rawValue).filter(Boolean);
        };
      }
    } catch {
      jsQrLoad = null;
    }
  }

  const jsQR = await loadJsQr();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return async (video) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || !context) return [];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(video, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    const result = jsQR(image.data, width, height, { inversionAttempts: "dontInvert" });
    return result?.data ? [result.data] : [];
  };
}

export function createQrScanner(
  elements: QrScannerElements,
  translate: Translate,
  onPairing: (value: string) => void,
) {
  let state: ScanState | null = null;
  let statusKey = "scannerPoint";
  let errorState: { key: string; args: unknown[] } | null = null;

  function setError(key: string | null, args: unknown[] = []): void {
    errorState = key ? { key, args } : null;
    if (key) {
      elements.error.textContent = translate(key, ...args);
      elements.error.hidden = false;
      elements.error.classList.remove("hidden");
    } else {
      elements.error.textContent = "";
      elements.error.hidden = true;
      elements.error.classList.add("hidden");
    }
  }

  function setStatus(key: string): void {
    statusKey = key;
    elements.status.textContent = translate(statusKey);
  }

  function refresh(): void {
    setStatus(statusKey);
    if (errorState) {
      setError(errorState.key, errorState.args);
    }
  }

  function stop(): void {
    const current = state;
    if (!current) return;
    state = null;
    current.cancelled = true;
    if (current.animationFrame !== null) {
      cancelAnimationFrame(current.animationFrame);
    }
    current.stream?.getTracks().forEach((track) => track.stop());
    elements.video.srcObject = null;
    elements.box.hidden = true;
    elements.box.classList.add("hidden");
    elements.button.hidden = false;
    elements.button.classList.remove("hidden");
  }

  async function start(): Promise<void> {
    if (state) return;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("scannerNoCamera");
      return;
    }

    const current: ScanState = { stream: null, animationFrame: null, cancelled: false };
    state = current;
    setStatus("scannerPoint");
    elements.button.hidden = true;
    elements.button.classList.add("hidden");
    elements.box.hidden = false;
    elements.box.classList.remove("hidden");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (current.cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      current.stream = stream;
      const detect = await createDetector();
      if (current.cancelled) {
        stop();
        return;
      }

      elements.video.srcObject = stream;
      await elements.video.play();
      if (current.cancelled) {
        stop();
        return;
      }

      let lastScan = 0;
      const tick = async (now: number): Promise<void> => {
        if (current.cancelled) return;
        if (now - lastScan >= 120 && elements.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          lastScan = now;
          try {
            const values = await detect(elements.video);
            if (current.cancelled) return;
            for (const value of values) {
              onPairing(value);
              if (state !== current) return;
            }
            if (values.length > 0) setStatus("scannerNotTelemic");
          } catch {
            if (current.cancelled) return;
          }
        }
        if (!current.cancelled) {
          current.animationFrame = requestAnimationFrame(tick);
        }
      };
      current.animationFrame = requestAnimationFrame(tick);
    } catch (error) {
      stop();
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setError("scannerPermDenied");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setError("scannerNoCamera");
      } else {
        const message = error instanceof Error ? error.message : String(error);
        setError("scannerError", [message]);
      }
    }
  }

  return {
    start,
    stop,
    setError,
    setStatus,
    refresh,
    get statusKey() {
      return statusKey;
    },
  };
}
