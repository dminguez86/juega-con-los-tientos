export interface AudioBufferLike {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly duration: number;
  getChannelData(channel: number): Float32Array;
}

export interface VadOptions {
  /** RMS threshold in dB to consider voice active (calibrated default: -38 dB) */
  thresholdDb: number;
  /** Minimum silence gap (ms) to split two vocal phrases (default: 350 ms) */
  minPauseMs: number;
  /** Minimum phrase duration (ms) to keep a detected vocal phrase (default: 250 ms) */
  minPhraseMs: number;
  /** Hysteresis margin in dB below thresholdDb to exit active state (default: 3 dB) */
  hysteresisDb?: number;
}

export interface VocalSegment {
  id: string;
  index: number;
  start: number;
  end: number;
}

export interface VadResult {
  segments: VocalSegment[];
  rmsDb: Float32Array;
  hopSec: number;
  duration: number;
  activeSeconds: number;
}

export const DEFAULT_VAD_OPTIONS: VadOptions = {
  thresholdDb: -38,
  minPauseMs: 350,
  minPhraseMs: 250,
  hysteresisDb: 3,
};

const WINDOW_SEC = 0.04; // 40 ms RMS window
const HOP_SEC = 0.02;    // 20 ms hop

/**
 * Precomputes the mono RMS envelope in dB (40 ms window, 20 ms hop) once per loaded vocal buffer
 * so moving VAD sliders is instantaneous even for 6+ minute 48 kHz WAV files.
 */
export function computeRmsEnvelopeDb(buffer: AudioBufferLike): {
  rmsDb: Float32Array;
  hopSec: number;
  duration: number;
} {
  const sr = buffer.sampleRate;
  const totalLen = buffer.length;
  const numCh = buffer.numberOfChannels;
  const winSamples = Math.max(1, Math.floor(sr * WINDOW_SEC));
  const hopSamples = Math.max(1, Math.floor(sr * HOP_SEC));
  const numFrames = totalLen >= winSamples ? Math.floor((totalLen - winSamples) / hopSamples) + 1 : 0;

  const rmsDb = new Float32Array(numFrames);
  if (numFrames === 0 || numCh === 0) {
    return { rmsDb, hopSec: HOP_SEC, duration: totalLen / sr };
  }

  const ch0 = buffer.getChannelData(0);
  const ch1 = numCh > 1 ? buffer.getChannelData(1) : null;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = start + winSamples;
    let sumSq = 0;
    if (ch1) {
      for (let i = start; i < end; i++) {
        const mono = 0.5 * (ch0[i] + ch1[i]);
        sumSq += mono * mono;
      }
    } else {
      for (let i = start; i < end; i++) {
        const s = ch0[i];
        sumSq += s * s;
      }
    }
    const rms = Math.sqrt(sumSq / winSamples + 1e-12);
    rmsDb[f] = 20 * Math.log10(rms);
  }

  return { rmsDb, hopSec: HOP_SEC, duration: totalLen / sr };
}

/**
 * Runs Voice Activity Detection from a precomputed RMS dB envelope.
 */
export function detectVocalSegmentsFromRms(
  rmsDb: Float32Array,
  hopSec: number,
  duration: number,
  options: VadOptions
): VadResult {
  const enterDb = options.thresholdDb;
  const exitDb = options.thresholdDb - (options.hysteresisDb ?? 3);
  const minPauseFrames = Math.max(1, Math.round(options.minPauseMs / 1000 / hopSec));
  const minPhraseFrames = Math.max(1, Math.round(options.minPhraseMs / 1000 / hopSec));

  const raw: Array<[number, number]> = [];
  let inSeg = false;
  let segStart = 0;

  for (let i = 0; i < rmsDb.length; i++) {
    const db = rmsDb[i];
    if (!inSeg && db >= enterDb) {
      inSeg = true;
      segStart = i;
    } else if (inSeg && db < exitDb) {
      inSeg = false;
      raw.push([segStart, i]);
    }
  }
  if (inSeg) {
    raw.push([segStart, rmsDb.length]);
  }

  // Merge gaps shorter than minPauseFrames
  const merged: Array<[number, number]> = [];
  for (const seg of raw) {
    if (merged.length > 0 && seg[0] - merged[merged.length - 1][1] < minPauseFrames) {
      merged[merged.length - 1][1] = seg[1];
    } else {
      merged.push([seg[0], seg[1]]);
    }
  }

  // Filter out short transients
  const segments: VocalSegment[] = [];
  let activeSeconds = 0;
  for (const [s, e] of merged) {
    if (e - s >= minPhraseFrames) {
      const start = Math.max(0, s * hopSec);
      const end = Math.min(duration, e * hopSec);
      if (end > start) {
        const idx = segments.length;
        segments.push({
          id: `phrase-${idx}`,
          index: idx,
          start,
          end,
        });
        activeSeconds += end - start;
      }
    }
  }

  return { segments, rmsDb, hopSec, duration, activeSeconds };
}

/**
 * Convenience wrapper that computes RMS and detects vocal segments directly from an AudioBufferLike.
 */
export function detectVocalSegments(
  buffer: AudioBufferLike,
  options: VadOptions = DEFAULT_VAD_OPTIONS
): VadResult {
  const { rmsDb, hopSec, duration } = computeRmsEnvelopeDb(buffer);
  return detectVocalSegmentsFromRms(rmsDb, hopSec, duration, options);
}

/**
 * Downsamples an AudioBuffer into compact peak amplitudes (0..1) for smooth 60fps Canvas rendering
 * without keeping extra copies of 70+ MB buffers.
 */
export function extractWaveformPeaks(buffer: AudioBufferLike, bucketCount = 4000): Float32Array {
  const len = buffer.length;
  const count = Math.min(bucketCount, Math.max(1, len));
  const peaks = new Float32Array(count);
  if (len === 0 || buffer.numberOfChannels === 0) return peaks;

  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const samplesPerBucket = len / count;
  // Stride for very large buffers so extraction takes < 30 ms even for 19M samples
  const step = Math.max(1, Math.floor(samplesPerBucket / 64));

  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * samplesPerBucket);
    const end = Math.min(len, Math.floor((b + 1) * samplesPerBucket));
    let maxVal = 0;
    for (let i = start; i < end; i += step) {
      const v0 = Math.abs(ch0[i]);
      const v = ch1 ? Math.max(v0, Math.abs(ch1[i])) : v0;
      if (v > maxVal) maxVal = v;
    }
    peaks[b] = maxVal;
  }

  return peaks;
}
