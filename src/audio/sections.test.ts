
import { describe, it, expect } from "vitest";
import {
  detectBeatMap,
  detectBeatMapWithSections,
  downbeatForBeatIndex,
  getBeatStateFromMap,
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

function clicks(parts: Array<{ start: number; end: number; bpm: number }>): number[] {
  const times: number[] = [];
  for (const part of parts) {
    const dt = 60 / part.bpm;
    for (let t = part.start; t < part.end - 1e-6; t += dt) times.push(t);
  }
  return times;
}

describe("Automatic palo / tempo-change detection", () => {
  it("splits a synthetic 94 BPM to 158 BPM track and keeps both tempi", () => {
    const buf = makeClickTrack(
      80,
      22050,
      clicks([
        { start: 0.2, end: 40, bpm: 94 },
        { start: 40, end: 80, bpm: 158 },
      ])
    );
    const map = detectBeatMapWithSections(buf);
    expect(map.sections?.length).toBe(2);
    const [first, second] = map.sections!;
    expect(Math.abs(first.medianBpm - 94)).toBeLessThan(3);
    expect(Math.abs(second.medianBpm - 158)).toBeLessThan(4);
    expect(Math.abs(second.startSec - 40)).toBeLessThan(1.2);
  });

  it("does not split a steady single-tempo track", () => {
    const buf = makeClickTrack(60, 22050, clicks([{ start: 0.2, end: 60, bpm: 94 }]));
    const map = detectBeatMapWithSections(buf);
    const baseline = detectBeatMap(buf);
    expect(map.sections?.length).toBe(1);
    expect(map.beats).toEqual(baseline.beats);
  });

  it("adjusts the downbeat of only the active section", () => {
    const sections = [
      {
        index: 0,
        startSec: 0,
        endSec: 40,
        medianBpm: 94,
        beatStartIndex: 0,
        beatEndIndex: 8,
        downbeatIndex: 1,
      },
      {
        index: 1,
        startSec: 40,
        endSec: 80,
        medianBpm: 158,
        beatStartIndex: 8,
        beatEndIndex: 16,
        downbeatIndex: 8,
      },
    ];
    const beats = Array.from({ length: 16 }, (_, i) => (i < 8 ? i * 0.64 : 40 + (i - 8) * 0.38));
    const downbeats = [1, 8];
    const tientos = getBeatStateFromMap(beats[1] + 0.01, beats, 1, 0, sections, downbeats);
    expect(tientos.beat).toBe(1);

    const shiftedTangos = [1, 9];
    const tangosBefore = getBeatStateFromMap(beats[8] + 0.01, beats, 1, 0, sections, downbeats);
    const tangosAfter = getBeatStateFromMap(beats[8] + 0.01, beats, 1, 0, sections, shiftedTangos);
    const tientosAfter = getBeatStateFromMap(beats[1] + 0.01, beats, 1, 0, sections, shiftedTangos);
    expect(tangosBefore.beat).toBe(1);
    expect(tangosAfter.beat).not.toBe(tangosBefore.beat);
    expect(tientosAfter.beat).toBe(tientos.beat);
    expect(downbeatForBeatIndex(2, 1, sections, shiftedTangos)).toBe(1);
    expect(downbeatForBeatIndex(9, 1, sections, shiftedTangos)).toBe(9);
  });
});
