import { SimpleFilter, SoundTouch, type SampleSource } from "soundtouchjs";

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 1.25;
export const MIN_PITCH_SEMITONES = -6;
export const MAX_PITCH_SEMITONES = 6;

export function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate));
}

export function clampPitchSemitones(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  return Math.min(MAX_PITCH_SEMITONES, Math.max(MIN_PITCH_SEMITONES, Math.round(semitones)));
}

export function needsSoundTouch(playbackRate: number, pitchSemitones: number): boolean {
  return Math.abs(playbackRate - 1) > 0.0001 || pitchSemitones !== 0;
}

class SliceBufferSource implements SampleSource {
  constructor(
    private readonly left: Float32Array,
    private readonly right: Float32Array,
    private readonly tailPadFrames = 0
  ) {}

  extract(target: Float32Array, numFrames = 0, position = 0): number {
    const realLen = this.left.length;
    const totalLen = realLen + this.tailPadFrames;
    const available = Math.max(0, totalLen - position);
    const toRead = Math.min(numFrames, available);
    for (let i = 0; i < toRead; i++) {
      const pos = position + i;
      if (pos < realLen) {
        target[i * 2] = this.left[pos] ?? 0;
        target[i * 2 + 1] = this.right[pos] ?? this.left[pos] ?? 0;
      } else {
        target[i * 2] = 0;
        target[i * 2 + 1] = 0;
      }
    }
    return toRead;
  }
}

export interface StretchTrack {
  filter: SimpleFilter;
  soundtouch: SoundTouch;
}

export function createStretchTrack(
  left: Float32Array,
  right: Float32Array,
  playbackRate: number,
  pitchSemitones: number,
  tailPadFrames = 16384
): StretchTrack {
  const soundtouch = new SoundTouch();
  soundtouch.tempo = clampPlaybackRate(playbackRate);
  soundtouch.pitchSemitones = clampPitchSemitones(pitchSemitones);
  const source = new SliceBufferSource(left, right, tailPadFrames);
  const filter = new SimpleFilter(source, soundtouch);
  return { filter, soundtouch };
}

function channels(buffer: AudioBuffer): { left: Float32Array; right: Float32Array } {
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  return { left, right };
}

export function createStretchTrackFromBuffer(
  buffer: AudioBuffer,
  playbackRate: number,
  pitchSemitones: number
): StretchTrack {
  const { left, right } = channels(buffer);
  return createStretchTrack(left, right, playbackRate, pitchSemitones);
}

export interface OfflineDualResult {
  voiceLeft: Float32Array;
  voiceRight: Float32Array;
  guitarLeft: Float32Array;
  guitarRight: Float32Array;
  numFrames: number;
}

/** Offline dual-track stretch used by tests and WAV export. Both tracks share tempo and pitch. */
export function processDualSoundTouchOffline(
  voice: AudioBuffer,
  guitar: AudioBuffer,
  playbackRate: number,
  pitchSemitones: number
): OfflineDualResult {
  const rate = clampPlaybackRate(playbackRate);
  const pitch = clampPitchSemitones(pitchSemitones);
  const v = createStretchTrackFromBuffer(voice, rate, pitch);
  const g = createStretchTrackFromBuffer(guitar, rate, pitch);
  const inputFrames = Math.max(voice.length, guitar.length);
  const expected = Math.max(1, Math.round(inputFrames / rate));
  const chunk = 4096;
  const vBuf = new Float32Array(chunk * 2);
  const gBuf = new Float32Array(chunk * 2);
  const vL: number[] = [];
  const vR: number[] = [];
  const gL: number[] = [];
  const gR: number[] = [];
  let total = 0;
  const maxOut = expected + chunk * 4;
  while (total < maxOut) {
    const vn = v.filter.extract(vBuf, chunk);
    const gn = g.filter.extract(gBuf, chunk);
    const n = Math.max(vn, gn);
    if (n === 0) break;
    for (let i = 0; i < n; i++) {
      vL.push(i < vn ? vBuf[i * 2] : 0);
      vR.push(i < vn ? vBuf[i * 2 + 1] : 0);
      gL.push(i < gn ? gBuf[i * 2] : 0);
      gR.push(i < gn ? gBuf[i * 2 + 1] : 0);
    }
    total += n;
  }
  const finalLen = Math.min(total, expected);
  const copy = (src: number[]) => Float32Array.from(src.slice(0, finalLen));
  return {
    voiceLeft: copy(vL),
    voiceRight: copy(vR),
    guitarLeft: copy(gL),
    guitarRight: copy(gR),
    numFrames: finalLen,
  };
}
