import { dbToGain } from '../core/regions.js';

function smooth(param, value, ctx) {
  if (!Number.isFinite(value)) return;
  if (!ctx.currentTime) {
    param.value = value;
    return;
  }
  param.setTargetAtTime(value, ctx.currentTime, 0.008);
}
function meter(ctx) {
  const node = new AudioWorkletNode(ctx, 'arv-strip', {
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
  });
  node.level = { peak: 0, rms: 0, inputPeak: 0 };
  node.port.onmessage = ({ data }) => {
    node.level = data;
  };
  return node;
}
function connect(...nodes) {
  for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
}
export class Mixer {
  static async create(ctx) {
    await ctx.audioWorklet.addModule(new URL('./processor.js', import.meta.url));
    return new Mixer(ctx);
  }
  constructor(ctx) {
    this.ctx = ctx;
    this.strips = [];
    this.sum = ctx.createGain();
    this.master = meter(ctx);
    connect(this.sum, this.master, ctx.destination);
    this.delay = ctx.createDelay(8);
    this.feedback = ctx.createGain();
    connect(this.delay, this.feedback, this.delay);
    this.delay.connect(this.sum);
    this.reverb = ctx.createConvolver();
    const length = Math.round(ctx.sampleRate * 1.7),
      impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    let seed = 673;
    for (let c = 0; c < 2; c++) {
      const row = impulse.getChannelData(c);
      for (let i = 0; i < length; i++) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        row[i] = (seed / 2147483648 - 1) * (1 - i / length) ** 3;
      }
    }
    this.reverb.buffer = impulse;
    this.reverb.connect(this.sum);
  }
  strip(index) {
    if (this.strips[index]) return this.strips[index];
    const ctx = this.ctx;
    const filter = (type, hz) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = hz;
      return node;
    };
    const s = {
      input: ctx.createGain(),
      low: filter('lowshelf', 250),
      mid: filter('peaking', 1200),
      high: filter('highshelf', 4500),
      hp: filter('highpass', 20),
      lp: filter('lowpass', 18000),
      pan: ctx.createStereoPanner(),
      volume: ctx.createGain(),
      meter: meter(ctx),
      echo: ctx.createGain(),
      verb: ctx.createGain(),
    };
    connect(s.input, s.low, s.mid, s.high, s.hp, s.lp, s.pan, s.volume, s.meter, this.sum);
    connect(s.meter, s.echo, this.delay);
    connect(s.meter, s.verb, this.reverb);
    this.strips[index] = s;
    return s;
  }
  update(p) {
    const ctx = this.ctx,
      solo = p.tracks.some((t) => t.solo);
    smooth(this.sum.gain, p.master.volume, ctx);
    this.master.parameters.get('limit').value = Number(p.master.limiter);
    this.master.parameters.get('compress').value = Number(p.master.compressor);
    smooth(this.delay.delayTime, Math.min(8, (p.fx.delayBeats * 60) / p.master.bpm), ctx);
    smooth(this.feedback.gain, Math.min(0.9, p.fx.delayFeedback), ctx);
    p.tracks.forEach((t, i) => {
      const s = this.strips[i];
      if (!s) return;
      for (const [param, val] of [
        [s.input.gain, dbToGain(t.gainDb)],
        [s.low.gain, t.eqLow],
        [s.mid.gain, t.eqMid],
        [s.high.gain, t.eqHigh],
        [s.hp.frequency, t.hpf],
        [s.lp.frequency, Math.min(ctx.sampleRate * 0.49, t.lpf)],
        [s.pan.pan, t.pan],
        [s.volume.gain, t.mute || (solo && !t.solo) ? 0 : t.volume],
        [s.echo.gain, t.sendDelay],
        [s.verb.gain, t.sendReverb],
      ])
        smooth(param, val, ctx);
    });
  }
}
