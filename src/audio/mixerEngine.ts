import type { GainEnvelope } from "./automation";
import { sampleGainAtTime } from "./automation";
import {
  clampPitchSemitones,
  clampPlaybackRate,
  createStretchTrackFromBuffer,
  needsSoundTouch,
  type StretchTrack,
} from "./soundtouchDual";

export interface MixerParams {
  voiceVolume: number;      // 0..1.5
  voiceMuted: boolean;
  guitarVolume: number;     // 0..1.5
  guitarMuted: boolean;
  guitarOffsetMs: number;   // -500..+500 ms
  playbackRate: number;     // 0.5..1.25
  pitchSemitones: number;   // -6..+6
  compareOriginal: boolean;
  loopEnabled: boolean;
  loopA: number | null;
  loopB: number | null;
}

/**
 * Sample-locked Web Audio dual-track playback engine (Voz + Guitarra + optional Original A/B).
 * Applies the guitar automation envelope in real time via GainNode.setValueCurveAtTime.
 */
export class DualTrackMixerEngine {
  private ctx: AudioContext | null = null;
  private voiceBuffer: AudioBuffer | null = null;
  private guitarBuffer: AudioBuffer | null = null;
  private originalBuffer: AudioBuffer | null = null;

  private voiceSrc: AudioBufferSourceNode | null = null;
  private guitarSrc: AudioBufferSourceNode | null = null;
  private originalSrc: AudioBufferSourceNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private voiceStretch: StretchTrack | null = null;
  private guitarStretch: StretchTrack | null = null;
  private stretchTrackSec = 0;

  private voiceGain: GainNode | null = null;
  private guitarUserGain: GainNode | null = null;
  private guitarAutoGain: GainNode | null = null;
  private originalGain: GainNode | null = null;

  private envelope: GainEnvelope | null = null;
  private params: MixerParams = {
    voiceVolume: 1,
    voiceMuted: false,
    guitarVolume: 1,
    guitarMuted: false,
    guitarOffsetMs: 0,
    playbackRate: 1,
    pitchSemitones: 0,
    compareOriginal: false,
    loopEnabled: false,
    loopA: null,
    loopB: null,
  };

  private playing = false;
  private startCtxTime = 0;
  private startOffsetSec = 0;
  private pausedAtSec = 0;
  private loopWatcherId: number | null = null;
  private onEndedCallback: (() => void) | null = null;
  private onLoopRestartCallback: (() => void) | null = null;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  getClockSnapshot(): {
    ctx: AudioContext | null;
    playing: boolean;
    rate: number;
    startCtxTime: number;
    startOffsetSec: number;
    trackTime: number;
  } {
    return {
      ctx: this.ctx,
      playing: this.playing,
      rate: this.params.playbackRate,
      startCtxTime: this.startCtxTime,
      startOffsetSec: this.startOffsetSec,
      trackTime: this.getCurrentTime(),
    };
  }

  getDuration(): number {
    return Math.max(
      this.voiceBuffer?.duration ?? 0,
      this.guitarBuffer?.duration ?? 0
    );
  }

  isPlaying(): boolean {
    return this.playing;
  }

  setCallbacks(callbacks: { onEnded?: () => void; onLoopRestart?: () => void }) {
    this.onEndedCallback = callbacks.onEnded ?? null;
    this.onLoopRestartCallback = callbacks.onLoopRestart ?? null;
  }

  setBuffers(voice: AudioBuffer | null, guitar: AudioBuffer | null, original: AudioBuffer | null) {
    this.stopSources();
    this.playing = false;
    this.pausedAtSec = 0;
    this.voiceBuffer = voice;
    this.guitarBuffer = guitar;
    this.originalBuffer = original;
  }

  setEnvelope(envelope: GainEnvelope | null) {
    this.envelope = envelope;
    if (this.playing) {
      this.rescheduleGuitarEnvelope();
    }
  }

  setParams(next: Partial<MixerParams>) {
    const prevRate = this.params.playbackRate;
    const prevPitch = this.params.pitchSemitones;
    const prevOffset = this.params.guitarOffsetMs;
    this.params = {
      ...this.params,
      ...next,
      playbackRate: clampPlaybackRate(next.playbackRate ?? this.params.playbackRate),
      pitchSemitones: clampPitchSemitones(next.pitchSemitones ?? this.params.pitchSemitones),
    };

    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (
      this.playing &&
      (this.params.playbackRate !== prevRate ||
        this.params.pitchSemitones !== prevPitch ||
        this.params.guitarOffsetMs !== prevOffset)
    ) {
      const pos = this.getCurrentTime();
      this.play(pos);
      return;
    }

    const useOrig = this.params.compareOriginal && Boolean(this.originalBuffer);
    const vGain = useOrig || this.params.voiceMuted ? 0 : this.params.voiceVolume;
    const gGain = useOrig || this.params.guitarMuted ? 0 : this.params.guitarVolume;
    const oGain = useOrig ? 1 : 0;

    if (this.voiceGain) this.voiceGain.gain.setTargetAtTime(vGain, now, 0.015);
    if (this.guitarUserGain) this.guitarUserGain.gain.setTargetAtTime(gGain, now, 0.015);
    if (this.originalGain) this.originalGain.gain.setTargetAtTime(oGain, now, 0.015);
  }

  getCurrentTime(): number {
    const dur = this.getDuration();
    if (!this.playing || !this.ctx) {
      return Math.max(0, Math.min(dur, this.pausedAtSec));
    }
    if (this.scriptNode) {
      return Math.max(0, Math.min(dur, this.stretchTrackSec));
    }
    const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime) * this.params.playbackRate;
    return Math.max(0, Math.min(dur, this.startOffsetSec + elapsed));
  }

  async play(fromSec?: number): Promise<void> {
    if (!this.voiceBuffer || !this.guitarBuffer) return;
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const dur = this.getDuration();
    let offset = fromSec !== undefined ? fromSec : this.pausedAtSec;
    if (offset >= dur - 0.05) offset = 0;
    offset = Math.max(0, Math.min(dur, offset));

    this.stopSources();

    if (needsSoundTouch(this.params.playbackRate, this.params.pitchSemitones)) {
      this.startSoundTouch(ctx, offset);
      return;
    }

    const rate = this.params.playbackRate;
    const startAt = ctx.currentTime + 0.03;

    const useOrig = this.params.compareOriginal && Boolean(this.originalBuffer);

    // Voice chain (always on)
    const vSrc = ctx.createBufferSource();
    vSrc.buffer = this.voiceBuffer;
    vSrc.playbackRate.value = rate;
    const vGain = ctx.createGain();
    vGain.gain.value = useOrig || this.params.voiceMuted ? 0 : this.params.voiceVolume;
    vSrc.connect(vGain);
    vGain.connect(ctx.destination);

    // Guitar chain (user volume * automated gain envelope)
    const gSrc = ctx.createBufferSource();
    gSrc.buffer = this.guitarBuffer;
    gSrc.playbackRate.value = rate;
    const gAuto = ctx.createGain();
    const gUser = ctx.createGain();
    gUser.gain.value = useOrig || this.params.guitarMuted ? 0 : this.params.guitarVolume;
    gSrc.connect(gAuto);
    gAuto.connect(gUser);
    gUser.connect(ctx.destination);

    // Optional original reference chain
    let oSrc: AudioBufferSourceNode | null = null;
    let oGain: GainNode | null = null;
    if (this.originalBuffer) {
      oSrc = ctx.createBufferSource();
      oSrc.buffer = this.originalBuffer;
      oSrc.playbackRate.value = rate;
      oGain = ctx.createGain();
      oGain.gain.value = useOrig ? 1 : 0;
      oSrc.connect(oGain);
      oGain.connect(ctx.destination);
    }

    this.voiceSrc = vSrc;
    this.guitarSrc = gSrc;
    this.originalSrc = oSrc;
    this.voiceGain = vGain;
    this.guitarAutoGain = gAuto;
    this.guitarUserGain = gUser;
    this.originalGain = oGain;

    this.startCtxTime = startAt;
    this.startOffsetSec = offset;
    this.playing = true;

    // Schedule sample-locked starts
    if (offset < this.voiceBuffer.duration) {
      vSrc.start(startAt, offset);
    }

    const gOffsetSec = offset - this.params.guitarOffsetMs / 1000;
    if (gOffsetSec >= 0) {
      if (gOffsetSec < this.guitarBuffer.duration) {
        gSrc.start(startAt, gOffsetSec);
      }
    } else {
      // Guitar delayed slightly relative to voice
      gSrc.start(startAt + (-gOffsetSec) / rate, 0);
    }

    if (oSrc && this.originalBuffer && offset < this.originalBuffer.duration) {
      oSrc.start(startAt, offset);
    }

    this.scheduleGuitarCurve(gAuto, startAt, offset, rate);
    this.startLoopWatcher();
  }


  private startSoundTouch(ctx: AudioContext, offset: number) {
    if (!this.voiceBuffer || !this.guitarBuffer) return;
    const rate = this.params.playbackRate;
    const pitch = this.params.pitchSemitones;
    const voice = createStretchTrackFromBuffer(this.voiceBuffer, rate, pitch);
    const guitar = createStretchTrackFromBuffer(this.guitarBuffer, rate, pitch);
    const sr = this.voiceBuffer.sampleRate;
    const startFrame = Math.max(0, Math.floor(offset * sr));
    voice.filter.sourcePosition = startFrame;
    const guitarOffsetFrames = Math.round((this.params.guitarOffsetMs / 1000) * this.guitarBuffer.sampleRate);
    guitar.filter.sourcePosition = Math.max(0, startFrame - guitarOffsetFrames);

    const bufferSize = 2048;
    const node = ctx.createScriptProcessor(bufferSize, 0, 2);
    const vInter = new Float32Array(bufferSize * 2);
    const gInter = new Float32Array(bufferSize * 2);
    this.voiceStretch = voice;
    this.guitarStretch = guitar;
    this.scriptNode = node;
    this.stretchTrackSec = offset;
    this.startCtxTime = ctx.currentTime;
    this.startOffsetSec = offset;
    this.playing = true;

    node.onaudioprocess = (event) => {
      const outL = event.outputBuffer.getChannelData(0);
      const outR = event.outputBuffer.getChannelData(1);
      if (!this.playing || !this.voiceStretch || !this.guitarStretch || !this.voiceBuffer) {
        outL.fill(0);
        outR.fill(0);
        return;
      }
      const vn = this.voiceStretch.filter.extract(vInter, bufferSize);
      const gn = this.guitarStretch.filter.extract(gInter, bufferSize);
      const n = Math.max(vn, gn);
      const useOrig = this.params.compareOriginal && Boolean(this.originalBuffer);
      const vGain = useOrig || this.params.voiceMuted ? 0 : this.params.voiceVolume;
      const gGain = useOrig || this.params.guitarMuted ? 0 : this.params.guitarVolume;
      const sourceSec = this.voiceStretch.filter.sourcePosition / sr;
      for (let i = 0; i < bufferSize; i++) {
        const vL = i < vn ? vInter[i * 2] : 0;
        const vR = i < vn ? vInter[i * 2 + 1] : 0;
        const gL = i < gn ? gInter[i * 2] : 0;
        const gR = i < gn ? gInter[i * 2 + 1] : 0;
        const t = Math.max(0, sourceSec - ((n - i) / sr) * rate);
        const auto = this.envelope ? sampleGainAtTime(this.envelope, t) : 1;
        outL[i] = vL * vGain + gL * auto * gGain;
        outR[i] = vR * vGain + gR * auto * gGain;
      }
      this.stretchTrackSec = Math.min(this.getDuration(), sourceSec);
      if (n === 0) {
        this.pausedAtSec = 0;
        this.playing = false;
        this.stopSources();
        this.onEndedCallback?.();
      }
    };
    node.connect(ctx.destination);
    this.startLoopWatcher();
  }

  pause() {
    if (!this.playing) return;
    this.pausedAtSec = this.getCurrentTime();
    this.playing = false;
    this.stopSources();
  }

  seek(timeSec: number) {
    const dur = this.getDuration();
    const clamped = Math.max(0, Math.min(dur, timeSec));
    this.pausedAtSec = clamped;
    if (this.playing) {
      void this.play(clamped);
    }
  }

  dispose() {
    this.stopSources();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private scheduleGuitarCurve(gAuto: GainNode, startAt: number, offsetSec: number, rate: number) {
    if (!this.envelope || this.envelope.samples.length < 2) {
      gAuto.gain.setValueAtTime(1, startAt);
      return;
    }

    const { samples, stepSec, duration } = this.envelope;
    const remainingAudioSec = Math.max(0.05, duration - offsetSec);
    const startIdx = Math.max(0, Math.min(samples.length - 2, Math.floor(offsetSec / stepSec)));
    const slice = samples.subarray(startIdx);
    const curveDurationCtxSec = Math.max(0.05, remainingAudioSec / rate);

    gAuto.gain.cancelScheduledValues(startAt);
    gAuto.gain.setValueAtTime(sampleGainAtTime(this.envelope, offsetSec), startAt);
    if (slice.length >= 2) {
      // Copy slice to a fresh Float32Array for setValueCurveAtTime compatibility
      const curve = new Float32Array(slice);
      gAuto.gain.setValueCurveAtTime(curve, startAt, curveDurationCtxSec);
    }
  }

  private rescheduleGuitarEnvelope() {
    if (!this.ctx || !this.guitarAutoGain || !this.playing) return;
    const now = this.ctx.currentTime + 0.01;
    const pos = this.getCurrentTime();
    this.scheduleGuitarCurve(this.guitarAutoGain, now, pos, this.params.playbackRate);
  }

  private startLoopWatcher() {
    this.stopLoopWatcher();
    this.loopWatcherId = window.setInterval(() => {
      if (!this.playing) return;
      const nowPos = this.getCurrentTime();
      const dur = this.getDuration();

      if (
        this.params.loopEnabled &&
        this.params.loopA !== null &&
        this.params.loopB !== null &&
        this.params.loopB > this.params.loopA + 0.1 &&
        nowPos >= this.params.loopB
      ) {
        this.onLoopRestartCallback?.();
        void this.play(this.params.loopA);
        return;
      }

      if (nowPos >= dur - 0.04) {
        this.pausedAtSec = 0;
        this.playing = false;
        this.stopSources();
        this.onEndedCallback?.();
      }
    }, 35);
  }

  private stopLoopWatcher() {
    if (this.loopWatcherId !== null) {
      window.clearInterval(this.loopWatcherId);
      this.loopWatcherId = null;
    }
  }

  private stopSources() {
    this.stopLoopWatcher();
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      try {
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    this.voiceStretch = null;
    this.guitarStretch = null;
    for (const src of [this.voiceSrc, this.guitarSrc, this.originalSrc]) {
      if (src) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // ignore already stopped
        }
      }
    }
    this.voiceSrc = null;
    this.guitarSrc = null;
    this.originalSrc = null;
  }
}
