import type { AudioBufferLike } from "./vad";
import type { BeatState } from "./metronome";

export interface BeatMap {
  /** Exact detected beat timestamps in track seconds (sorted ascending) */
  beats: number[];
  /** Median tempo across the recording (0.1 BPM precision) */
  medianBpm: number;
  minBpm: number;
  maxBpm: number;
  duration: number;
}

export type BeatGridScale = 0.5 | 1 | 2;

export interface BeatTrackerOptions {
  minBpm?: number;
  maxBpm?: number;
  /** Preference center for flamenco/tientos pulse (default: 88 BPM) */
  priorCenterBpm?: number;
  /** High DP transition tightness to keep a rock-steady, low-jitter compás (default: 480) */
  tightness?: number;
}

/** Fast iterative radix-2 Cooley-Tukey FFT (in-place, N must be power of 2). */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/**
 * Computes a dual-band log-spectral-flux onset envelope weighted toward low-mid
 * flamenco thumb/pulgar & golpe accents (60–500 Hz) + broadband strum attacks (500–4500 Hz).
 */
export function computeOnsetEnvelope(buffer: AudioBufferLike): {
  onset: Float32Array;
  fps: number;
  duration: number;
} {
  const sr = buffer.sampleRate;
  const totalLen = buffer.length;
  const duration = totalLen / sr;
  if (totalLen < 1024 || buffer.numberOfChannels === 0) {
    return { onset: new Float32Array(0), fps: 100, duration };
  }

  const ds = Math.max(1, Math.round(sr / 12000));
  const sr2 = sr / ds;
  const dsLen = Math.floor(totalLen / ds);
  const mono = new Float32Array(dsLen);
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  if (ch1) {
    for (let i = 0; i < dsLen; i++) {
      const idx = i * ds;
      mono[i] = 0.5 * (ch0[idx] + ch1[idx]);
    }
  } else {
    for (let i = 0; i < dsLen; i++) {
      mono[i] = ch0[i * ds];
    }
  }

  const win = 512;
  const hop = 128;
  const fps = sr2 / hop;
  const numFrames = dsLen >= win ? Math.floor((dsLen - win) / hop) + 1 : 0;
  if (numFrames < 4) {
    return { onset: new Float32Array(0), fps, duration };
  }

  const hann = new Float32Array(win);
  for (let i = 0; i < win; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (win - 1)));
  }

  const halfBins = (win >> 1) + 1;
  const lowMin = Math.max(1, Math.floor((60 * win) / sr2));
  const lowMax = Math.min(halfBins - 1, Math.ceil((500 * win) / sr2));
  const hiMin = Math.min(halfBins - 1, lowMax + 1);
  const hiMax = Math.min(halfBins - 1, Math.ceil((4500 * win) / sr2));

  const re = new Float32Array(win);
  const im = new Float32Array(win);
  const prevLogMag = new Float32Array(halfBins);
  const rawFlux = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    for (let i = 0; i < win; i++) {
      re[i] = mono[start + i] * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);

    let lowFlux = 0;
    let hiFlux = 0;
    for (let b = lowMin; b <= hiMax; b++) {
      const mag = Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      const logMag = Math.log1p(10 * mag);
      const d = logMag - prevLogMag[b];
      if (f > 0 && d > 0) {
        if (b <= lowMax) lowFlux += d;
        else if (b >= hiMin) hiFlux += d;
      }
      prevLogMag[b] = logMag;
    }
    // Weight low-mid compás/pulgar accents higher so rapid high-string picados don't destabilize the beat
    const lowNorm = lowFlux / Math.max(1, lowMax - lowMin + 1);
    const hiNorm = hiFlux / Math.max(1, hiMax - hiMin + 1);
    rawFlux[f] = 0.65 * lowNorm + 0.35 * hiNorm;
  }

  // Adaptive local-mean subtraction (0.4 s window)
  const halfWin = Math.max(2, Math.round(0.2 * fps));
  const prefix = new Float64Array(numFrames + 1);
  for (let i = 0; i < numFrames; i++) {
    prefix[i + 1] = prefix[i] + rawFlux[i];
  }

  const onset = new Float32Array(numFrames);
  let sumSq = 0;
  for (let i = 0; i < numFrames; i++) {
    const a = Math.max(0, i - halfWin);
    const b = Math.min(numFrames, i + halfWin + 1);
    const localMean = (prefix[b] - prefix[a]) / (b - a);
    const v = Math.max(0, rawFlux[i] - localMean);
    onset[i] = v;
    sumSq += v * v;
  }

  const std = Math.sqrt(sumSq / numFrames + 1e-12);
  if (std > 1e-6) {
    for (let i = 0; i < numFrames; i++) {
      onset[i] /= std;
    }
  }

  return { onset, fps, duration };
}

/**
 * Estimates a very smooth local beat-period curve (28 s windows, 5-point median + moving average)
 * so the beat grid never jumps erratically between consecutive beats.
 */
function estimateLocalPeriodFrames(
  onset: Float32Array,
  fps: number,
  minBpm: number,
  maxBpm: number,
  priorCenterBpm: number
): Float32Array {
  const n = onset.length;
  const minLag = Math.max(4, Math.floor((60 / maxBpm) * fps));
  const maxLag = Math.min(Math.floor(n / 3), Math.ceil((60 / minBpm) * fps));
  const defaultPeriod = (60 / priorCenterBpm) * fps;

  if (maxLag <= minLag) {
    const out = new Float32Array(n);
    out.fill(defaultPeriod);
    return out;
  }

  // Wide 28 s windows stepping every 12 s for musical stability
  const winFrames = Math.min(n, Math.round(28 * fps));
  const stepFrames = Math.max(1, Math.round(12 * fps));
  const centers: number[] = [];
  const bestLags: number[] = [];

  for (let start = 0; start < n; start += stepFrames) {
    const end = Math.min(n, start + winFrames);
    if (end - start < maxLag * 2 && centers.length > 0) break;
    const len = end - start;
    if (len < minLag * 2) break;

    let bestScore = -1;
    let bestLag = defaultPeriod;

    for (let lag = minLag; lag <= maxLag && lag * 2 < len; lag++) {
      let s1 = 0;
      const limit1 = len - lag;
      for (let i = 0; i < limit1; i += 2) {
        s1 += onset[start + i] * onset[start + i + lag];
      }
      s1 /= Math.max(1, limit1 / 2);

      let s2 = 0;
      const lag2 = lag * 2;
      if (lag2 < len) {
        const limit2 = len - lag2;
        for (let i = 0; i < limit2; i += 2) {
          s2 += onset[start + i] * onset[start + i + lag2];
        }
        s2 /= Math.max(1, limit2 / 2);
      }

      // Also check 4*lag (full 4-beat tientos compás reinforcement!)
      let s4 = 0;
      const lag4 = lag * 4;
      if (lag4 < len) {
        const limit4 = len - lag4;
        for (let i = 0; i < limit4; i += 4) {
          s4 += onset[start + i] * onset[start + i + lag4];
        }
        s4 /= Math.max(1, limit4 / 4);
      }

      const bpm = (60 * fps) / lag;
      const logRatio = Math.log2(bpm / priorCenterBpm);
      const prior = Math.exp(-0.5 * (logRatio / 0.5) ** 2);
      const score = (s1 + 0.5 * s2 + 0.35 * s4) * prior;
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }

    centers.push((start + end) * 0.5);
    bestLags.push(bestLag);
    if (end >= n) break;
  }

  if (bestLags.length === 0) {
    const out = new Float32Array(n);
    out.fill(defaultPeriod);
    return out;
  }

  // 5-point median filter to eliminate octave/triplet jumps
  const med = bestLags.slice();
  for (let i = 0; i < bestLags.length; i++) {
    const win: number[] = [];
    for (let d = -2; d <= 2; d++) {
      const idx = Math.max(0, Math.min(bestLags.length - 1, i + d));
      win.push(bestLags[idx]);
    }
    win.sort((a, b) => a - b);
    med[i] = win[2];
  }

  // Gentle 3-point moving average for butter-smooth tempo transitions
  const smoothed = med.slice();
  for (let i = 1; i < med.length - 1; i++) {
    smoothed[i] = 0.25 * med[i - 1] + 0.5 * med[i] + 0.25 * med[i + 1];
  }

  const periodCurve = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    if (f <= centers[0]) {
      periodCurve[f] = smoothed[0];
    } else if (f >= centers[centers.length - 1]) {
      periodCurve[f] = smoothed[smoothed.length - 1];
    } else {
      let k = 0;
      while (k < centers.length - 2 && f > centers[k + 1]) k++;
      const frac = (f - centers[k]) / Math.max(1, centers[k + 1] - centers[k]);
      periodCurve[f] = smoothed[k] * (1 - frac) + smoothed[k + 1] * frac;
    }
  }

  return periodCurve;
}

/**
 * Low-jitter Dynamic Programming beat tracker (Ellis 2007 with high transition tightness
 * and smooth local tempo tracking) so the metronome stays musically steady a compás.
 */
/** First moment the recording is actually audible (skips leading digital silence). */
export function firstAudibleTime(buffer: AudioBufferLike, threshold = 0.008): number {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const win = Math.max(1, Math.floor(sr * 0.02));
  for (let i = 0; i + win <= buffer.length; i += win) {
    let sum = 0;
    for (let k = 0; k < win; k++) {
      const s = ch1 ? 0.5 * (ch0[i + k] + ch1[i + k]) : ch0[i + k];
      sum += s * s;
    }
    if (Math.sqrt(sum / win) >= threshold) return i / sr;
  }
  return 0;
}

export function detectBeatMap(
  buffer: AudioBufferLike,
  options: BeatTrackerOptions = {}
): BeatMap {
  const minBpm = options.minBpm ?? 55;
  const maxBpm = options.maxBpm ?? 135;
  const priorCenterBpm = options.priorCenterBpm ?? 88;
  const tightness = options.tightness ?? 480;

  const { onset, fps, duration } = computeOnsetEnvelope(buffer);
  const n = onset.length;
  if (n < 16 || duration < 1) {
    return { beats: [], medianBpm: 78, minBpm: 78, maxBpm: 78, duration };
  }

  const periodCurve = estimateLocalPeriodFrames(onset, fps, minBpm, maxBpm, priorCenterBpm);

  const localScore = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? onset[i - 1] : 0;
    const next = i < n - 1 ? onset[i + 1] : 0;
    localScore[i] = 0.25 * prev + 0.5 * onset[i] + 0.25 * next;
  }

  const cumScore = new Float32Array(n);
  const backlink = new Int32Array(n).fill(-1);

  for (let t = 0; t < n; t++) {
    const tau = periodCurve[t];
    // Tight search window prevents sudden 2x / 0.5x jumps between adjacent beats
    const pMin = Math.max(2, Math.round(tau * 0.78));
    const pMax = Math.min(t, Math.round(tau * 1.28));

    let bestPrev = -1;
    let bestVal = 0;

    for (let p = pMin; p <= pMax; p++) {
      const ratio = Math.log(p / tau);
      const val = cumScore[t - p] - tightness * ratio * ratio;
      if (bestPrev === -1 || val > bestVal) {
        bestVal = val;
        bestPrev = t - p;
      }
    }

    if (bestPrev !== -1 && bestVal > 0) {
      cumScore[t] = localScore[t] + bestVal;
      backlink[t] = bestPrev;
    } else {
      cumScore[t] = localScore[t];
      backlink[t] = -1;
    }
  }

  const tailFrames = Math.min(n, Math.max(4, Math.round(2.5 * fps)));
  let bestEnd = n - 1;
  let maxEndScore = -Infinity;
  for (let i = n - tailFrames; i < n; i++) {
    if (cumScore[i] > maxEndScore) {
      maxEndScore = cumScore[i];
      bestEnd = i;
    }
  }

  const beatFrames: number[] = [];
  let cur = bestEnd;
  while (cur >= 0) {
    beatFrames.push(cur);
    cur = backlink[cur];
  }
  beatFrames.reverse();

  // Convert frame indices to track seconds, compensating for Hann FFT window alignment
  const halfWinSec = 2 / fps;
  const rawBeats: number[] = [];
  for (const f of beatFrames) {
    const sec = f / fps + halfWinSec;
    if (rawBeats.length === 0 || sec > rawBeats[rawBeats.length - 1] + 0.15) {
      rawBeats.push(sec);
    }
  }

  // Drop beats that fall in the leading silence. On David's guitar WAV the tracker
  // invented beats from 0.6 s while the guitar only enters at 4.44 s, and that
  // silent grid made the first real attack land on beat 3 while t=0 showed beat 4.
  const audibleAt = firstAudibleTime(buffer);
  const beatsAll = rawBeats.filter((sec) => sec >= audibleAt - 0.08);
  const beats = (beatsAll.length >= 2 ? beatsAll : rawBeats).slice();
  for (let pass = 0; pass < 2; pass++) {
    const prev = beats.slice();
    for (let i = 1; i < beats.length - 1; i++) {
      const mid = 0.5 * (prev[i - 1] + prev[i + 1]);
      beats[i] = 0.55 * prev[i] + 0.45 * mid;
    }
  }

  const ibiBpms: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const dt = beats[i] - beats[i - 1];
    if (dt > 0.25 && dt < 2.0) {
      ibiBpms.push(60 / dt);
    }
  }
  ibiBpms.sort((a, b) => a - b);

  const round1 = (v: number) => Math.round(v * 10) / 10;
  const medianBpm = ibiBpms.length > 0 ? round1(ibiBpms[Math.floor(ibiBpms.length / 2)]) : 78;
  const p10 = ibiBpms.length > 0 ? round1(ibiBpms[Math.floor(ibiBpms.length * 0.1)]) : medianBpm;
  const p90 = ibiBpms.length > 0 ? round1(ibiBpms[Math.floor(ibiBpms.length * 0.9)]) : medianBpm;

  return {
    beats,
    medianBpm,
    minBpm: p10,
    maxBpm: p90,
    duration,
  };
}

/**
 * Scales a beat grid by ÷2 (half-time: every other beat) or ×2 (double-time: adds midpoints).
 */
export function scaleBeatGrid(beats: number[], scale: BeatGridScale): number[] {
  if (beats.length < 2 || scale === 1) return beats;
  if (scale === 0.5) {
    const out: number[] = [];
    for (let i = 0; i < beats.length; i += 2) {
      out.push(beats[i]);
    }
    return out;
  }
  const out: number[] = [];
  for (let i = 0; i < beats.length; i++) {
    out.push(beats[i]);
    if (i < beats.length - 1) {
      out.push(0.5 * (beats[i] + beats[i + 1]));
    }
  }
  return out;
}

export function findBeatIndexAtTime(beats: number[], timeSec: number): number {
  if (beats.length === 0 || timeSec < beats[0] - 1e-6) return -1;
  let lo = 0;
  let hi = beats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= timeSec + 1e-6) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function findNearestBeatIndex(
  beats: number[],
  timeSec: number,
  fineOffsetSec = 0
): number {
  if (beats.length === 0) return 0;
  const target = timeSec - fineOffsetSec;
  const idx = findBeatIndexAtTime(beats, target);
  if (idx < 0) return 0;
  if (idx >= beats.length - 1) return beats.length - 1;
  return Math.abs(target - beats[idx]) <= Math.abs(beats[idx + 1] - target) ? idx : idx + 1;
}

export function getBeatStateFromMap(
  trackTimeSec: number,
  beats: number[],
  downbeatIndex: number,
  fineOffsetSec = 0
): BeatState & { localBpm: number } {
  if (beats.length < 2) {
    return { beat: 1, beatIndex: 0, progress: 0, localBpm: 78 };
  }

  const shifted = trackTimeSec - fineOffsetSec;
  const idx = findBeatIndexAtTime(beats, shifted);

  if (idx < 0) {
    // Before the first detected beat, wait on the label of that first beat
    // (beat 1 by default) instead of counting backward into the previous 4.
    const firstDt = Math.max(0.2, beats[1] - beats[0]);
    const mod = (((0 - downbeatIndex) % 4) + 4) % 4;
    return {
      beat: (mod + 1) as 1 | 2 | 3 | 4,
      beatIndex: 0,
      progress: 0,
      localBpm: Math.round((60 / firstDt) * 10) / 10,
    };
  }

  const dt =
    idx < beats.length - 1
      ? Math.max(0.15, beats[idx + 1] - beats[idx])
      : Math.max(0.15, beats[idx] - beats[idx - 1]);

  let beatIndex = idx;
  let progress = (shifted - beats[idx]) / dt;
  if (progress >= 1 && idx === beats.length - 1) {
    const extra = Math.floor(progress);
    beatIndex = idx + extra;
    progress -= extra;
  }

  const mod = (((beatIndex - downbeatIndex) % 4) + 4) % 4;
  return {
    beat: (mod + 1) as 1 | 2 | 3 | 4,
    beatIndex,
    progress: Math.min(0.999999, Math.max(0, progress)),
    localBpm: Math.round((60 / dt) * 10) / 10,
  };
}
