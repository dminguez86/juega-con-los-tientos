import { downbeatForBeatIndex, findBeatIndexAtTime } from "./beatTracker";

export type AccentMode = "one" | "one-three" | "none";
export type ClaquetaTimbre = "claqueta" | "palmas";
export type MetronomeMode = "auto" | "fixed";

export interface BeatState {
  /** Beat inside the 4-beat tientos compás: 1, 2, 3 or 4 */
  beat: 1 | 2 | 3 | 4;
  /** Absolute beat index relative to the marked beat 1 (negative before it) */
  beatIndex: number;
  /** Progress through the current beat, 0..1 */
  progress: number;
  idle?: boolean;
}

export const DEFAULT_TIENTOS_BPM = 78;
export const MIN_BPM = 40;
export const MAX_BPM = 160;

/** Clamps BPM with 0.1 BPM precision (critical to prevent drift over 6-minute tracks). */
export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return DEFAULT_TIENTOS_BPM;
  const rounded = Math.round(bpm * 10) / 10;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, rounded));
}

export function formatBpm(bpm: number): string {
  const r = Math.round(bpm * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/**
 * Pure beat math in track time (seconds of the recording) for fixed-BPM mode.
 */
export function getBeatState(
  trackTimeSec: number,
  bpm: number,
  phaseOffsetSec: number
): BeatState {
  const safeBpm = bpm > 0 ? bpm : DEFAULT_TIENTOS_BPM;
  const beatDur = 60 / safeBpm;
  const rel = (trackTimeSec - phaseOffsetSec) / beatDur;
  const beatIndex = Math.floor(rel + 1e-9);
  const mod = ((beatIndex % 4) + 4) % 4;
  const progress = Math.min(0.999999, Math.max(0, rel - beatIndex));
  return {
    beat: (mod + 1) as 1 | 2 | 3 | 4,
    beatIndex,
    progress,
  };
}

export function isAccentBeat(beat: 1 | 2 | 3 | 4, mode: AccentMode): boolean {
  if (mode === "none") return false;
  if (mode === "one-three") return beat === 1 || beat === 3;
  return beat === 1;
}

/** BPM from wall-clock tap timestamps (ms) while paused. */
export function bpmFromTaps(tapsMs: number[]): number | null {
  if (tapsMs.length < 2) return null;
  const recent: number[] = [tapsMs[tapsMs.length - 1]];
  for (let i = tapsMs.length - 2; i >= 0; i--) {
    if (recent[0] - tapsMs[i] > 2500) break;
    recent.unshift(tapsMs[i]);
    if (recent.length >= 8) break;
  }
  if (recent.length < 2) return null;
  const intervals: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    intervals.push(recent[i] - recent[i - 1]);
  }
  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (avg <= 0) return null;
  return clampBpm(60000 / avg);
}

/**
 * Ordinary least-squares linear regression over track timestamps tapped on 1-2-3-4.
 * Averages out human tap jitter to lock BOTH exact 0.1 BPM AND beat-1 phaseOffsetSec!
 */
export function fitTapSync(
  tapTrackTimesSec: number[]
): { bpm: number; phaseOffsetSec: number } | null {
  const n = tapTrackTimesSec.length;
  if (n < 2) return null;
  // Reject non-monotonic or excessively long gaps (> 2.5s)
  for (let i = 1; i < n; i++) {
    const dt = tapTrackTimesSec[i] - tapTrackTimesSec[i - 1];
    if (dt <= 0.15 || dt > 2.5) return null;
  }

  // Fit t(k) = intercept + slope * k for k = 0, 1, ..., n-1
  const meanK = (n - 1) / 2;
  let meanT = 0;
  for (let k = 0; k < n; k++) meanT += tapTrackTimesSec[k];
  meanT /= n;

  let num = 0;
  let den = 0;
  for (let k = 0; k < n; k++) {
    const dk = k - meanK;
    num += dk * (tapTrackTimesSec[k] - meanT);
    den += dk * dk;
  }
  if (den <= 0 || num <= 0) return null;

  const slope = num / den; // seconds per beat
  const intercept = meanT - slope * meanK; // fitted timestamp of tap 0 (beat 1!)
  const bpm = clampBpm(60 / slope);
  return { bpm, phaseOffsetSec: intercept };
}

export interface MetronomeClock {
  ctx: AudioContext | null;
  playing: boolean;
  rate: number;
  startCtxTime: number;
  startOffsetSec: number;
  trackTime: number;
}

export interface MetronomeSettings {
  mode: MetronomeMode;
  bpm: number;
  phaseOffsetSec: number;
  beatTimes: number[];
  downbeatIndex: number;
  fineOffsetSec: number;
  sections?: import("./beatTracker").TempoSection[];
  sectionDownbeats?: number[];
  soundEnabled: boolean;
  previewEnabled: boolean;
  volume: number;
  accent: AccentMode;
  timbre: ClaquetaTimbre;
  stopAtSec?: number;
  /** 4 = tientos compás (default). 1 = single steady pulse, no downbeat accent. */
  beatsPerBar?: 1 | 4;
}

export class TientosClaqueta {
  private timer: number | null = null;
  private settings: MetronomeSettings = {
    mode: "auto",
    bpm: DEFAULT_TIENTOS_BPM,
    phaseOffsetSec: 0,
    beatTimes: [],
    downbeatIndex: 0,
    fineOffsetSec: 0,
    sections: undefined,
    sectionDownbeats: undefined,
    soundEnabled: true,
    previewEnabled: false,
    volume: 0.7,
    accent: "one",
    timbre: "claqueta",
    beatsPerBar: 4,
  };
  private getClock: () => MetronomeClock;
  private scheduled: Array<{ node: AudioScheduledSourceNode; when: number }> = [];
  private nextBeatIndex: number | null = null;
  private lastStartCtx = Number.NaN;
  private lastMode: "song" | "preview" | "idle" = "idle";
  private previewStartCtx = 0;
  private noise: AudioBuffer | null = null;
  private settingsEpoch = 0;
  private lastEpoch = -1;

  constructor(getClock: () => MetronomeClock) {
    this.getClock = getClock;
  }

  setSettings(next: Partial<MetronomeSettings>) {
    const prev = this.settings;
    this.settings = { ...this.settings, ...next };
    const timingChanged =
      prev.mode !== this.settings.mode ||
      prev.bpm !== this.settings.bpm ||
      prev.phaseOffsetSec !== this.settings.phaseOffsetSec ||
      prev.beatTimes !== this.settings.beatTimes ||
      prev.downbeatIndex !== this.settings.downbeatIndex ||
      prev.sectionDownbeats !== this.settings.sectionDownbeats ||
      prev.sections !== this.settings.sections ||
      prev.fineOffsetSec !== this.settings.fineOffsetSec ||
      prev.soundEnabled !== this.settings.soundEnabled ||
      prev.previewEnabled !== this.settings.previewEnabled ||
      prev.accent !== this.settings.accent ||
      prev.timbre !== this.settings.timbre ||
      prev.beatsPerBar !== this.settings.beatsPerBar;
    if (timingChanged) {
      this.settingsEpoch++;
      this.cancelFuture();
      this.nextBeatIndex = null;
    }
  }

  start() {
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => this.tick(), 25);
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.cancelAll();
  }

  getPreviewBeat(): BeatState | null {
    const clock = this.getClock();
    if (!clock.ctx || clock.playing || !this.settings.previewEnabled) return null;
    const elapsed = Math.max(0, clock.ctx.currentTime - this.previewStartCtx);
    return getBeatState(elapsed, this.settings.bpm, 0);
  }

  private tick() {
    const clock = this.getClock();
    const ctx = clock.ctx;
    if (!ctx) return;

    const songMode = clock.playing && this.settings.soundEnabled;
    const previewMode = !clock.playing && this.settings.previewEnabled;
    const mode: "song" | "preview" | "idle" = songMode ? "song" : previewMode ? "preview" : "idle";

    if (mode === "idle") {
      if (this.lastMode !== "idle") this.cancelAll();
      this.lastMode = "idle";
      this.nextBeatIndex = null;
      return;
    }

    if (mode !== this.lastMode || this.settingsEpoch !== this.lastEpoch) {
      this.cancelFuture();
      this.nextBeatIndex = null;
      this.lastMode = mode;
      this.lastEpoch = this.settingsEpoch;
      if (mode === "preview") {
        this.previewStartCtx = ctx.currentTime + 0.06;
      }
    }

    if (mode === "song" && clock.startCtxTime !== this.lastStartCtx) {
      this.cancelFuture();
      this.nextBeatIndex = null;
      this.lastStartCtx = clock.startCtxTime;
    }

    const horizon = ctx.currentTime + 0.12;

    if (mode === "song") {
      const rate = clock.rate > 0 ? clock.rate : 1;
      const nowTrack =
        clock.startOffsetSec + Math.max(0, ctx.currentTime - clock.startCtxTime) * rate;

      if (this.settings.mode === "auto" && this.settings.beatTimes.length >= 2) {
        const beats = this.settings.beatTimes;
        const fine = this.settings.fineOffsetSec;
        if (this.nextBeatIndex === null) {
          const curIdx = findBeatIndexAtTime(beats, nowTrack - fine - 0.005);
          this.nextBeatIndex = Math.max(0, curIdx + 1);
          if (curIdx >= 0 && Math.abs(beats[curIdx] + fine - nowTrack) <= 0.015) {
            this.nextBeatIndex = curIdx;
          }
        }
        let guard = 0;
        while (guard++ < 32 && this.nextBeatIndex < beats.length) {
          const beatTrack = beats[this.nextBeatIndex] + fine;
          const when = clock.startCtxTime + (beatTrack - clock.startOffsetSec) / rate;
          if (when > horizon) break;
          const stopAt = this.settings.stopAtSec;
          if (
            when >= ctx.currentTime - 0.015 &&
            beatTrack >= -1e-4 &&
            (stopAt === undefined || beatTrack < stopAt)
          ) {
            const logicalIdx =
              this.nextBeatIndex -
              downbeatForBeatIndex(
                this.nextBeatIndex,
                this.settings.downbeatIndex,
                this.settings.sections,
                this.settings.sectionDownbeats
              );
            this.playBeat(ctx, Math.max(when, ctx.currentTime), logicalIdx);
          }
          this.nextBeatIndex++;
        }
        return;
      }

      const beatDur = 60 / Math.max(1, this.settings.bpm);
      if (this.nextBeatIndex === null) {
        const rel = (nowTrack - this.settings.phaseOffsetSec) / beatDur;
        this.nextBeatIndex = Math.ceil(rel - 1e-6);
      }
      let guard = 0;
      while (guard++ < 32) {
        const beatTrack = this.settings.phaseOffsetSec + this.nextBeatIndex * beatDur;
        const when = clock.startCtxTime + (beatTrack - clock.startOffsetSec) / rate;
        if (when > horizon) break;
        const stopAt = this.settings.stopAtSec;
        if (
          when >= ctx.currentTime - 0.015 &&
          beatTrack >= -1e-4 &&
          (stopAt === undefined || beatTrack < stopAt)
        ) {
          this.playBeat(ctx, Math.max(when, ctx.currentTime), this.nextBeatIndex);
        }
        this.nextBeatIndex++;
      }
      return;
    }

    if (!this.settings.soundEnabled) return;
    const beatDur = 60 / Math.max(1, this.settings.bpm);
    if (this.nextBeatIndex === null) this.nextBeatIndex = 0;
    let guard = 0;
    while (guard++ < 32) {
      const when = this.previewStartCtx + this.nextBeatIndex * beatDur;
      if (when > horizon) break;
      if (when >= ctx.currentTime - 0.015) {
        this.playBeat(ctx, Math.max(when, ctx.currentTime), this.nextBeatIndex);
      }
      this.nextBeatIndex++;
    }
  }

  private playBeat(ctx: AudioContext, when: number, beatIndex: number) {
    const singlePulse = this.settings.beatsPerBar === 1;
    const mod = ((beatIndex % 4) + 4) % 4;
    const beat = (mod + 1) as 1 | 2 | 3 | 4;
    const accent = singlePulse ? false : isAccentBeat(beat, this.settings.accent);
    const vol = Math.max(0, Math.min(1.2, this.settings.volume));
    if (vol <= 0.001) return;

    if (this.settings.timbre === "palmas") {
      this.playPalmas(ctx, when, accent, vol);
    } else {
      this.playClaqueta(ctx, when, accent, vol);
    }
  }

  private playClaqueta(ctx: AudioContext, when: number, accent: boolean, vol: number) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = accent ? "square" : "triangle";
    osc.frequency.setValueAtTime(accent ? 1680 : 820, when);
    const peak = vol * (accent ? 0.85 : 0.48);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + (accent ? 0.075 : 0.05));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.09);
    this.scheduled.push({ node: osc, when });
  }

  private playPalmas(ctx: AudioContext, when: number, accent: boolean, vol: number) {
    if (!this.noise) {
      const len = Math.floor(ctx.sampleRate * 0.12);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = accent ? 2100 : 1250;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    const peak = vol * (accent ? 0.95 : 0.55);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + (accent ? 0.09 : 0.06));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(when);
    src.stop(when + 0.12);
    this.scheduled.push({ node: src, when });
  }

  private cancelFuture() {
    const ctx = this.getClock().ctx;
    const now = ctx ? ctx.currentTime : 0;
    const keep: typeof this.scheduled = [];
    for (const item of this.scheduled) {
      if (item.when > now + 0.005) {
        try {
          item.node.stop();
        } catch {
          // already stopped
        }
      } else {
        keep.push(item);
      }
    }
    this.scheduled = keep;
  }

  private cancelAll() {
    for (const item of this.scheduled) {
      try {
        item.node.stop();
      } catch {
        // already stopped
      }
    }
    this.scheduled = [];
  }
}
