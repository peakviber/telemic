declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void;

class CaptureProcessor extends AudioWorkletProcessor {
  private readonly frameSize: number;
  private frame: Float32Array;
  private offset = 0;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    const configured = (options?.processorOptions as { frame?: unknown } | undefined)?.frame;
    this.frameSize = typeof configured === "number" && configured > 0 ? configured : 960;
    this.frame = new Float32Array(this.frameSize);
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]?.[0];
    if (!input) return true;

    for (let index = 0; index < input.length; index++) {
      this.frame[this.offset++] = input[index] ?? 0;
      if (this.offset === this.frameSize) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(this.frameSize);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("capture", CaptureProcessor);
