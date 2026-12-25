import { describe, expect, it } from "vitest";
import {
  clampPitchSemitones,
  clampPlaybackRate,
  createStretchTrack,
  needsSoundTouch,
} from "./soundtouchDual";

function tone(seconds: number, sr: number, hz: number): Float32Array {
  const n = Math.floor(seconds * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * hz * i) / sr) * 0.4;
  return out;
}

function render(left: Float32Array, right: Float32Array, rate: number, pitch: number): { left: Float32Array; source: number } {
  const track = createStretchTrack(left, right, rate, pitch);
  const chunk = 2048;
  const buf = new Float32Array(chunk * 2);
  const out: number[] = [];
  const expected = Math.round(left.length / rate);
  let guard = 0;
  while (out.length < expected + chunk && guard++ < 400) {
    const n = track.filter.extract(buf, chunk);
    if (n === 0) break;
    for (let i = 0; i < n; i++) out.push(buf[i * 2]);
  }
  return { left: Float32Array.from(out.slice(0, expected)), source: track.filter.sourcePosition };
}

function rms(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / Math.max(1, data.length));
}

describe("Independent speed and pitch", () => {
  it("clamps speed to 50–125 % and pitch to -6..+6 semitones", () => {
    expect(clampPlaybackRate(0.2)).toBe(0.5);
    expect(clampPlaybackRate(2)).toBe(1.25);
    expect(clampPlaybackRate(1)).toBe(1);
    expect(clampPitchSemitones(-9)).toBe(-6);
    expect(clampPitchSemitones(8)).toBe(6);
    expect(clampPitchSemitones(2.2)).toBe(2);
    expect(needsSoundTouch(1, 0)).toBe(false);
    expect(needsSoundTouch(0.75, 0)).toBe(true);
    expect(needsSoundTouch(1, -2)).toBe(true);
  });

  it("keeps voice and guitar locked and scales duration with speed, not with pitch alone", () => {
    const sr = 44100;
    const voice = tone(1.2, sr, 220);
    const guitar = tone(1.2, sr, 330);

    const slowV = render(voice, voice, 0.5, 0);
    const slowG = render(guitar, guitar, 0.5, 0);
    expect(slowV.left.length).toBe(slowG.left.length);
    expect(slowV.left.length / voice.length).toBeGreaterThan(1.85);
    expect(slowV.left.length / voice.length).toBeLessThan(2.15);
    expect(rms(slowV.left)).toBeGreaterThan(0.05);
    expect(rms(slowG.left)).toBeGreaterThan(0.05);

    const pitchedV = render(voice, voice, 1, 3);
    const pitchedG = render(guitar, guitar, 1, 3);
    expect(pitchedV.left.length).toBe(pitchedG.left.length);
    expect(pitchedV.left.length / voice.length).toBeGreaterThan(0.9);
    expect(pitchedV.left.length / voice.length).toBeLessThan(1.1);
    expect(rms(pitchedV.left)).toBeGreaterThan(0.05);
    expect(rms(pitchedG.left)).toBeGreaterThan(0.05);
  });
});
