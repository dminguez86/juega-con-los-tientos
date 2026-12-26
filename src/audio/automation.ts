import type { VocalSegment } from "./vad";

export type AutomationMode =
  | "overlap_interval"   // DEFAULT: Juego aleatorio / 12s solo cuando comparte pista con la voz
  | "alternate_phrases"  // Alternar por frases cantadas
  | "duck_on_voice"      // Quitar guitarra siempre que canta la voz
  | "only_with_voice";   // Guitarra solo cuando canta la voz

export type SilenceBehavior = "on" | "off" | "hold";
export type DifficultyPresetId = "facil" | "normal" | "pro";

export interface AutomationConfig {
  mode: AutomationMode;
  /** Base interval in seconds for overlap_interval mode (default: 12 s) */
  intervalSec: number;
  /** Optional separate OFF interval when independentIntervals is true */
  intervalOffSec: number;
  independentIntervals: boolean;
  /** Game mode: fluctuate interval randomly around intervalSec (default: true) */
  randomized: boolean;
  /** ± fluctuation in seconds when randomized is true (default: 4 s -> 8..16 s) */
  fluctuationSec: number;
  /** Deterministic PRNG seed for the current game round */
  seed: number;
  /** In fixed mode, whether first vocal overlap starts ON or OFF */
  startWithGuitarOn: boolean;
  /** For alternate_phrases mode */
  phrasesOn: number;
  phrasesOff: number;
  silenceBehavior: SilenceBehavior;
  /** Smooth fade durations in ms */
  fadeInMs: number;
  fadeOutMs: number;
  /** Floor volume when guitar fades out (0..0.5, default 0) */
  floorGain: number;
}

export const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  mode: "overlap_interval",
  intervalSec: 12,
  intervalOffSec: 12,
  independentIntervals: false,
  randomized: true,
  fluctuationSec: 4,
  seed: 123456,
  startWithGuitarOn: true,
  phrasesOn: 1,
  phrasesOff: 1,
  silenceBehavior: "on",
  fadeInMs: 400,
  fadeOutMs: 400,
  floorGain: 0,
};

export interface DifficultyPreset {
  id: DifficultyPresetId;
  label: string;
  subtitle: string;
  intervalSec: number;
  fluctuationSec: number;
  fadeInMs: number;
  fadeOutMs: number;
  floorGain: number;
  surpriseMode: boolean;
}

export const DIFFICULTY_PRESETS: Record<DifficultyPresetId, DifficultyPreset> = {
  facil: {
    id: "facil",
    label: "Fácil",
    subtitle: "12 s ± 3 s · apoyo 15 % · mapa visible",
    intervalSec: 12,
    fluctuationSec: 3,
    fadeInMs: 500,
    fadeOutMs: 500,
    floorGain: 0.15,
    surpriseMode: false,
  },
  normal: {
    id: "normal",
    label: "Normal",
    subtitle: "12 s ± 4 s · silencio 0 % · mapa visible",
    intervalSec: 12,
    fluctuationSec: 4,
    fadeInMs: 400,
    fadeOutMs: 400,
    floorGain: 0,
    surpriseMode: false,
  },
  pro: {
    id: "pro",
    label: "Pro (Sorpresa)",
    subtitle: "10 s ± 5 s · silencio 0 % · sin mapa",
    intervalSec: 10,
    fluctuationSec: 5,
    fadeInMs: 300,
    fadeOutMs: 300,
    floorGain: 0,
    surpriseMode: true,
  },
};

export interface TimelineBlock {
  id: string;
  start: number;
  end: number;
  isVocal: boolean;
  /** Which detected vocal phrase this belongs to, or -1 if instrumental gap */
  phraseIndex: number;
  autoState: "on" | "off";
  effectiveState: "on" | "off";
  isOverridden: boolean;
}

export interface GainEnvelope {
  /** Sampled gain curve (0..1) */
  samples: Float32Array;
  /** Seconds per sample (e.g. 0.02 s = 50 Hz) */
  stepSec: number;
  duration: number;
  blocks: TimelineBlock[];
  /** Number of solo (guitar OFF while voice sings) challenges in this run */
  soloChallengeCount: number;
}

export type LiveGuitarStatus = "instrumental" | "active" | "fading-in" | "fading-out" | "solo";

/** Fast, clean deterministic PRNG (Mulberry32) */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRandomSeed(): number {
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

interface RawSpan {
  start: number;
  end: number;
  isVocal: boolean;
  phraseIndex: number;
}

function buildBaseSpans(segments: VocalSegment[], duration: number): RawSpan[] {
  const spans: RawSpan[] = [];
  let cursor = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const s = Math.max(cursor, Math.min(duration, seg.start));
    const e = Math.max(s, Math.min(duration, seg.end));
    if (s > cursor + 1e-4) {
      spans.push({ start: cursor, end: s, isVocal: false, phraseIndex: -1 });
    }
    if (e > s + 1e-4) {
      spans.push({ start: s, end: e, isVocal: true, phraseIndex: i });
    }
    cursor = e;
  }

  if (cursor < duration - 1e-4) {
    spans.push({ start: cursor, end: duration, isVocal: false, phraseIndex: -1 });
  }

  return spans;
}

/**
 * Generates timeline blocks (vocal sub-blocks + instrumental gaps) with auto states and manual overrides.
 */
export function buildTimelineBlocks(
  segments: VocalSegment[],
  duration: number,
  config: AutomationConfig,
  overrides: Record<string, "on" | "off"> = {}
): TimelineBlock[] {
  if (duration <= 0) return [];
  const baseSpans = buildBaseSpans(segments, duration);
  const blocks: TimelineBlock[] = [];

  if (config.mode === "overlap_interval") {
    const rng = createSeededRng(config.seed);
    const baseOn = Math.max(1, config.intervalSec);
    const baseOff = config.independentIntervals ? Math.max(1, config.intervalOffSec) : baseOn;
    const fluct = config.randomized ? Math.max(0, Math.min(config.fluctuationSec, Math.min(baseOn, baseOff) - 1)) : 0;

    const nextDuration = (state: "on" | "off", isFirst: boolean): number => {
      const base = state === "on" ? baseOn : baseOff;
      if (!config.randomized) return base;
      // Fluctuate symmetrically in [base - fluct, base + fluct]
      const raw = base + (rng() * 2 - 1) * fluct;
      // For the very first vocal segment, also vary slightly so the guitarist can't count from t=0
      if (isFirst) {
        const minFirst = Math.max(3, base - fluct);
        return Math.max(2, minFirst + rng() * Math.max(1, base + fluct - minFirst));
      }
      return Math.max(2, raw);
    };

    // In randomized game mode, randomize initial ON/OFF state too so every run is unpredictable
    let currentOverlapState: "on" | "off" = config.randomized
      ? rng() < 0.6
        ? "on"
        : "off"
      : config.startWithGuitarOn
        ? "on"
        : "off";

    let remainingInState = nextDuration(currentOverlapState, true);
    let gapIdx = 0;

    for (const span of baseSpans) {
      if (!span.isVocal) {
        // RULE: Outside vocal overlap, Guitar ALWAYS stays ON (100%)
        const id = `gap-${gapIdx++}`;
        const override = overrides[id];
        blocks.push({
          id,
          start: span.start,
          end: span.end,
          isVocal: false,
          phraseIndex: -1,
          autoState: "on",
          effectiveState: override ?? "on",
          isOverridden: override !== undefined,
        });
        continue;
      }

      // Inside vocal overlap: advance the overlap clock & split whenever the state flips
      let pos = span.start;
      let subIdx = 0;
      while (pos < span.end - 1e-4) {
        const avail = span.end - pos;
        const take = Math.min(avail, remainingInState);
        const end = pos + take;
        const id = `v-${span.phraseIndex}-${subIdx++}`;
        const override = overrides[id];

        blocks.push({
          id,
          start: pos,
          end,
          isVocal: true,
          phraseIndex: span.phraseIndex,
          autoState: currentOverlapState,
          effectiveState: override ?? currentOverlapState,
          isOverridden: override !== undefined,
        });

        pos = end;
        remainingInState -= take;
        if (remainingInState <= 1e-4) {
          currentOverlapState = currentOverlapState === "on" ? "off" : "on";
          remainingInState = nextDuration(currentOverlapState, false);
        }
      }
    }

    return blocks;
  }

  // Secondary modes
  let lastVocalState: "on" | "off" = "on";
  let gapIdx = 0;

  for (const span of baseSpans) {
    if (span.isVocal) {
      let autoState: "on" | "off" = "on";
      if (config.mode === "alternate_phrases") {
        const onCount = Math.max(1, Math.round(config.phrasesOn));
        const offCount = Math.max(1, Math.round(config.phrasesOff));
        const cycle = onCount + offCount;
        const posInCycle = span.phraseIndex % cycle;
        autoState = posInCycle < onCount ? "on" : "off";
      } else if (config.mode === "duck_on_voice") {
        autoState = "off";
      } else if (config.mode === "only_with_voice") {
        autoState = "on";
      }
      lastVocalState = autoState;
      const id = `v-${span.phraseIndex}-0`;
      const override = overrides[id];
      blocks.push({
        id,
        start: span.start,
        end: span.end,
        isVocal: true,
        phraseIndex: span.phraseIndex,
        autoState,
        effectiveState: override ?? autoState,
        isOverridden: override !== undefined,
      });
    } else {
      let autoState: "on" | "off" = "on";
      if (config.mode === "alternate_phrases") {
        autoState =
          config.silenceBehavior === "on"
            ? "on"
            : config.silenceBehavior === "off"
              ? "off"
              : lastVocalState;
      } else if (config.mode === "duck_on_voice") {
        autoState = "on";
      } else if (config.mode === "only_with_voice") {
        autoState = "off";
      }
      const id = `gap-${gapIdx++}`;
      const override = overrides[id];
      blocks.push({
        id,
        start: span.start,
        end: span.end,
        isVocal: false,
        phraseIndex: -1,
        autoState,
        effectiveState: override ?? autoState,
        isOverridden: override !== undefined,
      });
    }
  }

  return blocks;
}

/**
 * Computes a smooth cosine-ramped gain envelope (at 50 Hz / 20 ms resolution) for the Guitar track.
 */
export function computeGainEnvelope(
  segments: VocalSegment[],
  duration: number,
  config: AutomationConfig,
  overrides: Record<string, "on" | "off"> = {},
  stepSec = 0.02
): GainEnvelope {
  const blocks = buildTimelineBlocks(segments, duration, config, overrides);
  const numSamples = Math.max(2, Math.ceil(duration / stepSec) + 1);
  const samples = new Float32Array(numSamples);

  const floor = Math.max(0, Math.min(0.8, config.floorGain));
  const fadeInSec = Math.max(0.01, config.fadeInMs / 1000);
  const fadeOutSec = Math.max(0.01, config.fadeOutMs / 1000);

  if (blocks.length === 0) {
    samples.fill(1);
    return { samples, stepSec, duration, blocks, soloChallengeCount: 0 };
  }

  // First fill target step function
  let bIdx = 0;
  for (let i = 0; i < numSamples; i++) {
    const t = i * stepSec;
    while (bIdx < blocks.length - 1 && t >= blocks[bIdx].end) {
      bIdx++;
    }
    samples[i] = blocks[bIdx].effectiveState === "on" ? 1 : floor;
  }

  // Apply smooth cosine transitions at every state change boundary
  for (let b = 1; b < blocks.length; b++) {
    const prev = blocks[b - 1];
    const curr = blocks[b];
    if (prev.effectiveState === curr.effectiveState) continue;

    const boundaryT = curr.start;
    const isFadeIn = curr.effectiveState === "on";
    const fadeDur = isFadeIn ? fadeInSec : fadeOutSec;

    // Center the transition slightly into the new block (25% before, 75% after) for musical responsiveness
    const fadeStart = Math.max(0, boundaryT - fadeDur * 0.25);
    const fadeEnd = Math.min(duration, fadeStart + fadeDur);
    const span = Math.max(1e-4, fadeEnd - fadeStart);

    const iStart = Math.max(0, Math.floor(fadeStart / stepSec));
    const iEnd = Math.min(numSamples - 1, Math.ceil(fadeEnd / stepSec));

    for (let i = iStart; i <= iEnd; i++) {
      const t = i * stepSec;
      const u = Math.max(0, Math.min(1, (t - fadeStart) / span));
      const sCurve = 0.5 - 0.5 * Math.cos(Math.PI * u); // 0 -> 1 smoothly
      const g = isFadeIn ? floor + (1 - floor) * sCurve : 1 - (1 - floor) * sCurve;
      samples[i] = g;
    }
  }

  // Count distinct contiguous solo challenges (guitar OFF while voice sings)
  let soloChallengeCount = 0;
  let inSolo = false;
  for (const blk of blocks) {
    const isSoloBlock = blk.isVocal && blk.effectiveState === "off";
    if (isSoloBlock && !inSolo) {
      soloChallengeCount++;
      inSolo = true;
    } else if (!isSoloBlock) {
      inSolo = false;
    }
  }

  return { samples, stepSec, duration, blocks, soloChallengeCount };
}

/**
 * "Sin cortes": returns a copy of the envelope where the guitar stays at full gain (1.0)
 * for the whole track. Every block is marked ON so the waveform shows no cut regions.
 * The input envelope is not modified, so turning "Sin cortes" off restores the random cuts.
 */
export function makeContinuousEnvelope(envelope: GainEnvelope): GainEnvelope {
  const samples = new Float32Array(envelope.samples.length);
  samples.fill(1);
  return {
    samples,
    stepSec: envelope.stepSec,
    duration: envelope.duration,
    blocks: envelope.blocks.map((blk) => ({ ...blk, effectiveState: "on" as const })),
    soloChallengeCount: 0,
  };
}

/** Linearly interpolates the gain envelope at an arbitrary timestamp in seconds. */
export function sampleGainAtTime(envelope: GainEnvelope, timeSec: number): number {
  const { samples, stepSec } = envelope;
  if (samples.length === 0) return 1;
  const pos = Math.max(0, Math.min(samples.length - 1, timeSec / stepSec));
  const i0 = Math.floor(pos);
  const i1 = Math.min(samples.length - 1, i0 + 1);
  const frac = pos - i0;
  return samples[i0] * (1 - frac) + samples[i1] * frac;
}

/** Returns the live game status at timeSec for the HUD. */
export function getLiveGameStatus(
  envelope: GainEnvelope,
  timeSec: number,
  floorGain: number
): {
  status: LiveGuitarStatus;
  gain: number;
  currentBlock: TimelineBlock | null;
  completedSoloChallenges: number;
  soloSecondsSoFar: number;
} {
  const gain = sampleGainAtTime(envelope, timeSec);
  const gPrev = sampleGainAtTime(envelope, Math.max(0, timeSec - 0.08));
  const gNext = sampleGainAtTime(envelope, Math.min(envelope.duration, timeSec + 0.08));
  const slope = gNext - gPrev;

  let currentBlock: TimelineBlock | null = null;
  let completedSoloChallenges = 0;
  let soloSecondsSoFar = 0;
  let inSolo = false;

  for (const blk of envelope.blocks) {
    if (timeSec >= blk.start && timeSec < blk.end) {
      currentBlock = blk;
    }
    const isSoloBlk = blk.isVocal && blk.effectiveState === "off";
    if (isSoloBlk) {
      if (timeSec >= blk.end) {
        soloSecondsSoFar += blk.end - blk.start;
        if (!inSolo) {
          completedSoloChallenges++;
          inSolo = true;
        }
      } else if (timeSec > blk.start) {
        soloSecondsSoFar += timeSec - blk.start;
        inSolo = true;
      }
    } else {
      inSolo = false;
    }
  }

  let status: LiveGuitarStatus;
  if (currentBlock && !currentBlock.isVocal && gain > 0.85) {
    status = "instrumental";
  } else if (slope > 0.06 && gain < 0.96) {
    status = "fading-in";
  } else if (slope < -0.06 && gain > floorGain + 0.04) {
    status = "fading-out";
  } else if (gain <= floorGain + 0.08) {
    status = "solo";
  } else {
    status = "active";
  }

  return {
    status,
    gain,
    currentBlock,
    completedSoloChallenges,
    soloSecondsSoFar,
  };
}
