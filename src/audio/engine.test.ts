import { describe, it, expect } from "vitest";
import { detectVocalSegments, DEFAULT_VAD_OPTIONS, type AudioBufferLike } from "./vad";
import {
  buildTimelineBlocks,
  computeGainEnvelope,
  DEFAULT_AUTOMATION_CONFIG,
  sampleGainAtTime,
  type AutomationConfig,
} from "./automation";
import { renderMixToWavBytes } from "./wavExport";

function makeSyntheticBuffer(
  durationSec: number,
  sampleRate: number,
  ampAtTime: (t: number) => number,
  freqHz = 220
): AudioBufferLike {
  const length = Math.floor(durationSec * sampleRate);
  const ch0 = new Float32Array(length);
  const ch1 = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const val = ampAtTime(t) * Math.sin(2 * Math.PI * freqHz * t);
    ch0[i] = val;
    ch1[i] = val;
  }
  return {
    sampleRate,
    length,
    numberOfChannels: 2,
    duration: durationSec,
    getChannelData: (c: number) => (c === 0 ? ch0 : ch1),
  };
}

describe("VAD vocal phrase detection (calibrated to real stem profile)", () => {
  it("detects clean vocal phrases, merges short breaths, and ignores bleed/clicks", () => {
    const sr = 8000;
    // Bleed floor ~ -70 dB (0.0003), active voice ~ -22 dB (0.08)
    const voice = makeSyntheticBuffer(14, sr, (t) => {
      if (t >= 1.0 && t <= 1.12) return 0.08; // 120ms click -> should be ignored (< 250ms)
      if (t >= 3.0 && t <= 5.0) return 0.08;  // Phrase 1 part A
      if (t >= 5.2 && t <= 7.0) return 0.08;  // 200ms breath gap -> merged with Phrase 1 (< 350ms)
      if (t >= 9.0 && t <= 12.0) return 0.09; // Phrase 2 (after 2s silence)
      return 0.0003; // -70 dB bleed floor
    });

    const res = detectVocalSegments(voice, DEFAULT_VAD_OPTIONS);
    expect(res.segments.length).toBe(2);
    expect(res.segments[0].start).toBeGreaterThan(2.9);
    expect(res.segments[0].start).toBeLessThan(3.1);
    expect(res.segments[0].end).toBeGreaterThan(6.9);
    expect(res.segments[0].end).toBeLessThan(7.15);
    expect(res.segments[1].start).toBeGreaterThan(8.9);
    expect(res.segments[1].end).toBeGreaterThan(11.9);
  });
});

describe("Guitar automation — 12s overlap-only & randomized game mode", () => {
  const segments = [
    { id: "phrase-0", index: 0, start: 10, end: 25 }, // 15 s of vocal overlap
    { id: "phrase-1", index: 1, start: 35, end: 65 }, // 30 s of vocal overlap (total 45 s)
  ];
  const duration = 75;

  it("keeps guitar 100% ON during non-vocal sections and alternates strictly every 12 s of vocal overlap in fixed mode", () => {
    const cfg: AutomationConfig = {
      ...DEFAULT_AUTOMATION_CONFIG,
      mode: "overlap_interval",
      randomized: false,
      intervalSec: 12,
      startWithGuitarOn: true,
      fadeInMs: 400,
      fadeOutMs: 400,
      floorGain: 0,
    };

    const env = computeGainEnvelope(segments, duration, cfg);

    // Non-vocal intro (0..10s), instrumental break (25..35s), and outro (65..75s) -> ALWAYS 1.0
    expect(sampleGainAtTime(env, 5)).toBeCloseTo(1, 3);
    expect(sampleGainAtTime(env, 30)).toBeCloseTo(1, 3);
    expect(sampleGainAtTime(env, 70)).toBeCloseTo(1, 3);

    // First 12s of vocal overlap (t = 10..22s) -> Guitar ON
    expect(sampleGainAtTime(env, 15)).toBeCloseTo(1, 3);
    // Next 3s of phrase 0 (t = 22..25s, overlap 12..15s) -> Guitar OFF
    expect(sampleGainAtTime(env, 23.5)).toBeCloseTo(0, 3);
    // Instrumental break (25..35s) -> Guitar back ON!
    expect(sampleGainAtTime(env, 30)).toBeCloseTo(1, 3);
    // Phrase 1 starts at t=35s (overlap 15..24s => t=35..44s) -> still OFF until 24s of overlap
    expect(sampleGainAtTime(env, 40)).toBeCloseTo(0, 3);
    // Overlap 24..36s => t=44..56s -> Guitar ON
    expect(sampleGainAtTime(env, 50)).toBeCloseTo(1, 3);
    // Overlap 36..45s => t=56..65s -> Guitar OFF
    expect(sampleGainAtTime(env, 60)).toBeCloseTo(0, 3);
  });

  it("produces different randomized vocal-overlap patterns for different seeds while keeping instrumental gaps 100% ON", () => {
    const baseCfg: AutomationConfig = {
      ...DEFAULT_AUTOMATION_CONFIG,
      mode: "overlap_interval",
      randomized: true,
      intervalSec: 12,
      fluctuationSec: 4,
      floorGain: 0,
    };

    const envA = computeGainEnvelope(segments, duration, { ...baseCfg, seed: 101 });
    const envB = computeGainEnvelope(segments, duration, { ...baseCfg, seed: 99999 });
    const envA2 = computeGainEnvelope(segments, duration, { ...baseCfg, seed: 101 });

    // Instrumental gaps stay 100% ON for every seed
    for (const env of [envA, envB]) {
      const gapBlocks = env.blocks.filter((b) => !b.isVocal);
      expect(gapBlocks.length).toBe(3);
      for (const g of gapBlocks) {
        expect(g.effectiveState).toBe("on");
      }
      expect(sampleGainAtTime(env, 5)).toBeCloseTo(1, 3);
      expect(sampleGainAtTime(env, 30)).toBeCloseTo(1, 3);
      expect(sampleGainAtTime(env, 70)).toBeCloseTo(1, 3);
    }

    // Same seed is deterministic
    expect(envA.blocks).toEqual(envA2.blocks);

    // Different seeds produce different vocal cut timings/states
    const sigA = envA.blocks
      .filter((b) => b.isVocal)
      .map((b) => `${b.effectiveState}@${b.end.toFixed(2)}`)
      .join("|");
    const sigB = envB.blocks
      .filter((b) => b.isVocal)
      .map((b) => `${b.effectiveState}@${b.end.toFixed(2)}`)
      .join("|");
    expect(sigA).not.toEqual(sigB);
  });

  it("supports secondary modes, floor gain, smooth fades, and manual overrides", () => {
    const duckCfg: AutomationConfig = {
      ...DEFAULT_AUTOMATION_CONFIG,
      mode: "duck_on_voice",
      floorGain: 0.15,
      fadeInMs: 400,
      fadeOutMs: 400,
    };
    const envDuck = computeGainEnvelope(segments, duration, duckCfg);
    expect(sampleGainAtTime(envDuck, 5)).toBeCloseTo(1, 3);
    expect(sampleGainAtTime(envDuck, 15)).toBeCloseTo(0.15, 3);
    // Mid-transition around t=10.1s is strictly between floor and 1.0
    const midFade = sampleGainAtTime(envDuck, 10.1);
    expect(midFade).toBeGreaterThan(0.15);
    expect(midFade).toBeLessThan(1.0);

    // Manual override flips phrase 0 back ON
    const blocks = buildTimelineBlocks(segments, duration, duckCfg);
    const firstVocal = blocks.find((b) => b.isVocal)!;
    const envOverride = computeGainEnvelope(segments, duration, duckCfg, { [firstVocal.id]: "on" });
    expect(sampleGainAtTime(envOverride, 15)).toBeCloseTo(1, 3);
  });
});

describe("Offline WAV export mixdown accuracy", () => {
  it("preserves Voice while applying Guitar automation curve accurately in 16-bit stereo WAV", async () => {
    const sr = 8000;
    const duration = 6;
    // Constant DC-like levels via low-frequency sine or constant positive values for exact verification
    const length = sr * duration;
    const vData = new Float32Array(length).fill(0.25); // Voice always 0.25
    const gData = new Float32Array(length).fill(0.5);  // Guitar 0.5 when ON, 0 when OFF

    const voice: AudioBufferLike = {
      sampleRate: sr,
      length,
      numberOfChannels: 2,
      duration,
      getChannelData: () => vData,
    };
    const guitar: AudioBufferLike = {
      sampleRate: sr,
      length,
      numberOfChannels: 2,
      duration,
      getChannelData: () => gData,
    };

    const segs = [{ id: "phrase-0", index: 0, start: 2, end: 4 }];
    const env = computeGainEnvelope(segs, duration, {
      ...DEFAULT_AUTOMATION_CONFIG,
      mode: "duck_on_voice",
      fadeInMs: 100,
      fadeOutMs: 100,
      floorGain: 0,
    });

    const wav = await renderMixToWavBytes({
      voice,
      guitar,
      envelope: env,
      voiceVolume: 1,
      guitarVolume: 1,
      guitarOffsetMs: 0,
    });

    // Check RIFF/WAVE header
    expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe("RIFF");
    expect(String.fromCharCode(wav[8], wav[9], wav[10], wav[11])).toBe("WAVE");

    const view = new DataView(wav.buffer);
    const readSampleAtSec = (sec: number) => {
      const frame = Math.floor(sec * sr);
      return view.getInt16(44 + frame * 4, true) / 32767;
    };

    // At t = 1.0s (instrumental): Voice (0.25) + Guitar (0.50) = 0.75
    expect(readSampleAtSec(1.0)).toBeCloseTo(0.75, 2);
    // At t = 3.0s (vocal duck): Voice (0.25) + Guitar (0.00) = 0.25
    expect(readSampleAtSec(3.0)).toBeCloseTo(0.25, 2);
    // At t = 5.0s (instrumental again): 0.75
    expect(readSampleAtSec(5.0)).toBeCloseTo(0.75, 2);

    // Guitar-only export excludes voice
    const wavGuitarOnly = await renderMixToWavBytes({
      voice,
      guitar,
      envelope: env,
      voiceVolume: 1,
      guitarVolume: 1,
      guitarOffsetMs: 0,
      guitarOnly: true,
    });
    const viewG = new DataView(wavGuitarOnly.buffer);
    const gAt1 = viewG.getInt16(44 + Math.floor(1.0 * sr) * 4, true) / 32767;
    const gAt3 = viewG.getInt16(44 + Math.floor(3.0 * sr) * 4, true) / 32767;
    expect(gAt1).toBeCloseTo(0.5, 2);
    expect(gAt3).toBeCloseTo(0.0, 2);
  });
});
