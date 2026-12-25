import type { AudioBufferLike } from "./vad";
import type { GainEnvelope } from "./automation";
import { sampleGainAtTime } from "./automation";
import { clampPitchSemitones, clampPlaybackRate, createStretchTrack, needsSoundTouch } from "./soundtouchDual";

export interface WavExportOptions {
  voice: AudioBufferLike;
  guitar: AudioBufferLike;
  envelope: GainEnvelope;
  voiceVolume: number;
  guitarVolume: number;
  guitarOffsetMs: number;
  /** If true, exports only the automated guitar stem (for DAW import) */
  guitarOnly?: boolean;
  startSec?: number;
  endSec?: number;
  playbackRate?: number;
  pitchSemitones?: number;
  onProgress?: (pct: number) => void;
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Pure, memory-efficient 16-bit stereo PCM WAV renderer.
 * Renders directly in chunks without duplicating huge 70+ MB AudioBuffers in OfflineAudioContext.
 */
export async function renderMixToWavBytes(options: WavExportOptions): Promise<Uint8Array> {
  const {
    voice,
    guitar,
    envelope,
    voiceVolume,
    guitarVolume,
    guitarOffsetMs,
    guitarOnly = false,
    onProgress,
  } = options;

  const rate = clampPlaybackRate(options.playbackRate ?? 1);
  const pitch = clampPitchSemitones(options.pitchSemitones ?? 0);
  if (needsSoundTouch(rate, pitch)) {
    return renderProcessedMix(options, rate, pitch);
  }

  const sr = voice.sampleRate;
  const maxDuration = Math.max(voice.length / sr, guitar.length / guitar.sampleRate);
  const startSec = Math.max(0, options.startSec ?? 0);
  const endSec = Math.min(maxDuration, options.endSec ?? maxDuration);
  const totalFrames = Math.max(1, Math.floor((endSec - startSec) * sr));

  const numChannels = 2;
  const bytesPerSample = 2;
  const dataByteLength = totalFrames * numChannels * bytesPerSample;
  const out = new Uint8Array(44 + dataByteLength);
  const view = new DataView(out.buffer);

  // RIFF / WAVE header
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(view, 36, "data");
  view.setUint32(40, dataByteLength, true);

  const vL = voice.getChannelData(0);
  const vR = voice.numberOfChannels > 1 ? voice.getChannelData(1) : vL;
  const gL = guitar.getChannelData(0);
  const gR = guitar.numberOfChannels > 1 ? guitar.getChannelData(1) : gL;
  const gSrRatio = guitar.sampleRate / sr;
  const gOffsetFrames = Math.round((guitarOffsetMs / 1000) * guitar.sampleRate);
  const startFrame = Math.floor(startSec * sr);

  const CHUNK_FRAMES = 48000; // 1 second chunks at 48 kHz
  let writePos = 44;

  for (let frame = 0; frame < totalFrames; frame += CHUNK_FRAMES) {
    const chunkEnd = Math.min(totalFrames, frame + CHUNK_FRAMES);
    for (let i = frame; i < chunkEnd; i++) {
      const absFrame = startFrame + i;
      const t = absFrame / sr;
      const autoGain = sampleGainAtTime(envelope, t) * guitarVolume;

      let sL = 0;
      let sR = 0;

      if (!guitarOnly && absFrame >= 0 && absFrame < voice.length) {
        sL += vL[absFrame] * voiceVolume;
        sR += vR[absFrame] * voiceVolume;
      }

      const gIdx = Math.round(absFrame * gSrRatio) - gOffsetFrames;
      if (gIdx >= 0 && gIdx < guitar.length) {
        sL += gL[gIdx] * autoGain;
        sR += gR[gIdx] * autoGain;
      }

      // Soft clamp to [-1, 1]
      const cL = Math.max(-1, Math.min(1, sL));
      const cR = Math.max(-1, Math.min(1, sR));

      view.setInt16(writePos, cL < 0 ? cL * 0x8000 : cL * 0x7fff, true);
      view.setInt16(writePos + 2, cR < 0 ? cR * 0x8000 : cR * 0x7fff, true);
      writePos += 4;
    }

    if (onProgress) {
      onProgress(Math.round((chunkEnd / totalFrames) * 100));
    }
    // Yield to browser UI thread between chunks
    if (chunkEnd < totalFrames) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return out;
}


function stretchChannels(buffer: AudioBufferLike, rate: number, pitch: number): { left: Float32Array; right: Float32Array } {
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const track = createStretchTrack(left, right, rate, pitch);
  const expected = Math.max(1, Math.round(left.length / rate));
  const chunk = 4096;
  const buf = new Float32Array(chunk * 2);
  const outL = new Float32Array(expected);
  const outR = new Float32Array(expected);
  let written = 0;
  let guard = 0;
  while (written < expected && guard++ < 20000) {
    const n = track.filter.extract(buf, chunk);
    if (n === 0) break;
    const take = Math.min(n, expected - written);
    for (let i = 0; i < take; i++) {
      outL[written + i] = buf[i * 2];
      outR[written + i] = buf[i * 2 + 1];
    }
    written += take;
  }
  return { left: outL, right: outR };
}

async function renderProcessedMix(
  options: WavExportOptions,
  rate: number,
  pitch: number
): Promise<Uint8Array> {
  const voice = stretchChannels(options.voice, rate, pitch);
  const guitar = stretchChannels(options.guitar, rate, pitch);
  const sr = options.voice.sampleRate;
  const voiceLike: AudioBufferLike = {
    sampleRate: sr,
    length: voice.left.length,
    numberOfChannels: 2,
    duration: voice.left.length / sr,
    getChannelData: (c: number) => (c === 0 ? voice.left : voice.right),
  };
  const guitarLike: AudioBufferLike = {
    sampleRate: sr,
    length: guitar.left.length,
    numberOfChannels: 2,
    duration: guitar.left.length / sr,
    getChannelData: (c: number) => (c === 0 ? guitar.left : guitar.right),
  };
  const startSec = (options.startSec ?? 0) / rate;
  const endSec = options.endSec === undefined ? undefined : options.endSec / rate;
  return renderMixToWavBytes({
    ...options,
    envelope: { ...options.envelope, stepSec: options.envelope.stepSec / rate, duration: options.envelope.duration / rate },
    voice: voiceLike,
    guitar: guitarLike,
    startSec,
    endSec,
    guitarOffsetMs: options.guitarOffsetMs / rate,
    playbackRate: 1,
    pitchSemitones: 0,
  });
}

export function triggerWavDownload(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
