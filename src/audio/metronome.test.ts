import { describe, it, expect } from "vitest";
import { bpmFromTaps, getBeatState, isAccentBeat } from "./metronome";

describe("Tientos compás beat math", () => {
  it("cycles 1, 2, 3, 4 on exact beat boundaries at 60 BPM", () => {
    const bpm = 60; // 1 second per beat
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
    expect(getBeatState(phase + beatDur * 0.5, bpm, phase).beat).toBe(1);
    expect(getBeatState(phase + beatDur, bpm, phase).beat).toBe(2);
    expect(getBeatState(phase + beatDur * 2, bpm, phase).beat).toBe(3);
    expect(getBeatState(phase + beatDur * 3, bpm, phase).beat).toBe(4);
    expect(getBeatState(phase + beatDur * 4, bpm, phase).beat).toBe(1);
  });

  it("counts backwards correctly before the marked beat 1", () => {
    const bpm = 60;
    const phase = 10;
    // Just before the marked 1 is beat 4
    expect(getBeatState(9.2, bpm, phase).beat).toBe(4);
    expect(getBeatState(8.2, bpm, phase).beat).toBe(3);
    expect(getBeatState(7.2, bpm, phase).beat).toBe(2);
    expect(getBeatState(6.2, bpm, phase).beat).toBe(1);
    expect(getBeatState(5.2, bpm, phase).beat).toBe(4);
    expect(getBeatState(-0.4, bpm, 0).beat).toBe(4);
  });

  it("marks accents according to the selected mode", () => {
    expect(isAccentBeat(1, "one")).toBe(true);
    expect(isAccentBeat(3, "one")).toBe(false);
    expect(isAccentBeat(1, "one-three")).toBe(true);
    expect(isAccentBeat(3, "one-three")).toBe(true);
    expect(isAccentBeat(2, "one-three")).toBe(false);
    expect(isAccentBeat(1, "none")).toBe(false);
  });

  it("computes tap tempo from successive taps", () => {
    expect(bpmFromTaps([1000])).toBeNull();
    // 78 BPM => interval ≈ 769.23 ms
    const interval = 60000 / 78;
    const taps = [0, interval, interval * 2, interval * 3].map((t) => 5000 + t);
    expect(bpmFromTaps(taps)).toBe(78);
  });
});
