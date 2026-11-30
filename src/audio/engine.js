import { QUANT, TempoMap, nextGridBeat, beatsToFrames } from '../core/clock.js';
import { tempoRatio, semitonesToRatio } from '../core/sync.js';
import { channelsOf, bufferOf } from '../media.js';
import { Mixer } from './mixer.js';

const wrap = (x, n) => ((x % n) + n) % n;
export class Engine {
  constructor(project, settings) {
    this.project = project;
    this.settings = settings;
    this.map = new TempoMap(project.master.bpm);
    this.slots = [];
    this.voices = new Map();
    this.running = false;
    this.heldBeat = 0;
    this.retiring = new Set();
    this.paused = new Map();
    this.epoch = 0;
    this.clicks = new Set();
  }
  async ready() {
    if (!this.ctx) {
      const audio = this.settings.audio;
      this.ctx = new AudioContext({
        latencyHint: audio.latency,
        ...(audio.sampleRate ? { sampleRate: audio.sampleRate } : {}),
      });
      this.initializing = Mixer.create(this.ctx).then((mixer) => {
        this.mixer = mixer;
        mixer.update(this.project);
        this.recNode = new AudioWorkletNode(this.ctx, 'arv-recorder', {
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
        });
        this.recNode.connect(this.ctx.destination); // recorder outputs silence
        if (audio.sinkId && this.ctx.setSinkId)
          return this.ctx.setSinkId(audio.sinkId).catch(() => this.ctx.setSinkId(''));
      });
    }
    await this.initializing;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }
  beat(time = this.ctx?.currentTime || 0) {
    return this.running ? this.map.beatAt(time) : this.heldBeat;
  }
  start() {
    if (this.running) return;
    this.map.reset(this.ctx.currentTime + 0.035, this.heldBeat);
    this.running = true;
    this.nextClick = Math.ceil(this.heldBeat - 1e-8);
    this.tick();
    this.timer = setInterval(() => this.tick(), 40);
  }
  tick() {
    const ctx = this.ctx;
    if (!this.phaseCheck || ctx.currentTime >= this.phaseCheck) {
      this.phaseCheck = ctx.currentTime + 1;
      for (const [i, v] of this.voices) {
        const t = this.project.tracks[i];
        if (
          !v.loop ||
          !t.sync ||
          this.project.master.sync === false ||
          (!t.keyLock && t.pitch !== 0) ||
          ctx.currentTime < v.when ||
          Number.isFinite(v.ends)
        )
          continue;
        const delta =
          wrap(this.position(v, ctx.currentTime) - this.phase(i, ctx.currentTime, v.p) + 0.5, 1) - 0.5;
        v.phaseMs = delta * v.p.duration * 1000;
        if (Math.abs(v.phaseMs) > 4) {
          const when = this.boundary(true);
          this.voice(i, v.p, when, this.phase(i, when, v.p));
        }
      }
    }
    this.nextClick = Math.max(this.nextClick, Math.ceil(this.beat(ctx.currentTime) - 0.01));
    while (this.map.timeAt(this.nextClick) < ctx.currentTime + 0.15) {
      const n = this.nextClick++,
        at = this.map.timeAt(n);
      if (this.project.master.metronome && at >= ctx.currentTime) {
        const osc = ctx.createOscillator(),
          gain = ctx.createGain();
        osc.frequency.value = n % 4 ? 900 : 1450;
        gain.gain.setValueAtTime(0.13, at);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.04);
        this.clicks.add(osc);
        osc.onended = () => {
          this.clicks.delete(osc);
          osc.disconnect();
          gain.disconnect();
        };
      }
    }
  }
  boundary(quantize = true, lead = 0.025) {
    const earliest = this.ctx.currentTime + lead;
    const q = quantize ? QUANT[this.project.master.quantize] || 0 : 0;
    return Math.max(earliest, this.map.timeAt(nextGridBeat(this.beat(earliest), q)));
  }
  attach(i, media) {
    this.drop(i);
    this.slots[i] = { media };
  }
  drop(i) {
    const s = this.slots[i];
    if (s?.job) window.arv.cancelStretch(s.job);
    this.cutVoice(i, this.ctx?.currentTime || 0);
    this.paused.delete(i);
    this.slots[i] = null;
  }
  async prepare(i, bpm = this.project.master.bpm) {
    const slot = this.slots[i],
      t = this.project.tracks[i];
    if (!slot) throw Error('Spur ist leer');
    const buffer = slot.media.buffer,
      sr = buffer.sampleRate,
      sourceBpm = t.sourceBpm || bpm;
    const start = Math.max(0, Math.min(buffer.length - 1, Math.round(t.regionStart * sr)));
    const cap = Math.min(buffer.length, Math.round((t.regionEnd || buffer.duration) * sr));
    const steps = QUANT[t.loopLength],
      beatFrames = (steps * 60 * sr) / sourceBpm;
    const end = steps ? Math.min(cap, start + Math.round(beatFrames)) : cap;
    if (end <= start) throw Error('Loop-Ende muss nach dem Start liegen');
    const synced = t.sync && this.project.master.sync !== false;
    const ratio = synced ? tempoRatio(bpm, sourceBpm) : 1;
    const pitch = semitonesToRatio(t.pitch);
    const key = JSON.stringify([start, end, ratio, pitch, t.keyLock, t.reverse, t.loop, steps, sourceBpm]);
    if (slot.key === key) return slot.prepared;
    if (slot.pendingKey === key) return slot.pending;
    if (slot.job) window.arv.cancelStretch(slot.job);
    slot.pendingKey = key;
    const task = async () => {
      let clip = buffer,
        offset = start / sr,
        length = (end - start) / sr;
      const stretch = t.keyLock && (Math.abs(ratio - 1) > 1e-8 || t.pitch !== 0);
      if (stretch || t.reverse) {
        let channels = channelsOf(buffer).map((c) => c.slice(start, end));
        if (t.reverse) channels.forEach((c) => c.reverse());
        if (stretch) {
          const id = crypto.randomUUID();
          slot.job = id;
          channels = await window.arv.stretch(
            id,
            { name: t.name, channels, sampleRate: sr },
            ratio,
            pitch,
            t.loop,
          );
          if (slot.job === id) slot.job = null;
        }
        clip = bufferOf(channels, sr);
        offset = 0;
        length = clip.duration;
      }
      let beats = ((end - start) * sourceBpm) / (60 * sr);
      const nearest = Math.round(beats * 4) / 4;
      if (nearest > 0 && (Math.abs(nearest - beats) * 60 * sr) / sourceBpm <= 1.01) beats = nearest;
      const duration = (beats * 60) / sourceBpm / ratio / (t.keyLock ? 1 : pitch);
      const result = { clip, offset, length, duration, rate: length / duration, beats, sourceBpm };
      if (this.slots[i] !== slot || slot.pendingKey !== key) throw Error('Spur wurde geändert');
      slot.key = key;
      slot.prepared = result;
      return result;
    };
    slot.pending = task();
    try {
      return await slot.pending;
    } finally {
      if (slot.pendingKey === key) slot.pendingKey = null;
    }
  }
  cutVoice(i, when) {
    if (!this.ctx) return;
    const at = Math.max(when, this.ctx.currentTime);
    for (const previous of this.retiring) {
      if (previous.index === i && previous.retireAt > at) {
        previous.source.stop(at + 0.004);
        previous.gate.gain.setTargetAtTime(0, at, 0.0007);
        previous.retireAt = at;
      }
    }
    const v = this.voices.get(i);
    if (!v) return;
    v.index = i;
    v.retireAt = at;
    this.retiring.add(v);
    v.gate.gain.cancelScheduledValues(at);
    v.gate.gain.setTargetAtTime(0, at, 0.0007);
    v.source.stop(at + 0.004);
    this.voices.delete(i);
  }
  phase(i, when, p) {
    const t = this.project.tracks[i],
      beat = this.beat(when);
    const base = t.loop && t.sync && this.project.master.sync !== false ? beat : 0;
    return (base + t.phaseOffset + (t.startOffset * p.sourceBpm) / 60) / p.beats;
  }
  voice(i, p, when, phase) {
    const ctx = this.ctx,
      t = this.project.tracks[i];
    this.cutVoice(i, when);
    const source = ctx.createBufferSource(),
      gate = ctx.createGain();
    source.buffer = p.clip;
    source.playbackRate.value = p.rate;
    source.loop = t.loop;
    source.loopStart = p.offset;
    source.loopEnd = p.offset + p.length;
    const fraction = t.loop ? wrap(phase, 1) : Math.max(0, Math.min(0.999999, phase));
    const offset = p.offset + fraction * p.length;
    source.connect(gate).connect(this.mixer.strip(i).input);
    this.mixer.update(this.project);
    gate.gain.setValueAtTime(0, when);
    gate.gain.linearRampToValueAtTime(1, when + 0.001);
    const v = {
      source,
      gate,
      p,
      when,
      fraction,
      loop: t.loop,
      ends: t.loop ? Infinity : when + (1 - fraction) * p.duration,
    };
    source.onended = () => {
      this.retiring.delete(v);
      source.disconnect();
      gate.disconnect();
      if (this.voices.get(i) === v) this.voices.delete(i);
    };
    if (t.loop) source.start(when, offset);
    else source.start(when, offset, (1 - fraction) * p.length);
    this.voices.set(i, v);
    this.paused.delete(i);
  }
  async launch(indices = [...this.slots.keys()].filter((i) => this.slots[i]), resume = false) {
    const epoch = this.epoch;
    await this.ready();
    const list = await Promise.all(indices.map(async (i) => [i, await this.prepare(i)]));
    if (epoch !== this.epoch || list.some(([i, p]) => this.slots[i]?.prepared !== p)) return;
    const fresh = !this.running;
    this.start();
    const groupTime = fresh ? this.map.t0 : this.boundary(true);
    for (const [i, p] of list) {
      const when = fresh || this.project.tracks[i].quantize ? groupTime : this.boundary(false);
      this.voice(i, p, when, resume && this.paused.has(i) ? this.paused.get(i) : this.phase(i, when, p));
    }
  }
  position(v, at) {
    return v.fraction + Math.max(0, at - v.when) / v.p.duration;
  }
  stopTrack(i, pause = false) {
    const v = this.voices.get(i);
    if (!v) return;
    const at = this.boundary(this.project.tracks[i].quantize);
    if (pause) this.paused.set(i, this.position(v, at));
    else this.paused.delete(i);
    v.ends = at;
    v.gate.gain.setTargetAtTime(0, at, 0.0007);
    v.source.stop(at + 0.004);
  }
  stop(pause = false) {
    if (this.recording) throw Error('Zuerst Aufnahme beenden');
    this.epoch++;
    this.paused.clear();
    const now = this.ctx?.currentTime || 0;
    this.heldBeat = pause ? Math.max(0, this.beat(now)) : 0;
    for (const [i, v] of this.voices) {
      if (pause) this.paused.set(i, this.position(v, now));
      this.cutVoice(i, now);
    }
    for (const v of this.retiring) if (v.retireAt > now) this.cutVoice(v.index, now);
    this.running = false;
    clearInterval(this.timer);
    for (const osc of this.clicks) osc.stop();
  }
  async tempo(bpm) {
    if (this.recording) throw Error('Tempo ist während der Aufnahme gesperrt');
    const ticket = ++this.epoch;
    const list = await Promise.all([...this.voices.keys()].map(async (i) => [i, await this.prepare(i, bpm)]));
    if (ticket !== this.epoch || this.recording) return;
    const at = (this.ctx?.currentTime || 0) + 0.025;
    const oldMap = Object.assign(new TempoMap(), this.map);
    this.map.setBpm(bpm, at);
    this.project.master.bpm = bpm;
    for (const [i, p] of list) {
      const v = this.voices.get(i);
      if (v && v.ends > at) {
        const when = v.when > at ? this.map.timeAt(oldMap.beatAt(v.when)) : at;
        const t = this.project.tracks[i];
        this.voice(
          i,
          p,
          when,
          t.loop && t.sync && this.project.master.sync !== false
            ? this.phase(i, when, p)
            : this.position(v, when),
        );
        if (v.loop && Number.isFinite(v.ends)) {
          const end = Math.max(at, this.map.timeAt(oldMap.beatAt(v.ends)));
          const current = this.voices.get(i);
          current.ends = end;
          current.gate.gain.setTargetAtTime(0, end, 0.0007);
          current.source.stop(end + 0.004);
        }
      }
    }
    this.mixer?.update(this.project);
  }
  bend(i, direction) {
    const v = this.voices.get(i);
    if (!v || !v.loop || v.ends !== Infinity) throw Error('Zuerst Loop starten');
    const at = Math.max(v.when, this.ctx.currentTime + 0.012),
      until = at + 60 / this.map.bpm;
    const delta = direction * 0.04;
    v.source.playbackRate.setValueAtTime(v.p.rate * (1 + delta), at);
    const t = this.project.tracks[i];
    const phase =
      t.sync && this.project.master.sync !== false
        ? this.phase(i, until, v.p)
        : this.position(v, until) + ((until - at) * delta) / v.p.duration;
    this.voice(i, v.p, until, phase);
  }
  async arm({ length, preRollBars, indices, overdub, feedback }, onDone) {
    await this.ready();
    if (this.recording) throw Error('Aufnahme läuft');
    if (Array.isArray(indices) && !indices.length) throw Error('Aufnahmespuren auswählen');
    this.start();
    const sr = this.ctx.sampleRate,
      bpm = this.map.bpm;
    const at = this.boundary(true, 0.05) + (preRollBars * 240) / bpm,
      start = Math.round(at * sr);
    if (overdub && overdub.sampleRate !== sr) {
      const offline = new OfflineAudioContext(2, Math.round(overdub.duration * sr), sr);
      const source = offline.createBufferSource();
      source.buffer = overdub;
      source.connect(offline.destination);
      source.start();
      overdub = await offline.startRendering();
    }
    const frames = overdub?.length || (length === 'free' ? sr * 600 : beatsToFrames(QUANT[length], bpm, sr));
    if (!(frames > 0)) throw Error('Ungültige Aufnahmelänge');
    const taps = indices ? indices.map((i) => this.mixer.strip(i).meter) : [this.mixer.master];
    taps.forEach((node) => node.connect(this.recNode));
    let reference;
    if (overdub) {
      reference = this.ctx.createBufferSource();
      const level = this.ctx.createGain();
      level.gain.value = feedback;
      reference.buffer = overdub;
      reference.connect(level).connect(this.ctx.destination);
      reference.start(start / sr);
      reference.onended = () => {
        reference.disconnect();
        level.disconnect();
      };
    }
    const id = crypto.randomUUID(),
      chunks = [];
    this.recording = { start, end: start + frames, sr, id, peaks: [] };
    this.recNode.port.onmessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.channels) {
        chunks.push(data.channels);
        const peaks = this.recording.peaks;
        peaks.push(data.peak);
        if (peaks.length > 1024) peaks.shift();
      }
      if (!data.done) return;
      taps.forEach((node) => node.disconnect(this.recNode));
      reference?.stop();
      this.recording = null;
      if (!data.count) {
        onDone(null);
        return;
      }
      const count = overdub?.length || data.count;
      const channels = [new Float32Array(count), new Float32Array(count)];
      let pos = 0;
      for (const block of chunks) {
        block.forEach((c, i) => channels[i].set(c, pos));
        pos += block[0].length;
      }
      if (overdub)
        for (let c = 0; c < 2; c++) {
          const old = overdub.getChannelData(Math.min(c, overdub.numberOfChannels - 1));
          for (let j = 0; j < old.length; j++) channels[c][j] += old[j] * feedback;
        }
      onDone(bufferOf(channels, sr));
    };
    this.recNode.port.postMessage({ type: 'arm', id, start, end: start + frames });
  }
  endRecording() {
    if (!this.recording) return;
    const frame = Math.round(this.boundary(true, 0.025) * this.ctx.sampleRate);
    this.recNode.port.postMessage({ type: 'end', frame });
  }
  async render(indices, bars) {
    const bpm = this.project.master.bpm,
      sr = this.ctx?.sampleRate || 48000;
    const ctx = new OfflineAudioContext(2, beatsToFrames(bars * 4, bpm, sr), sr);
    const mixer = await Mixer.create(ctx);
    const temp = Object.create(this);
    Object.assign(temp, {
      ctx,
      mixer,
      voices: new Map(),
      retiring: new Set(),
      paused: new Map(),
      running: true,
      map: new TempoMap(bpm),
    });
    for (const i of indices) {
      const p = await this.prepare(i);
      temp.voice(i, p, 0, temp.phase(i, 0, p));
    }
    return ctx.startRendering();
  }
}
