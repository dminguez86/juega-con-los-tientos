/**
 * Standalone, optional compás monitor.
 * It never touches playback, the guitar envelope or the metronome.
 * The microphone is requested only when the user turns it on.
 *
 * Timing is judged by phase coherence on the song beat grid, so a constant
 * phone or Bluetooth delay rotates every hit by the same amount and does not
 * turn a steady player red.
 */

export const COMPAS_CUTOFF_SEC = 387;
export const DEFAULT_MIC_LATENCY_MS = 45;

export type CompasStrictness = "normal" | "estricto";
export type CompasStatus = "listening" | "on" | "off";

export interface OnsetPhase {
  /** Fractional position inside the surrounding beat, 0..1. */
  u: number;
  /** Folded angle: beats and half-beat contratiempos both land on 0. */
  angle: number;
  songTimeSec: number;
}

function lowerBound(beats: number[], t: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function phaseOfOnset(
  songTimeSec: number,
  beats: number[],
  options?: { cutoffSec?: number }
): OnsetPhase | null {
  if (beats.length < 2) return null;
  const cutoff = options?.cutoffSec ?? COMPAS_CUTOFF_SEC;
  if (songTimeSec >= cutoff) return null;
  if (songTimeSec < beats[0] - 0.5) return null;

  let prevIdx = lowerBound(beats, songTimeSec) - 1;
  if (prevIdx < 0) prevIdx = 0;
  if (prevIdx > beats.length - 2) prevIdx = beats.length - 2;
  const bPrev = beats[prevIdx];
  const bNext = beats[prevIdx + 1];
  const dt = bNext - bPrev;
  if (!(dt > 0)) return null;
  const u = (songTimeSec - bPrev) / dt;
  return { u, angle: 4 * Math.PI * u, songTimeSec };
}

/** Kept for callers that still ask whether one hit is near the grid. */
export function evaluateOnsetAgainstBeats(
  songTimeSec: number,
  beats: number[],
  _playbackRate: number,
  options?: { cutoffSec?: number }
): OnsetPhase | null {
  return phaseOfOnset(songTimeSec, beats, options);
}

interface Hit {
  atMs: number;
  angle: number;
}

const THRESHOLDS: Record<CompasStrictness, { on: number; off: number }> = {
  normal: { on: 0.58, off: 0.5 },
  estricto: { on: 0.72, off: 0.64 },
};

export class CompasRollingEvaluator {
  private hits: Hit[] = [];
  private lastJudged: CompasStatus = "listening";

  reset() {
    this.hits = [];
    this.lastJudged = "listening";
  }

  addHit(atMs: number, angle: number) {
    this.hits.push({ atMs, angle });
    this.prune(atMs);
  }

  coherence(nowMs: number): number | null {
    this.prune(nowMs);
    if (this.hits.length < 3) return null;
    let c = 0;
    let s = 0;
    for (const hit of this.hits) {
      c += Math.cos(hit.angle);
      s += Math.sin(hit.angle);
    }
    return Math.hypot(c / this.hits.length, s / this.hits.length);
  }

  status(nowMs: number, strictness: CompasStrictness = "normal"): CompasStatus {
    this.prune(nowMs);
    if (this.hits.length < 3) {
      this.lastJudged = "listening";
      return "listening";
    }
    const last = this.hits[this.hits.length - 1];
    if (nowMs - last.atMs > 3500) {
      this.lastJudged = "listening";
      return "listening";
    }
    const r = this.coherence(nowMs) ?? 0;
    const limits = THRESHOLDS[strictness];
    if (r >= limits.on) this.lastJudged = "on";
    else if (r < limits.off) this.lastJudged = "off";
    else if (this.lastJudged === "listening") {
      this.lastJudged = r >= (limits.on + limits.off) / 2 ? "on" : "off";
    }
    return this.lastJudged;
  }

  private prune(nowMs: number) {
    this.hits = this.hits.filter((h) => nowMs - h.atMs <= 6000).slice(-6);
  }
}

export class MicCompasMonitor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private raf = 0;
  private running = false;
  private prevRms = 0;
  private prevSpectrum: Float32Array | null = null;
  private noiseFloor = 0.002;
  private fluxFloor = 0.15;
  private lastOnsetMs = -Infinity;
  private lastLevelMs = 0;
  private level = 0;
  private onOnset: (() => void) | null = null;
  private onLevel: ((level: number) => void) | null = null;

  isRunning(): boolean {
    return this.running;
  }

  async start(onOnset: () => void, onLevel?: (level: number) => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Este navegador no permite usar el micrófono.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      throw new Error("No se ha podido usar el micrófono. Revisa el permiso del navegador.");
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    if (ctx.state === "suspended") await ctx.resume();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0;
    const source = ctx.createMediaStreamSource(stream);
    source.connect(analyser);

    this.ctx = ctx;
    this.stream = stream;
    this.source = source;
    this.analyser = analyser;
    this.onOnset = onOnset;
    this.onLevel = onLevel ?? null;
    this.running = true;
    this.prevRms = 0;
    this.prevSpectrum = null;
    this.lastOnsetMs = -Infinity;
    this.level = 0;
    const loop = () => {
      if (!this.running) return;
      this.poll();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    try {
      this.source?.disconnect();
      this.analyser?.disconnect();
    } catch {
      // already disconnected
    }
    if (this.ctx) void this.ctx.close();
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.ctx = null;
    this.onOnset = null;
    this.onLevel = null;
  }

  private poll() {
    const analyser = this.analyser;
    const ctx = this.ctx;
    if (!analyser || !ctx) return;
    const time = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(time);
    let sum = 0;
    for (let i = 0; i < time.length; i++) sum += time[i] * time[i];
    const rms = Math.sqrt(sum / time.length);

    const freq = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(freq);
    const binHz = ctx.sampleRate / analyser.fftSize;
    const lo = Math.max(1, Math.floor(120 / binHz));
    const hi = Math.min(freq.length - 1, Math.ceil(4500 / binHz));
    const mag = new Float32Array(hi - lo + 1);
    let flux = 0;
    for (let b = lo; b <= hi; b++) {
      const m = Math.pow(10, freq[b] / 20);
      mag[b - lo] = m;
      if (this.prevSpectrum) {
        const diff = m - this.prevSpectrum[b - lo];
        if (diff > 0) flux += diff;
      }
    }
    this.prevSpectrum = mag;

    const now = performance.now();
    const rising = rms > this.prevRms * 1.18;
    const loud = rms > Math.max(0.004, this.noiseFloor * 1.7);
    const spectral = flux > Math.max(0.12, this.fluxFloor * 1.45);
    if (rising && loud && spectral && now - this.lastOnsetMs >= 110) {
      this.lastOnsetMs = now;
      this.onOnset?.();
    } else {
      this.noiseFloor = this.noiseFloor * 0.97 + rms * 0.03;
      this.fluxFloor = this.fluxFloor * 0.97 + flux * 0.03;
    }
    this.prevRms = rms;

    const normalized = Math.max(0, Math.min(1, rms / 0.08));
    this.level = normalized > this.level ? normalized : this.level * 0.82 + normalized * 0.18;
    if (this.onLevel && now - this.lastLevelMs >= 40) {
      this.lastLevelMs = now;
      this.onLevel(this.level);
    }
  }
}
