// Input is mixed down and resampled by Web Audio. Send 50 ms at a time to
// avoid a stream of tiny IPC messages. The output bus remains silent.
class VoxaCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.buffer = new Float32Array(800);
    this.offset = 0;
    this.port.onmessage = () => {
      this.active = false;
      if (this.offset) this.flush();
      this.port.postMessage(null);
    };
  }

  flush() {
    const frame = this.buffer.subarray(0, this.offset);
    this.port.postMessage(frame, [frame.buffer]);
    this.buffer = new Float32Array(800);
    this.offset = 0;
  }

  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0]?.[0];
    if (!input) return true;
    let start = 0;
    while (start < input.length) {
      const size = Math.min(input.length - start, this.buffer.length - this.offset);
      this.buffer.set(input.subarray(start, start + size), this.offset);
      start += size;
      this.offset += size;
      if (this.offset === this.buffer.length) this.flush();
    }
    return true;
  }
}

registerProcessor('voxa-capture', VoxaCapture);
