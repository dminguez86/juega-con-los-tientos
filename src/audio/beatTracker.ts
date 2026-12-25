import type { AudioBufferLike } from "./vad";
import type { BeatState } from "./metronome";

export interface TempoSection {
  index: number;
  startSec: number;
  endSec: number;
  medianBpm: number;
  beatStartIndex: number;
  /** Exclusive end index in the unified beat array */
  beatEndIndex: number;
  /** Beat index that is counted as 1 for this section */
  downbeatIndex: number;
}

export interface BeatMap {
  /** Exact detected beat timestamps in track seconds (sorted ascending) */
  beats: number[];
  /** Median tempo across the recording (0.1 BPM precision) */
  medianBpm: number;
  minBpm: number;
  maxBpm: number;
  duration: number;
  /** Automatic tempo regimes (palo changes). One section when the pulse stays stable. */
  sections?: TempoSection[];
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
  fineOffsetSec = 0,
  sections?: TempoSection[],
  sectionDownbeats?: number[]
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
    const startDownbeat = downbeatForBeatIndex(0, downbeatIndex, sections, sectionDownbeats);
  const mod = (((0 - startDownbeat) % 4) + 4) % 4;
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

  const activeDownbeat = downbeatForBeatIndex(beatIndex, downbeatIndex, sections, sectionDownbeats);
  const mod = (((beatIndex - activeDownbeat) % 4) + 4) % 4;
  return {
    beat: (mod + 1) as 1 | 2 | 3 | 4,
    beatIndex,
    progress: Math.min(0.999999, Math.max(0, progress)),
    localBpm: Math.round((60 / dt) * 10) / 10,
  };
}

function sliceBuffer(buffer: AudioBufferLike, startSec: number, endSec: number): AudioBufferLike {
  const sr = buffer.sampleRate;
  const start = Math.max(0, Math.min(buffer.length, Math.floor(startSec * sr)));
  const end = Math.max(start + 1, Math.min(buffer.length, Math.floor(endSec * sr)));
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c).subarray(start, end));
  }
  return {
    sampleRate: sr,
    length: end - start,
    numberOfChannels: buffer.numberOfChannels,
    duration: (end - start) / sr,
    getChannelData: (c: number) => channels[Math.min(c, channels.length - 1)] ?? channels[0],
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function medianBpmBetween(beats: number[], fromSec: number, toSec: number): number {
  const bpms: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    if (beats[i - 1] >= fromSec && beats[i] <= toSec) {
      const dt = beats[i] - beats[i - 1];
      if (dt > 0.2 && dt < 2) bpms.push(60 / dt);
    }
  }
  return median(bpms);
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

interface TempoWindow {
  start: number;
  end: number;
  baseBpm: number;
  fastBpm: number;
  changed: boolean;
}

function classifyWindows(buffer: AudioBufferLike, referenceBpm: number): TempoWindow[] {
  const duration = buffer.duration || buffer.length / buffer.sampleRate;
  const win = 10;
  const step = 2;
  const out: TempoWindow[] = [];
  if (duration < win + 4 || referenceBpm <= 0) return out;

  const faster = referenceBpm < 120;
  for (let start = 0; start + 6 <= duration; start += step) {
    const end = Math.min(duration, start + win);
    if (end - start < 6) break;
    const slice = sliceBuffer(buffer, start, end);
    const base = detectBeatMap(slice).medianBpm;
    let changed = false;
    let fastBpm = base;
    if (faster) {
      const fast = detectBeatMap(slice, {
        minBpm: referenceBpm * 1.35,
        maxBpm: Math.min(190, referenceBpm * 1.88),
        priorCenterBpm: referenceBpm * 1.68,
      }).medianBpm;
      fastBpm = fast;
      const half = fast / 2;
      const twoThirds = (fast * 2) / 3;
      const fastOk = fast >= referenceBpm * 1.38 && fast <= referenceBpm * 1.86;
      const isHalf = Math.abs(base - half) / Math.max(1, half) < 0.08;
      const isTwoThirds =
        Math.abs(base - twoThirds) / Math.max(1, twoThirds) < 0.07 && base > referenceBpm * 1.06;
      const leftReference = Math.abs(base - referenceBpm) / referenceBpm > 0.08;
      changed = fastOk && leftReference && (isHalf || isTwoThirds);
    } else {
      // Opening pulse is already fast: look for a sustained drop toward ~2/3 or ~1/2.
      const slow = detectBeatMap(slice, {
        minBpm: Math.max(50, referenceBpm * 0.48),
        maxBpm: referenceBpm * 0.82,
        priorCenterBpm: referenceBpm * 0.62,
      }).medianBpm;
      fastBpm = slow;
      const drop = (referenceBpm - slow) / referenceBpm;
      changed = drop >= 0.18 && slow >= referenceBpm * 0.48 && slow <= referenceBpm * 0.82;
    }
    out.push({ start, end, baseBpm: base, fastBpm, changed });
  }
  return out;
}

function bridgeAndFindRuns(windows: TempoWindow[]): Array<{ from: number; to: number }> {
  const flags = windows.map((w) => w.changed);
  // Bridge gaps up to 14 s (7 steps of 2 s) that sit between changed windows.
  const maxGap = 7;
  let i = 0;
  while (i < flags.length) {
    if (flags[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < flags.length && !flags[j]) j++;
    const gap = j - i;
    if (i > 0 && j < flags.length && gap <= maxGap) {
      for (let k = i; k < j; k++) flags[k] = true;
    }
    i = j;
  }

  const runs: Array<{ from: number; to: number }> = [];
  i = 0;
  while (i < flags.length) {
    if (!flags[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < flags.length && flags[j]) j++;
    const spanSec = windows[j - 1].end - windows[i].start;
    const changedCount = windows.slice(i, j).filter((w) => w.changed).length;
    if (spanSec >= 14 && changedCount >= 4) {
      runs.push({ from: i, to: j });
    }
    i = j;
  }
  return runs;
}

function rmsEnvelope(buffer: AudioBufferLike, hopSec = 0.02): { rms: Float32Array; hopSec: number } {
  const sr = buffer.sampleRate;
  const hop = Math.max(1, Math.floor(sr * hopSec));
  const n = Math.floor(buffer.length / hop);
  const rms = new Float32Array(n);
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const start = i * hop;
    for (let k = 0; k < hop; k++) {
      const s = ch1 ? 0.5 * (ch0[start + k] + ch1[start + k]) : ch0[start + k];
      sum += s * s;
    }
    rms[i] = Math.sqrt(sum / hop);
  }
  return { rms, hopSec: hop / sr };
}

/** Deep cortes (near-silence) used to place a palo change on the entrance after the remate. */
function findDeepGaps(
  buffer: AudioBufferLike,
  fromSec: number,
  toSec: number
): Array<{ start: number; end: number }> {
  const { rms, hopSec } = rmsEnvelope(buffer);
  const positive = Array.from(rms).filter((v) => v > 0.0005).sort((a, b) => a - b);
  const med = positive.length ? positive[Math.floor(positive.length / 2)] : 0.05;
  const thresh = Math.max(0.0025, Math.min(0.008, med * 0.08));
  const gaps: Array<{ start: number; end: number }> = [];
  let gapStart = -1;
  for (let i = 0; i < rms.length; i++) {
    const t = i * hopSec;
    const quiet = rms[i] < thresh;
    if (quiet && gapStart < 0) gapStart = t;
    if ((!quiet || i === rms.length - 1) && gapStart >= 0) {
      const gapEnd = quiet && i === rms.length - 1 ? t + hopSec : t;
      if (gapEnd - gapStart >= 0.28 && gapEnd >= fromSec && gapStart <= toSec) {
        gaps.push({ start: gapStart, end: gapEnd });
      }
      gapStart = -1;
    }
  }
  return gaps;
}

function onsetAt(onset: Float32Array, fps: number, timeSec: number): number {
  const frame = Math.round((timeSec - 2 / fps) * fps);
  let best = 0;
  for (let k = frame - 2; k <= frame + 2; k++) {
    if (k >= 0 && k < onset.length) best = Math.max(best, onset[k]);
  }
  return best;
}

function meanOnset(beats: number[], onset: Float32Array, fps: number, fromSec: number, toSec: number): number {
  let sum = 0;
  let n = 0;
  for (const t of beats) {
    if (t >= fromSec && t < toSec) {
      sum += onsetAt(onset, fps, t);
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

/** When there is no corte, place the boundary where the new pulse starts fitting the attacks better. */
function refineBoundaryByFit(
  buffer: AudioBufferLike,
  roughStart: number,
  slowBeats: number[],
  newOptions: BeatTrackerOptions
): number {
  const { onset, fps } = computeOnsetEnvelope(buffer);
  if (onset.length < 8) return roughStart;
  const contextStart = Math.max(0, roughStart - 6);
  const slice = sliceBuffer(buffer, contextStart, buffer.duration || buffer.length / buffer.sampleRate);
  const fast = detectBeatMap(slice, newOptions).beats.map((t) => t + contextStart);
  let bestT = roughStart;
  let bestScore = -Infinity;
  const from = Math.max(1, roughStart - 4);
  const to = roughStart + 12;
  for (let b = from; b <= to; b += 0.25) {
    const beforeSlow = meanOnset(slowBeats, onset, fps, b - 8, b);
    const beforeFast = meanOnset(fast, onset, fps, b - 8, b);
    const afterSlow = meanOnset(slowBeats, onset, fps, b, b + 8);
    const afterFast = meanOnset(fast, onset, fps, b, b + 8);
    const score = beforeSlow - beforeFast + (afterFast - afterSlow);
    if (score > bestScore) {
      bestScore = score;
      bestT = b;
    }
  }
  // Snap back onto the first new-pulse beat if the fit lands just after it.
  let snapped = bestT;
  for (const t of fast) {
    if (t <= bestT + 0.02 && bestT - t <= 0.32 && t >= bestT - 0.32) snapped = t;
  }
  return snapped;
}

function refineBoundary(
  buffer: AudioBufferLike,
  roughStart: number,
  earliest: number,
  slowBeats: number[],
  newOptions: BeatTrackerOptions
): number {
  const lookFrom = Math.max(earliest, roughStart - 14);
  const lookTo = roughStart + 10;
  const gaps = findDeepGaps(buffer, lookFrom, lookTo);
  const duration = buffer.duration || buffer.length / buffer.sampleRate;
  const allGaps = findDeepGaps(buffer, 0, duration);
  const sparse = allGaps.length <= Math.max(3, duration / 12);
  if (sparse) {
    const eligible = gaps.filter((g) => g.end >= lookFrom && g.end <= lookTo && g.end - g.start >= 0.45);
    if (eligible.length > 0) return eligible[eligible.length - 1].end;
  }
  return refineBoundaryByFit(buffer, roughStart, slowBeats, newOptions);
}

function sectionMedianBpm(beats: number[]): number {
  const bpms: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const dt = beats[i] - beats[i - 1];
    if (dt > 0.18 && dt < 2) bpms.push(60 / dt);
  }
  return bpms.length ? round1(median(bpms)) : 78;
}

function assignSectionIndices(beats: number[], sections: TempoSection[]): void {
  for (const section of sections) {
    let start = beats.findIndex((t) => t >= section.startSec - 1e-3);
    if (start < 0) start = beats.length;
    let end = beats.findIndex((t) => t >= section.endSec - 1e-3);
    if (end < 0) end = beats.length;
    section.beatStartIndex = start;
    section.beatEndIndex = Math.max(start, end);
  }
}

export function sectionIndexAtTime(sections: TempoSection[] | undefined, timeSec: number): number {
  if (!sections || sections.length === 0) return 0;
  let idx = 0;
  for (let i = 0; i < sections.length; i++) {
    if (timeSec + 1e-6 >= sections[i].startSec) idx = i;
    else break;
  }
  return idx;
}

export function downbeatForBeatIndex(
  beatIndex: number,
  fallbackDownbeat: number,
  sections: TempoSection[] | undefined,
  sectionDownbeats: number[] | undefined
): number {
  if (!sections || sections.length <= 1 || !sectionDownbeats || sectionDownbeats.length === 0) {
    return fallbackDownbeat;
  }
  let section = 0;
  for (let i = 0; i < sections.length; i++) {
    if (beatIndex >= sections[i].beatStartIndex) section = i;
    else break;
  }
  return sectionDownbeats[section] ?? fallbackDownbeat;
}

/**
 * Detects the beat grid and, when the pulse changes palo for a sustained stretch,
 * splits the song into tempo regimes and tracks each one independently.
 * A stable song keeps the original single-grid result unchanged.
 */
export function detectBeatMapWithSections(
  buffer: AudioBufferLike,
  options: BeatTrackerOptions = {}
): BeatMap {
  const baseline = detectBeatMap(buffer, options);
  const duration = baseline.duration;
  const single = (): BeatMap => ({
    ...baseline,
    sections: [
      {
        index: 0,
        startSec: 0,
        endSec: duration,
        medianBpm: baseline.medianBpm,
        beatStartIndex: 0,
        beatEndIndex: baseline.beats.length,
        downbeatIndex: 1,
      },
    ],
  });

  if (baseline.beats.length < 8 || duration < 36) return single();

  const refFrom = Math.min(8, duration * 0.05);
  const refTo = Math.min(duration * 0.45, Math.max(refFrom + 16, 70));
  const referenceBpm =
    medianBpmBetween(baseline.beats, refFrom, refTo) || baseline.medianBpm || 94;

  const windows = classifyWindows(buffer, referenceBpm);
  const runs = bridgeAndFindRuns(windows);
  if (runs.length === 0) return single();

  const boundaries: number[] = [0];
  for (const run of runs) {
    // Ignore sparse flags that were bridged onto the front of a real change.
    // The rough start is the first window whose following ~16 s is mostly the new pulse.
    let dense = run.from;
    for (let i = run.from; i < run.to; i++) {
      const next = windows.slice(i, Math.min(run.to, i + 8));
      const ratio = next.filter((w) => w.changed).length / Math.max(1, next.length);
      if (next.length >= 4 && ratio >= 0.6) {
        dense = i;
        break;
      }
    }
    const rough = windows[dense].start;
    if (rough < 12) continue;
    const newOptions: BeatTrackerOptions =
      referenceBpm < 120
        ? {
            minBpm: Math.max(120, referenceBpm * 1.35),
            maxBpm: Math.min(190, referenceBpm * 1.9),
            priorCenterBpm: referenceBpm * 1.68,
          }
        : {
            minBpm: Math.max(50, referenceBpm * 0.48),
            maxBpm: referenceBpm * 0.82,
            priorCenterBpm: referenceBpm * 0.62,
          };
    const boundary = refineBoundary(
      buffer,
      rough,
      boundaries[boundaries.length - 1] + 10,
      baseline.beats,
      newOptions
    );
    if (boundary - boundaries[boundaries.length - 1] < 12) continue;
    if (duration - boundary < 10) continue;
    boundaries.push(boundary);
  }
  if (boundaries.length === 1) return single();
  boundaries.push(duration);

  const beats: number[] = [];
  const sections: TempoSection[] = [];

  for (let s = 0; s < boundaries.length - 1; s++) {
    const startSec = boundaries[s];
    const endSec = boundaries[s + 1];
    let sectionBeats: number[];
    if (s === 0) {
      sectionBeats = baseline.beats.filter((t) => t < boundaries[1] - 0.04);
    } else {
      const contextStart = Math.max(0, startSec - 1.2);
      const slice = sliceBuffer(buffer, contextStart, Math.min(duration, endSec + 0.4));
      const probe = detectBeatMap(slice);
      const faster = referenceBpm < 120;
      const tracked = faster
        ? detectBeatMap(slice, {
            minBpm: Math.max(120, referenceBpm * 1.35),
            maxBpm: Math.min(190, referenceBpm * 1.9),
            priorCenterBpm: referenceBpm * 1.68,
          })
        : probe;
      sectionBeats = tracked.beats
        .map((t) => t + contextStart)
        .filter((t) => t >= startSec - 0.03 && t < endSec - 0.02);
    }

    const beatStartIndex = beats.length;
    for (const t of sectionBeats) {
      if (beats.length === 0 || t > beats[beats.length - 1] + 0.16) beats.push(t);
    }
    const beatEndIndex = beats.length;
    const local = beats.slice(beatStartIndex, beatEndIndex);
    sections.push({
      index: s,
      startSec,
      endSec,
      medianBpm: sectionMedianBpm(local),
      beatStartIndex,
      beatEndIndex,
      downbeatIndex: s === 0 ? 1 : beatStartIndex,
    });
  }

  if (sections.length <= 1 || beats.length < 8) return single();

  const allBpms: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    const dt = beats[i] - beats[i - 1];
    if (dt > 0.18 && dt < 2) allBpms.push(60 / dt);
  }
  allBpms.sort((a, b) => a - b);
  assignSectionIndices(beats, sections);

  return {
    beats,
    medianBpm: baseline.medianBpm,
    minBpm: allBpms.length ? round1(allBpms[Math.floor(allBpms.length * 0.1)]) : baseline.minBpm,
    maxBpm: allBpms.length ? round1(allBpms[Math.floor(allBpms.length * 0.9)]) : baseline.maxBpm,
    duration,
    sections,
  };
}
