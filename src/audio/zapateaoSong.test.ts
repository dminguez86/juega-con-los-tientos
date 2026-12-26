import { describe, expect, it } from "vitest";
import { DEFAULT_TIENTOS_BEAT_MAP, METRONOME_STOP_SEC } from "./defaultTientosBeatMap";
import {
  DEFAULT_ZAPATEAO_BEAT_MAP,
  ZAPATEAO_BEATS_PER_BAR,
  ZAPATEAO_METRONOME_STOP_SEC,
  ZAPATEAO_PULSE_START_SEC,
} from "./defaultZapateaoBeatMap";
import { getBeatStateFromMap } from "./beatTracker";
import {
  computeGainEnvelope,
  DEFAULT_AUTOMATION_CONFIG,
  DIFFICULTY_PRESETS,
} from "./automation";

describe("Tientos stays the original default", () => {
  it("keeps the approved tientos map, tangos marker and 6:27 stop", () => {
    const beats = DEFAULT_TIENTOS_BEAT_MAP.beats;
    expect(METRONOME_STOP_SEC).toBe(387);
    expect(beats[0]).toBeCloseTo(4.437333, 5);
    expect(beats[1]).toBeCloseTo(5.080513, 5);
    expect(beats[beats.length - 1]).toBeCloseTo(386.994127, 5);
    expect(DEFAULT_TIENTOS_BEAT_MAP.sections?.[1]?.startSec).toBe(275);
    expect(beats[425]).toBeCloseTo(275.248073, 5);
    expect(DEFAULT_TIENTOS_BEAT_MAP.duration).toBeCloseTo(396.6836666666667, 6);
  });
});

describe("Zapateao steady 4-beat compás", () => {
  it("is a 4-beat compás at a constant tempo, starting on beat 1", () => {
    expect(ZAPATEAO_BEATS_PER_BAR).toBe(4);
    expect(DEFAULT_ZAPATEAO_BEAT_MAP.sections?.[0]?.downbeatIndex).toBe(0);
    const beatsNow = DEFAULT_ZAPATEAO_BEAT_MAP.beats;
    const db = DEFAULT_ZAPATEAO_BEAT_MAP.sections![0].downbeatIndex;
    const labels = [0, 1, 2, 3, 4].map(
      (i) => getBeatStateFromMap(beatsNow[i] + 0.01, beatsNow, 0, 0, DEFAULT_ZAPATEAO_BEAT_MAP.sections, [db]).beat
    );
    expect(labels).toEqual([1, 2, 3, 4, 1]);
    const beats = DEFAULT_ZAPATEAO_BEAT_MAP.beats;
    expect(beats.length).toBe(172);
    expect(beats[0]).toBeCloseTo(ZAPATEAO_PULSE_START_SEC, 5);
    expect(beats[0]).toBeGreaterThan(24);
    expect(beats[0]).toBeLessThan(24.6);
    const intervals = beats.slice(1).map((t, i) => t - beats[i]);
    const first = intervals[0];
    for (const dt of intervals) {
      expect(Math.abs(dt - first)).toBeLessThan(2e-6);
    }
    const bpm = 60 / first;
    expect(bpm).toBeGreaterThan(97.4);
    expect(bpm).toBeLessThan(97.8);
    expect(beats[beats.length - 1]).toBeLessThan(ZAPATEAO_METRONOME_STOP_SEC);
    expect(beats[beats.length - 1]).toBeGreaterThan(129.3);
    expect(beats[beats.length - 1]).toBeLessThan(129.8);
  });
});

describe("Game fades", () => {
  it("still drops the guitar on tientos vocal overlap", () => {
    const segments = [{ id: "phrase-0", index: 0, start: 8, end: 80 }];
    const env = computeGainEnvelope(segments, 100, {
      ...DEFAULT_AUTOMATION_CONFIG,
      ...DIFFICULTY_PRESETS.normal,
      mode: "overlap_interval",
      randomized: true,
      seed: 42,
    });
    expect(env.soloChallengeCount).toBeGreaterThan(0);
    const offs = env.blocks.filter((b) => b.effectiveState === "off");
    expect(offs.length).toBeGreaterThan(0);
  });

  it("drops the zapateao guitar across active guitar sections", () => {
    // Active guitar window, used when the accompaniment is sparse percussion.
    const segments = [{ id: "phrase-0", index: 0, start: 1, end: 128 }];
    for (const preset of Object.values(DIFFICULTY_PRESETS)) {
      const env = computeGainEnvelope(segments, 131.03, {
        ...DEFAULT_AUTOMATION_CONFIG,
        mode: "overlap_interval",
        randomized: true,
        intervalSec: preset.intervalSec,
        fluctuationSec: preset.fluctuationSec,
        fadeInMs: preset.fadeInMs,
        fadeOutMs: preset.fadeOutMs,
        floorGain: preset.floorGain,
        seed: 7,
      });
      const offs = env.blocks.filter((b) => b.isVocal && b.effectiveState === "off");
      expect(offs.length).toBeGreaterThan(0);
    }
  });
});
