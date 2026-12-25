import { describe, expect, it } from "vitest";
import { DEFAULT_TIENTOS_BEAT_MAP } from "./defaultTientosBeatMap";
import { CompasRollingEvaluator, phaseOfOnset } from "./compasMonitor";

const beats = DEFAULT_TIENTOS_BEAT_MAP.beats;

function judge(times: number[]) {
  const ev = new CompasRollingEvaluator();
  let last = 0;
  times.forEach((t, i) => {
    const phase = phaseOfOnset(t, beats);
    last = i * 500;
    if (phase) ev.addHit(last, phase.angle);
  });
  return ev.status(last);
}

function gridBetween(from: number, to: number, count: number): number[] {
  return beats.filter((b) => b >= from && b < to).slice(0, count);
}

describe("Compás monitor", () => {
  it("marks on-beat tientos with no latency as a compás", () => {
    expect(judge(gridBetween(20, 80, 6))).toBe("on");
  });

  it("stays green when phone or Bluetooth latency delays every hit by 180 ms", () => {
    const delayed = gridBetween(20, 80, 6).map((b) => b + 0.18);
    expect(judge(delayed)).toBe("on");
  });

  it("treats delayed contratiempos as a compás", () => {
    const grid = gridBetween(20, 80, 7);
    const halves = grid.slice(0, 6).map((b, i) => (b + grid[i + 1]) / 2 + 0.15);
    expect(judge(halves)).toBe("on");
  });

  it("marks a steady wrong tempo as fuera de compás", () => {
    const grid = gridBetween(20, 120, 8);
    const start = grid[0];
    const step = grid[1] - grid[0];
    const fast = Array.from({ length: 6 }, (_, i) => start + (i * step) / 1.12);
    const slow = Array.from({ length: 6 }, (_, i) => start + i * step * 1.12);
    expect(judge(fast)).toBe("off");
    expect(judge(slow)).toBe("off");
  });

  it("marks scattered hits as fuera de compás", () => {
    const grid = gridBetween(20, 80, 7);
    const scattered = grid.slice(0, 6).map((b, i) => b + (grid[i + 1] - b) * [0.22, 0.71, 0.38, 0.84, 0.12, 0.63][i]);
    expect(judge(scattered)).toBe("off");
  });

  it("marks delayed tangos as a compás", () => {
    const tangos = gridBetween(275.248, 300, 6).map((b) => b + 0.12);
    expect(tangos.length).toBe(6);
    expect(judge(tangos)).toBe("on");
  });

  it("returns to listening after silence and ignores the ending after 6:27", () => {
    const ev = new CompasRollingEvaluator();
    const grid = gridBetween(20, 80, 4);
    grid.forEach((t, i) => {
      const phase = phaseOfOnset(t, beats);
      if (phase) ev.addHit(i * 600, phase.angle);
    });
    expect(ev.status(1800)).toBe("on");
    expect(ev.status(1800 + 3600)).toBe("listening");
    expect(phaseOfOnset(387, beats)).toBeNull();
    expect(phaseOfOnset(390, beats)).toBeNull();
  });

  it("does not depend on playback rate for a constant delay", () => {
    const delayed = gridBetween(20, 80, 6).map((b) => b + 0.18 * 0.75);
    expect(judge(delayed)).toBe("on");
  });
});
