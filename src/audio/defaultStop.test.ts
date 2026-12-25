
import { describe, it, expect } from "vitest";
import { DEFAULT_TIENTOS_BEAT_MAP, METRONOME_STOP_SEC } from "./defaultTientosBeatMap";

describe("Default claqueta stop at 6:27", () => {
  it("keeps every beat before 387 s and schedules none at or after it", () => {
    const beats = DEFAULT_TIENTOS_BEAT_MAP.beats;
    expect(METRONOME_STOP_SEC).toBe(387);
    expect(beats.some((t) => t >= 387)).toBe(false);
    expect(beats[beats.length - 1]).toBeCloseTo(386.994127, 5);
    expect(beats[0]).toBeCloseTo(4.437333, 5);
    expect(beats[1]).toBeCloseTo(5.080513, 5);
    const tangos = DEFAULT_TIENTOS_BEAT_MAP.sections?.[1];
    expect(tangos?.startSec).toBe(275);
    expect(tangos?.endSec).toBe(387);
    expect(tangos?.beatEndIndex).toBe(beats.length);
    expect(tangos?.downbeatIndex).toBe(425);
    expect(beats[425]).toBeCloseTo(275.248073, 5);
  });
});
