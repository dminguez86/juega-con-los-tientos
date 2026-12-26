import { describe, it, expect } from "vitest";
import {
  computeGainEnvelope,
  makeContinuousEnvelope,
  sampleGainAtTime,
  getLiveGameStatus,
  DEFAULT_AUTOMATION_CONFIG,
} from "./automation";
import type { VocalSegment } from "./vad";

const segments: VocalSegment[] = [
  { id: "v1", index: 0, start: 4, end: 20 },
  { id: "v2", index: 1, start: 24, end: 45 },
  { id: "v3", index: 2, start: 50, end: 80 },
  { id: "v4", index: 3, start: 85, end: 120 },
];

describe("Sin cortes (continuous guitar envelope)", () => {
  for (const duration of [396.68, 131.5]) {
    it(`keeps guitar gain at 1.0 everywhere (duration ${duration}s)`, () => {
      const cuts = computeGainEnvelope(segments, duration, { ...DEFAULT_AUTOMATION_CONFIG, seed: 42 });
      // Sanity: the normal random-cuts envelope does drop the guitar somewhere
      expect(Array.from(cuts.samples).some((g) => g < 0.5)).toBe(true);

      const before = Array.from(cuts.samples);
      const cont = makeContinuousEnvelope(cuts);

      expect(cont.samples.length).toBe(cuts.samples.length);
      expect(Array.from(cont.samples).every((g) => g === 1)).toBe(true);
      for (let t = 0; t <= duration; t += 0.137) {
        expect(sampleGainAtTime(cont, t)).toBe(1);
      }
      expect(cont.blocks.every((b) => b.effectiveState === "on")).toBe(true);
      expect(cont.soloChallengeCount).toBe(0);

      // Never reports the solo turn while continuous
      for (let t = 0; t <= duration; t += 0.5) {
        expect(getLiveGameStatus(cont, t, 0).status).not.toBe("solo");
      }

      // Original cuts envelope untouched, so turning Sin cortes off restores the cuts
      expect(Array.from(cuts.samples)).toEqual(before);
    });
  }
});
