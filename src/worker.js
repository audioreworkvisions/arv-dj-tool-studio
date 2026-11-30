import { analyzeTrack } from './core/analysis.js';
import { buildPeaks, peakTransferables } from './core/peaks.js';
import { renderRegion } from './core/regions.js';
import { encodeWav } from './core/wav.js';

self.onmessage = ({ data }) => {
  try {
    const { channels, rate, task } = data;
    if (task === 'wav') {
      const bytes = encodeWav(channels, rate, { bits: '32f' });
      self.postMessage({ result: bytes }, [bytes.buffer]);
    } else if (task === 'region') {
      const result = renderRegion(channels, rate, data.region, data.roll);
      self.postMessage(
        { result },
        result.map((c) => c.buffer),
      );
    } else {
      const peaks = buildPeaks(channels, rate);
      const analysis = data.cached ?? analyzeTrack(channels, rate);
      self.postMessage({ result: { analysis, peaks } }, peakTransferables(peaks));
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
