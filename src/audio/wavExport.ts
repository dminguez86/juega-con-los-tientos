import type { AudioBufferLike } from "./vad";
import type { GainEnvelope } from "./automation";
import { sampleGainAtTime } from "./automation";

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
