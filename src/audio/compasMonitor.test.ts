import { describe, expect, it } from "vitest";
import { DEFAULT_TIENTOS_BEAT_MAP } from "./defaultTientosBeatMap";
import {
  CompasRollingEvaluator,
  evaluateOnsetAgainstBeats,
} from "./compasMonitor";

const beats = DEFAULT_TIENTOS_BEAT_MAP.beats;

function feed(times: number[], rate = 1, latency = 0) {
  const ev = new CompasRollingEvaluator();
  times.forEach((t, i) => {
    const result = evaluateOnsetAgainstBeats(t, beats, rate, { micLatencySec: latency });
    if (result) ev.addHit(i * 600, result.inTime);
  });
  return ev.status((times.length - 1) * 600);
}

function tientosBeats(count: number): number[] {
  return beats.filter((b) => b > 20 && b < 120).slice(0, count);
}

describe("Compás monitor", () => {
  it("marks on-beat tientos hits as a compás", () => {
    expect(feed(tientosBeats(5))).toBe("on");
  });

  it("treats half-beat contratiempos as a compás", () => {
    const grid = tientosBeats(6);
    const halves = grid.slice(0, 5).map((b, i) => (b + grid[i + 1]) / 2);
    expect(feed(halves)).toBe("on");
  });

  it("marks sustained off-beat hits as fuera de compás", () => {
    const grid = tientosBeats(6);
    // A quarter of the beat away from both the beat and the half-beat.
    const off = grid.slice(0, 5).map((b, i) => b + (grid[i + 1] - b) * 0.25);
    expect(feed(off)).toBe("off");
  });

  it("stays listening when there are no recent hits", () => {
    const ev = new CompasRollingEvaluator();
    expect(ev.status(0)).toBe("listening");
    ev.addHit(0, false);
    expect(ev.status(100)).toBe("listening");
    ev.addHit(500, false);
    ev.addHit(1000, false);
    expect(ev.status(1200)).toBe("off");
    expect(ev.status(1000 + 3600)).toBe("listening");
  });

  it("marks tangos hits after 4:35 as a compás", () => {
    const tangos = beats.filter((b) => b >= 275.248 && b < 300).slice(0, 5);
    expect(tangos.length).toBe(5);
    expect(feed(tangos)).toBe("on");
  });

  it("scales tolerance with playback speed and ignores hits after 6:27", () => {
    const grid = tientosBeats(5);
    const late = grid.map((b) => b + 0.06);
    const onGrid = late.map((t) => evaluateOnsetAgainstBeats(t, beats, 1));
    expect(onGrid.every((r) => r?.inTime)).toBe(true);
    const slow = late.map((t) => evaluateOnsetAgainstBeats(t, beats, 0.75));
    expect(slow.every((r) => r?.inTime)).toBe(true);

    const ev = new CompasRollingEvaluator();
    for (const t of grid) {
      const shifted = t; // song time itself is unchanged by speed; wall clock is
      const result = evaluateOnsetAgainstBeats(shifted, beats, 0.75);
      if (result) ev.addHit(t * 1000, result.inTime);
    }
    expect(ev.status(grid[4] * 1000)).toBe("on");

    expect(evaluateOnsetAgainstBeats(387, beats, 1)).toBeNull();
    expect(evaluateOnsetAgainstBeats(390, beats, 0.75)).toBeNull();
    expect(evaluateOnsetAgainstBeats(beats[0] - 0.6, beats, 1)).toBeNull();
  });
});
