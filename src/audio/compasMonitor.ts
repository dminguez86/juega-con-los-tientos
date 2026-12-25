/**
 * Standalone, optional compás monitor.
 * It never touches playback, the guitar envelope or the metronome.
 * The microphone is requested only when the user turns it on.
 */

export const COMPAS_CUTOFF_SEC = 387;
export const DEFAULT_MIC_LATENCY_MS = 45;

export type CompasStrictness = "normal" | "estricto";
export type CompasStatus = "listening" | "on" | "off";

export interface OnsetEvaluation {
  inTime: boolean;
  /** Signed distance to the nearest beat or half-beat, in song seconds. */
  deltaSongSec: number;
  distanceMs: number;
  toleranceMs: number;
  targetSec: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

export function evaluateOnsetAgainstBeats(
  songTimeSec: number,
  beats: number[],
  playbackRate: number,
  options?: {
    micLatencySec?: number;
    strictness?: CompasStrictness;
    cutoffSec?: number;
  }
): OnsetEvaluation | null {
  if (beats.length < 2) return null;
  const rate = playbackRate > 0 ? playbackRate : 1;
  const latency = options?.micLatencySec ?? 0;
  const t = songTimeSec - latency * rate;
  const cutoff = options?.cutoffSec ?? COMPAS_CUTOFF_SEC;
  if (t >= cutoff) return null;
  if (t < beats[0] - 0.5) return null;

  let prevIdx = lowerBound(beats, t) - 1;
  if (prevIdx < 0) prevIdx = 0;
  if (prevIdx > beats.length - 2) prevIdx = beats.length - 2;
  const bPrev = beats[prevIdx];
  const bNext = beats[prevIdx + 1];
  const dt = bNext - bPrev;
  if (!(dt > 0)) return null;

  const targets = [bPrev, bPrev + dt / 2, bNext];
  let targetSec = targets[0];
  let delta = t - targets[0];
  for (const target of targets) {
    const d = t - target;
    if (Math.abs(d) < Math.abs(delta)) {
      delta = d;
      targetSec = target;
    }
  }

  const distanceMs = (Math.abs(delta) / rate) * 1000;
  const dtRealMs = (dt / rate) * 1000;
  const strict = options?.strictness === "estricto";
  const toleranceMs = strict
    ? clamp(dtRealMs * 0.16, 45, 85)
    : clamp(dtRealMs * 0.22, 65, 115);

  return {
    inTime: distanceMs <= toleranceMs,
    deltaSongSec: delta,
    distanceMs,
    toleranceMs,
    targetSec,
  };
}

interface Hit {
  atMs: number;
  inTime: boolean;
}

export class CompasRollingEvaluator {
  private hits: Hit[] = [];

  reset() {
    this.hits = [];
  }

  addHit(atMs: number, inTime: boolean) {
    this.hits.push({ atMs, inTime });
    this.prune(atMs);
  }

  status(nowMs: number): CompasStatus {
    this.prune(nowMs);
    if (this.hits.length < 2) return "listening";
    const last = this.hits[this.hits.length - 1];
    if (nowMs - last.atMs > 3500) return "listening";
    const recent = this.hits.slice(-5);
    const good = recent.filter((h) => h.inTime).length;
    if (recent.length >= 5) return good >= 3 ? "on" : "off";
    return good / recent.length >= 0.6 ? "on" : "off";
  }

  private prune(nowMs: number) {
    this.hits = this.hits.filter((h) => nowMs - h.atMs <= 5000).slice(-5);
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
  private noiseFloor = 0.004;
  private fluxFloor = 0.5;
  private lastOnsetMs = -Infinity;
  private onOnset: (() => void) | null = null;

  isRunning(): boolean {
    return this.running;
  }

  async start(onOnset: () => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Este navegador no permite usar el micrófono.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      throw new Error("No se ha podido usar el micrófono. Revisa el permiso del navegador.");
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    if (ctx.state === "suspended") await ctx.resume();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0;
    const source = ctx.createMediaStreamSource(stream);
    source.connect(analyser);
    // Not connected to destination: the microphone is never played back.

    this.ctx = ctx;
    this.stream = stream;
    this.source = source;
    this.analyser = analyser;
    this.onOnset = onOnset;
    this.running = true;
    this.prevRms = 0;
    this.prevSpectrum = null;
    this.lastOnsetMs = -Infinity;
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
    const lo = Math.max(1, Math.floor(200 / binHz));
    const hi = Math.min(freq.length - 1, Math.ceil(4000 / binHz));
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
    const rising = rms > this.prevRms * 1.35;
    const loud = rms > Math.max(0.012, this.noiseFloor * 2.6);
    const spectral = flux > Math.max(0.8, this.fluxFloor * 2.2);
    if (rising && loud && spectral && now - this.lastOnsetMs >= 120) {
      this.lastOnsetMs = now;
      this.onOnset?.();
    } else {
      this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05;
      this.fluxFloor = this.fluxFloor * 0.95 + flux * 0.05;
    }
    this.prevRms = rms;
  }
}
