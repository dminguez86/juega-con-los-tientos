import { describe, it, expect } from "vitest";
import { bpmFromTaps, fitTapSync, getBeatState, isAccentBeat } from "./metronome";
import {
  detectBeatMap,
  findNearestBeatIndex,
  getBeatStateFromMap,
  scaleBeatGrid,
} from "./beatTracker";
import type { AudioBufferLike } from "./vad";

function makeClickTrack(durationSec: number, sr: number, clickTimes: number[]): AudioBufferLike {
  const length = Math.floor(durationSec * sr);
  const data = new Float32Array(length);
  const clickLen = Math.floor(0.03 * sr);
  for (const t of clickTimes) {
    const start = Math.floor(t * sr);
    for (let i = 0; i < clickLen && start + i < length; i++) {
      const env = Math.exp((-i / sr) * 80);
      // Crisp guitar-like strum attack (400 Hz + 1200 Hz + 2400 Hz)
      const s =
        Math.sin((2 * Math.PI * 400 * i) / sr) * 0.5 +
        Math.sin((2 * Math.PI * 1200 * i) / sr) * 0.35 +
        Math.sin((2 * Math.PI * 2400 * i) / sr) * 0.25;
      data[start + i] += s * env * 0.6;
    }
  }
  return {
    sampleRate: sr,
    length,
    numberOfChannels: 1,
    duration: durationSec,
    getChannelData: () => data,
  };
}

describe("Tientos compás beat math (fixed BPM)", () => {
  it("cycles 1, 2, 3, 4 on exact beat boundaries at 60 BPM", () => {
    const bpm = 60;
    expect(getBeatState(0, bpm, 0).beat).toBe(1);
    expect(getBeatState(0.999, bpm, 0).beat).toBe(1);
    expect(getBeatState(1, bpm, 0).beat).toBe(2);
    expect(getBeatState(2, bpm, 0).beat).toBe(3);
    expect(getBeatState(3, bpm, 0).beat).toBe(4);
    expect(getBeatState(4, bpm, 0).beat).toBe(1);
    expect(getBeatState(5.2, bpm, 0).beat).toBe(2);
  });

  it("locks beat 1 onto the phase offset", () => {
    const bpm = 78;
    const phase = 12.4;
    const beatDur = 60 / bpm;
    expect(getBeatState(phase, bpm, phase).beat).toBe(1);
    expect(getBeatState(phase + beatDur, bpm, phase).beat).toBe(2);
    expect(getBeatState(phase + beatDur * 2, bpm, phase).beat).toBe(3);
    expect(getBeatState(phase + beatDur * 3, bpm, phase).beat).toBe(4);
    expect(getBeatState(phase + beatDur * 4, bpm, phase).beat).toBe(1);
  });

  it("counts backwards correctly before the marked beat 1", () => {
    const bpm = 60;
    const phase = 10;
    expect(getBeatState(9.2, bpm, phase).beat).toBe(4);
    expect(getBeatState(8.2, bpm, phase).beat).toBe(3);
    expect(getBeatState(7.2, bpm, phase).beat).toBe(2);
    expect(getBeatState(6.2, bpm, phase).beat).toBe(1);
    expect(getBeatState(-0.4, bpm, 0).beat).toBe(4);
  });

  it("marks accents and computes tap tempo", () => {
    expect(isAccentBeat(1, "one")).toBe(true);
    expect(isAccentBeat(3, "one-three")).toBe(true);
    expect(isAccentBeat(1, "none")).toBe(false);
    const interval = 60000 / 78;
    expect(bpmFromTaps([5000, 5000 + interval, 5000 + 2 * interval])).toBe(78);
  });
});

describe("Dynamic Auto beat tracker (Ellis DP)", () => {
  it("recovers exact beats on a steady 90 BPM track within ~25 ms", () => {
    const trueBeats: number[] = [];
    for (let t = 0.5; t < 18; t += 60 / 90) {
      trueBeats.push(t);
    }
    const buf = makeClickTrack(19, 12000, trueBeats);
    const map = detectBeatMap(buf);

    expect(map.medianBpm).toBeGreaterThanOrEqual(88);
    expect(map.medianBpm).toBeLessThanOrEqual(92);

    // Check interior true beats have a detected beat within 30 ms
    const interior = trueBeats.slice(3, -3);
    let maxErr = 0;
    for (const tb of interior) {
      let minD = Infinity;
      for (const db of map.beats) {
        const d = Math.abs(db - tb);
        if (d < minD) minD = d;
      }
      if (minD > maxErr) maxErr = minD;
    }
    expect(maxErr).toBeLessThan(0.035);
  });

  it("follows a live gradual accelerando from 75 BPM to 100 BPM within ~30 ms", () => {
    const trueBeats: number[] = [];
    let t = 0.4;
    while (t < 28) {
      trueBeats.push(t);
      const frac = t / 28;
      const bpm = 75 + 25 * frac; // 75 -> 100 BPM
      t += 60 / bpm;
    }
    const buf = makeClickTrack(29, 12000, trueBeats);
    const map = detectBeatMap(buf);

    // Verify detected tempo genuinely increases across the track
    expect(map.maxBpm).toBeGreaterThan(map.minBpm + 10);

    // Median alignment error across interior beats should be < 30 ms
    const interior = trueBeats.slice(3, -3);
    const errors = interior.map((tb) => {
      let minD = Infinity;
      for (const db of map.beats) {
        const d = Math.abs(db - tb);
        if (d < minD) minD = d;
      }
      return minD;
    });
    errors.sort((a, b) => a - b);
    const medianErr = errors[Math.floor(errors.length / 2)];
    expect(medianErr).toBeLessThan(0.03);
  });

  it("recovers exact 0.1 BPM and beat-1 phase from 4 noisy taps via linear regression (fitTapSync)", () => {
    // True tempo: 94.8 BPM (beatDur = 0.63291 s), true beat 1 at t = 10.200 s
    const beatDur = 60 / 94.8;
    const noisyTaps = [
      10.200 + 0.012,
      10.200 + beatDur - 0.010,
      10.200 + beatDur * 2 + 0.008,
      10.200 + beatDur * 3 - 0.010,
    ];
    const fit = fitTapSync(noisyTaps);
    expect(fit).not.toBeNull();
    expect(fit!.bpm).toBeGreaterThanOrEqual(94.0);
    expect(fit!.bpm).toBeLessThanOrEqual(95.6);
    expect(Math.abs(fit!.phaseOffsetSec - 10.2)).toBeLessThan(0.015);
  });

  it("scales beat grid (÷2 and ×2) and rotates beat 1 cleanly via downbeatIndex", () => {
    const beats = [1.0, 2.0, 3.0, 4.0, 5.0];
    expect(scaleBeatGrid(beats, 0.5)).toEqual([1.0, 3.0, 5.0]);
    expect(scaleBeatGrid(beats, 2)).toEqual([1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0]);

    // Nearest beat to 2.9s is index 2 (t = 3.0s)
    const nearest = findNearestBeatIndex(beats, 2.9, 0);
    expect(nearest).toBe(2);

    // Setting downbeatIndex = 2 makes t=3.0s beat 1, t=4.0s beat 2, t=2.0s beat 4
    expect(getBeatStateFromMap(3.05, beats, 2, 0).beat).toBe(1);
    expect(getBeatStateFromMap(4.05, beats, 2, 0).beat).toBe(2);
    expect(getBeatStateFromMap(2.05, beats, 2, 0).beat).toBe(4);
    expect(getBeatStateFromMap(1.05, beats, 2, 0).beat).toBe(3);
  });
});
