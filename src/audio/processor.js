// Audio-clock capture and stereo metering. The render quantum can have any size.
class StripProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'limit', defaultValue: 0 },
      { name: 'compress', defaultValue: 0 },
    ];
  }
  constructor() {
    super();
    this.count = 0;
    this.energy = 0;
    this.peak = 0;
    this.inputPeak = 0;
    this.envelope = 1;
  }
  process(inputs, outputs, params) {
    const output = outputs[0],
      input = inputs[0],
      n = output[0].length;
    for (let i = 0; i < n; i++) {
      const a = input[0]?.[i] || 0,
        b = input[1]?.[i] ?? a;
      const peak = Math.max(Math.abs(a), Math.abs(b));
      const target = params.compress[0] && peak > 0.45 ? (0.45 / peak) ** 0.65 : 1;
      this.envelope += (target - this.envelope) * (target < this.envelope ? 0.008 : 0.0004);
      const gain = params.limit[0] && peak ? Math.min(this.envelope, 0.977 / peak) : this.envelope;
      output[0][i] = a * gain;
      output[1][i] = b * gain;
      this.energy += (a * a + b * b) * gain * gain * 0.5;
      this.peak = Math.max(this.peak, peak * gain);
      this.inputPeak = Math.max(this.inputPeak, peak);
    }
    this.count += n;
    if (this.count >= sampleRate / 15) {
      this.port.postMessage({
        peak: this.peak,
        rms: Math.sqrt(this.energy / this.count),
        inputPeak: this.inputPeak,
      });
      this.count = 0;
      this.energy = 0;
      this.peak = 0;
      this.inputPeak = 0;
    }
    return true;
  }
}
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.take = null;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'arm') {
        this.take = data;
        this.used = 0;
        this.block = null;
        this.count = 0;
      }
      if (data.type === 'end' && this.take) this.take.end = Math.min(this.take.end, data.frame);
      if (data.type === 'cancel') this.take = null;
    };
  }
  flush() {
    if (!this.used) return;
    const channels = this.block.map((c) => c.subarray(0, this.used));
    let peak = 0;
    for (let i = 0; i < this.used; i++)
      peak = Math.max(peak, Math.abs(channels[0][i]), Math.abs(channels[1][i]));
    this.port.postMessage(
      { channels, id: this.take.id, peak },
      channels.map((c) => c.buffer),
    );
    this.block = null;
    this.used = 0;
  }
  process(inputs, outputs) {
    const take = this.take;
    if (!take) return true;
    const n = outputs[0][0].length,
      input = inputs[0];
    const from = Math.max(0, take.start - currentFrame);
    const until = Math.min(n, take.end - currentFrame);
    let pos = from;
    while (pos < until) {
      if (!this.block) this.block = [new Float32Array(8192), new Float32Array(8192)];
      const len = Math.min(8192 - this.used, until - pos);
      for (let c = 0; c < 2; c++) {
        const data = input[c] || input[0];
        if (data) this.block[c].set(data.subarray(pos, pos + len), this.used);
      }
      this.used += len;
      this.count += len;
      pos += len;
      if (this.used === 8192) this.flush();
    }
    if (currentFrame + n >= take.end) {
      this.flush();
      this.port.postMessage({ done: true, id: take.id, count: this.count });
      this.take = null;
    }
    return true;
  }
}
registerProcessor('arv-strip', StripProcessor);
registerProcessor('arv-recorder', RecorderProcessor);
