// Executed inside Chromium. Capture independent channels at the end of an accelerated 30-minute render.
module.exports = async function longSync() {
  const { Engine } = await import('arv://app/src/audio/engine.js');
  const { createProject } = await import('arv://app/src/core/project.js');
  const sr = 8000,
    seconds = 1801,
    tempos = [138, 145, 132, 148],
    master = 142;
  const ctx = new OfflineAudioContext(tempos.length, sr * seconds, sr);
  const project = createProject();
  project.master.bpm = master;
  const engine = new Engine(project, { audio: {} });
  engine.ctx = ctx;
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: tempos.length });
  merger.connect(ctx.destination);
  const inputs = tempos.map((_, i) => {
    const n = ctx.createGain();
    n.connect(merger, 0, i);
    return { input: n };
  });
  engine.mixer = { strip: (i) => inputs[i], update: () => {} };
  for (let i = 0; i < tempos.length; i++) {
    const bpm = tempos[i],
      buffer = ctx.createBuffer(1, Math.round((240 * sr) / bpm), sr);
    const data = buffer.getChannelData(0);
    for (let beat = 0; beat < 4; beat++) {
      const pos = Math.round((beat * 60 * sr) / bpm);
      data.fill(0.8, pos, pos + 8);
    }
    const t = project.tracks[i];
    Object.assign(t, { sourceBpm: bpm, regionEnd: buffer.duration, loopLength: '1 bar' });
    engine.attach(i, { buffer });
    engine.voice(i, await engine.prepare(i), 0.1, 0);
  }
  const time = performance.now(),
    rendered = await ctx.startRendering(),
    errors = [];
  const lastBeat = Math.floor(((1800 - 0.1) * master) / 60);
  for (let c = 0; c < tempos.length; c++) {
    let max = 0;
    const data = rendered.getChannelData(c);
    for (let beat = lastBeat - 16; beat <= lastBeat; beat++) {
      const expected = Math.round((0.1 + (beat * 60) / master) * sr);
      let onset = expected - 40;
      while (onset < expected + 40 && data[onset] < 0.4) onset++;
      if (onset === expected + 40) throw Error('Missing click at beat ' + beat + ' channel ' + c);
      max = Math.max(max, Math.abs(onset - expected));
    }
    errors.push(max);
  }
  return { seconds, rate: sr, maxFrameErrors: errors, elapsedMs: Math.round(performance.now() - time) };
};
