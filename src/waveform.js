import { pickLevel } from './core/peaks.js';
import { visibleLines, barPosition } from './core/beatgrid.js';
import { clamp } from './core/util.js';

export function paint(canvas, media, options = {}) {
  const rect = canvas.getBoundingClientRect(),
    w = Math.round(rect.width),
    h = Math.round(rect.height);
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = '#10171b';
  g.fillRect(0, 0, w, h);
  if (!media) return;
  const { buffer, peaks } = media,
    left = options.left || 0,
    length = options.length || buffer.duration;
  const sr = buffer.sampleRate,
    scale = (length * sr) / w,
    x = (t) => ((t - left) / length) * w;
  const level = pickLevel(peaks, scale),
    colors = options.color || '#55cbb4';
  const lanes = options.stereo ? peaks.channels : 1;
  const sections = options.sections || [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i],
      xx = x(s.start),
      end = x(s.end);
    if (end < 0 || xx > w) continue;
    g.fillStyle = ['#669fcc', '#b79bd8', '#5bad91', '#cf9977'][i % 4];
    g.globalAlpha = 0.15;
    g.fillRect(xx, 0, end - xx, h);
    g.globalAlpha = 1;
    if (end - Math.max(0, xx) > 35) {
      g.fillStyle = '#bdd0d4';
      g.font = '10px Segoe UI';
      g.fillText(s.label + ' ?', Math.max(3, xx + 3), h - 4);
    }
  }
  if (options.grid) {
    for (const line of visibleLines(options.grid, left, left + length, w / length)) {
      const xx = Math.round(x(line.time)) + 0.5;
      g.strokeStyle = line.phrase ? '#8e8662' : line.downbeat ? '#476367' : '#28363b';
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, h);
      g.stroke();
      if (line.downbeat && (line.phrase || ((240 / options.grid.bpm) * w) / length > 30)) {
        g.fillStyle = line.phrase ? '#e9c989' : '#93abae';
        g.font = '10px monospace';
        g.fillText(String(barPosition(options.grid, line.time).bar), xx + 3, 12);
      }
    }
  }
  for (let c = 0; c < lanes; c++) {
    const lane = h / lanes,
      cy = lane * (c + 0.5),
      amp = lane * 0.38;
    g.beginPath();
    g.strokeStyle = colors;
    for (let px = 0; px < w; px++) {
      const frame = (left + (px / w) * length) * sr;
      let lo = 0,
        hi = 0;
      if (scale < peaks.base) {
        const data = buffer.getChannelData(c);
        for (
          let j = Math.floor(frame);
          j < Math.min(data.length, Math.max(Math.floor(frame) + 1, Math.ceil(frame + scale)));
          j++
        ) {
          lo = Math.min(lo, data[j]);
          hi = Math.max(hi, data[j]);
        }
      } else {
        const from = Math.floor(frame / level.step),
          end = Math.min(level.min[c].length, Math.max(from + 1, Math.ceil((frame + scale) / level.step)));
        for (let j = from; j < end; j++) {
          lo = Math.min(lo, level.min[c][j]);
          hi = Math.max(hi, level.max[c][j]);
        }
      }
      if (options.rgb) {
        const bin = Math.min(peaks.bands.length / 3 - 1, Math.floor(frame / peaks.base)) * 3;
        const [low, mid, high] = [peaks.bands[bin], peaks.bands[bin + 1], peaks.bands[bin + 2]];
        g.fillStyle =
          'rgb(' +
          Math.round(54 + low * 0.73) +
          ' ' +
          Math.round(110 + mid * 0.55) +
          ' ' +
          Math.round(110 + high * 0.55) +
          ')';
        g.fillRect(px, cy - hi * amp, 1, Math.max(1, (hi - lo) * amp));
        continue;
      }
      g.moveTo(px + 0.5, cy - hi * amp);
      g.lineTo(px + 0.5, cy - lo * amp + 0.5);
    }
    g.stroke();
  }
  for (const r of options.regions || []) {
    g.strokeStyle = r.color || '#57cbb3';
    g.strokeRect(x(r.start / sr), 17, (((r.end - r.start) / sr) * w) / length, Math.max(5, h - 35));
  }
  if (options.selection) {
    const [a, b] = options.selection;
    g.fillStyle = '#69e2c333';
    g.strokeStyle = '#85efd3';
    g.fillRect(x(a / sr), 0, (((b - a) / sr) * w) / length, h);
    g.strokeRect(x(a / sr), 1, (((b - a) / sr) * w) / length, h - 2);
  }
}
export function frameAt(event, canvas, view, buffer) {
  const r = canvas.getBoundingClientRect();
  return clamp(
    Math.round((view.left + ((event.clientX - r.left) / r.width) * view.length) * buffer.sampleRate),
    0,
    buffer.length,
  );
}
