import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CompasRollingEvaluator,
  DEFAULT_MIC_LATENCY_MS,
  MicCompasMonitor,
  phaseOfOnset,
  type CompasStatus,
  type CompasStrictness,
} from "./audio/compasMonitor";
import {
  Guitar,
  Sliders,
  ChevronDown,
  ChevronUp,
  Download,
  Volume2,
  VolumeX,
  Repeat,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import {
  computeRmsEnvelopeDb,
  DEFAULT_VAD_OPTIONS,
  detectVocalSegmentsFromRms,
  extractWaveformPeaks,
  type VadOptions,
} from "./audio/vad";
import {
  computeGainEnvelope,
  DEFAULT_AUTOMATION_CONFIG,
  DIFFICULTY_PRESETS,
  generateRandomSeed,
  getLiveGameStatus,
  type AutomationConfig,
  type AutomationMode,
  type DifficultyPresetId,
  type SilenceBehavior,
  type TimelineBlock,
} from "./audio/automation";
import { DualTrackMixerEngine } from "./audio/mixerEngine";
import { renderMixToWavBytes, triggerWavDownload } from "./audio/wavExport";
import { DualWaveform } from "./components/DualWaveform";
import { GameHud } from "./components/GameHud";
import { TientosCompas } from "./components/TientosCompas";
import {
  bpmFromTaps,
  clampBpm,
  DEFAULT_TIENTOS_BPM,
  fitTapSync,
  formatBpm,
  getBeatState,
  TientosClaqueta,
  type AccentMode,
  type BeatState,
  type ClaquetaTimbre,
  type MetronomeMode,
} from "./audio/metronome";
import {
  findNearestBeatIndex,
  getBeatStateFromMap,
  scaleBeatGrid,
  sectionIndexAtTime,
  type BeatGridScale,
  type BeatMap,
} from "./audio/beatTracker";
import { DEFAULT_TIENTOS_BEAT_MAP, METRONOME_STOP_SEC } from "./audio/defaultTientosBeatMap";

interface LoadedTrack {
  name: string;
  buffer: AudioBuffer;
  peaks: Float32Array;
}

function formatSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "--:--";
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

export function App() {
  const engineRef = useRef<DualTrackMixerEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new DualTrackMixerEngine();
  }

  // Tracks
  const [voiceTrack, setVoiceTrack] = useState<LoadedTrack | null>(null);
  const [guitarTrack, setGuitarTrack] = useState<LoadedTrack | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingDefaults, setLoadingDefaults] = useState<boolean>(true);
  const defaultLoadGen = useRef(0);

  // Cached vocal RMS for instant VAD slider updates
  const [voiceRmsCache, setVoiceRmsCache] = useState<{
    rmsDb: Float32Array;
    hopSec: number;
    duration: number;
  } | null>(null);

  // VAD & Automation config (fresh random seed on every page load!)
  const [vadOptions, setVadOptions] = useState<VadOptions>(DEFAULT_VAD_OPTIONS);
  const [autoConfig, setAutoConfig] = useState<AutomationConfig>(() => ({
    ...DEFAULT_AUTOMATION_CONFIG,
    seed: generateRandomSeed(),
  }));
  const [activePreset, setActivePreset] = useState<DifficultyPresetId | null>("normal");
  const [roundNumber, setRoundNumber] = useState<number>(1);
  const [surpriseMode, setSurpriseMode] = useState<boolean>(false);
  const [rerollOnLoop, setRerollOnLoop] = useState<boolean>(true);
  const [overrides, setOverrides] = useState<Record<string, "on" | "off">>({});

  // Playback & Mixer state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [voiceVolume, setVoiceVolume] = useState<number>(1);
  const [voiceMuted, setVoiceMuted] = useState<boolean>(false);
  const [guitarVolume, setGuitarVolume] = useState<number>(1);
  const [guitarMuted, setGuitarMuted] = useState<boolean>(false);
  const [guitarOffsetMs, setGuitarOffsetMs] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [pitchSemitones, setPitchSemitones] = useState<number>(0);
  const [micOn, setMicOn] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [compasStatus, setCompasStatus] = useState<CompasStatus>("listening");
  const [micLevel, setMicLevel] = useState(0);
  const [micLatencyMs, setMicLatencyMs] = useState(DEFAULT_MIC_LATENCY_MS);
  const [compasStrictness, setCompasStrictness] = useState<CompasStrictness>("normal");
  const micMonitorRef = useRef<MicCompasMonitor | null>(null);
  const compasEvalRef = useRef(new CompasRollingEvaluator());

  // A-B Loop
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);

  // Collapsible settings & WAV export
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [exportGuitarOnly, setExportGuitarOnly] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);

  // Tientos claqueta (1 · 2 · 3 · 4) — Auto beat tracker + Fixed BPM fallback
  const claquetaRef = useRef<TientosClaqueta | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const tapTrackTimesRef = useRef<number[]>([]);
  const [tapSyncCount, setTapSyncCount] = useState<number>(0);
  const [tapSyncNotice, setTapSyncNotice] = useState<string | null>(null);
  const [metroMode, setMetroMode] = useState<MetronomeMode>("auto");
  const [beatMap, setBeatMap] = useState<BeatMap | null>(null);
  const [analyzingBeats, setAnalyzingBeats] = useState<boolean>(false);
  const [beatGridScale, setBeatGridScale] = useState<BeatGridScale>(1);
  const [downbeatIndex, setDownbeatIndex] = useState<number>(1);
  const [sectionDownbeats, setSectionDownbeats] = useState<number[]>([1]);
  const [fineOffsetSec, setFineOffsetSec] = useState<number>(0);
  const [metroBpm, setMetroBpm] = useState<number>(DEFAULT_TIENTOS_BPM);
  const [metroPhase, setMetroPhase] = useState<number>(0);
  const [metroSound, setMetroSound] = useState<boolean>(true);
  const [metroPreview, setMetroPreview] = useState<boolean>(false);
  const [metroVolume, setMetroVolume] = useState<number>(0.7);
  const [metroAccent, setMetroAccent] = useState<AccentMode>("one");
  const [metroTimbre, setMetroTimbre] = useState<ClaquetaTimbre>("claqueta");
  const [previewBeat, setPreviewBeat] = useState<BeatState | null>(null);

  const hasTracks = Boolean(voiceTrack && guitarTrack);
  const duration = useMemo(() => {
    return Math.max(voiceTrack?.buffer.duration ?? 0, guitarTrack?.buffer.duration ?? 0);
  }, [voiceTrack, guitarTrack]);

  const durationDiff = useMemo(() => {
    if (!voiceTrack || !guitarTrack) return 0;
    return Math.abs(voiceTrack.buffer.duration - guitarTrack.buffer.duration);
  }, [voiceTrack, guitarTrack]);

  // VAD detection
  const vadResult = useMemo(() => {
    if (!voiceRmsCache) {
      return { segments: [], rmsDb: new Float32Array(0), hopSec: 0.02, duration: 0, activeSeconds: 0 };
    }
    return detectVocalSegmentsFromRms(
      voiceRmsCache.rmsDb,
      voiceRmsCache.hopSec,
      voiceRmsCache.duration,
      vadOptions
    );
  }, [voiceRmsCache, vadOptions]);

  // Gain automation envelope
  const envelope = useMemo(() => {
    if (!hasTracks || duration <= 0) return null;
    return computeGainEnvelope(vadResult.segments, duration, autoConfig, overrides);
  }, [hasTracks, duration, vadResult.segments, autoConfig, overrides]);

  // Automatically analyze beat map whenever Guitar track (or Original) loads
  const beatSourceBuffer = guitarTrack?.buffer ?? null;
  useEffect(() => {
    if (!beatSourceBuffer) {
      setBeatMap(null);
      setAnalyzingBeats(false);
      return;
    }
    const map = structuredClone(DEFAULT_TIENTOS_BEAT_MAP);
    setBeatMap(map);
    setBeatGridScale(1);
    setDownbeatIndex(1);
    setSectionDownbeats(map.sections?.map((section) => section.downbeatIndex) ?? [1]);
    setFineOffsetSec(0);
    if (map.beats.length >= 2) {
      setMetroBpm(clampBpm(map.medianBpm));
      setMetroMode("auto");
    }
    setAnalyzingBeats(false);
  }, [beatSourceBuffer]);

  const scaledBeats = useMemo(() => {
    if (!beatMap || beatMap.beats.length < 2) return [];
    return scaleBeatGrid(beatMap.beats, beatGridScale);
  }, [beatMap, beatGridScale]);

  const scaledSections = useMemo(() => {
    const sections = beatMap?.sections ?? [];
    if (sections.length === 0 || scaledBeats.length < 2) return [];
    return sections.map((section, index) => {
      let beatStartIndex = scaledBeats.findIndex((t) => t >= section.startSec - 1e-3);
      if (beatStartIndex < 0) beatStartIndex = scaledBeats.length;
      const nextStart = index + 1 < sections.length ? sections[index + 1].startSec : Number.POSITIVE_INFINITY;
      let beatEndIndex = scaledBeats.findIndex((t) => t >= nextStart - 1e-3);
      if (beatEndIndex < 0) beatEndIndex = scaledBeats.length;
      const downbeatIndex =
        sectionDownbeats[index] ??
        (index === 0 ? 1 : beatStartIndex);
      return { ...section, index, beatStartIndex, beatEndIndex, downbeatIndex };
    });
  }, [beatMap, scaledBeats, sectionDownbeats]);


  const compasLiveRef = useRef({
    beats: [] as number[],
    rate: 1,
    playing: false,
    latencyMs: DEFAULT_MIC_LATENCY_MS,
    strictness: "normal" as CompasStrictness,
  });
  compasLiveRef.current = {
    beats: scaledBeats.map((b) => b + fineOffsetSec),
    rate: playbackRate,
    playing: isPlaying,
    latencyMs: micLatencyMs,
    strictness: compasStrictness,
  };

  useEffect(() => {
    if (!micOn) {
      micMonitorRef.current?.stop();
      micMonitorRef.current = null;
      compasEvalRef.current.reset();
      setCompasStatus("listening");
      setMicLevel(0);
      return;
    }
    const monitor = new MicCompasMonitor();
    micMonitorRef.current = monitor;
    let cancelled = false;
    void monitor
      .start(() => {
        const live = compasLiveRef.current;
        if (!live.playing) return;
        const songTime = engineRef.current?.getCurrentTime() ?? 0;
        const phase = phaseOfOnset(songTime, live.beats);
        if (!phase) return;
        compasEvalRef.current.addHit(performance.now(), phase.angle);
        setCompasStatus(compasEvalRef.current.status(performance.now(), live.strictness));
      }, (level) => {
        if (!cancelled) setMicLevel(level);
      })
      .then(() => {
        if (cancelled) monitor.stop();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setMicError(err instanceof Error ? err.message : "No se ha podido usar el micrófono.");
        setMicOn(false);
      });
    const timer = window.setInterval(() => {
      if (!compasLiveRef.current.playing) {
        setCompasStatus("listening");
        return;
      }
      setCompasStatus(compasEvalRef.current.status(performance.now(), compasLiveRef.current.strictness));
    }, 250);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      monitor.stop();
      if (micMonitorRef.current === monitor) micMonitorRef.current = null;
    };
  }, [micOn]);

  useEffect(() => {
    if (!isPlaying) {
      compasEvalRef.current.reset();
      setCompasStatus("listening");
    }
  }, [isPlaying]);

  // Sync buffers to engine
  useEffect(() => {
    const engine = engineRef.current!;
    engine.setBuffers(
      voiceTrack?.buffer ?? null,
      guitarTrack?.buffer ?? null,
      null
    );
    setIsPlaying(false);
    setCurrentTime(0);
    setLoopA(null);
    setLoopB(null);
    setLoopEnabled(false);
  }, [voiceTrack, guitarTrack]);

  // Sync envelope to engine
  useEffect(() => {
    engineRef.current!.setEnvelope(envelope);
  }, [envelope]);

  // Sync mixer params to engine
  useEffect(() => {
    engineRef.current!.setParams({
      voiceVolume,
      voiceMuted,
      guitarVolume,
      guitarMuted,
      guitarOffsetMs,
      playbackRate,
      pitchSemitones,
      compareOriginal: false,
      loopEnabled,
      loopA,
      loopB,
    });
  }, [
    voiceVolume,
    voiceMuted,
    guitarVolume,
    guitarMuted,
    guitarOffsetMs,
    playbackRate,
    pitchSemitones,
    loopEnabled,
    loopA,
    loopB,
  ]);

  // New round generator
  const handleNewRound = useCallback(() => {
    setOverrides({});
    setAutoConfig((prev) => ({
      ...prev,
      mode: prev.mode === "overlap_interval" ? "overlap_interval" : prev.mode,
      seed: generateRandomSeed(),
    }));
    setRoundNumber((n) => n + 1);
  }, []);

  // Engine callbacks
  useEffect(() => {
    engineRef.current!.setCallbacks({
      onEnded: () => {
        setIsPlaying(false);
        setCurrentTime(0);
        if (rerollOnLoop && autoConfig.mode === "overlap_interval" && autoConfig.randomized) {
          handleNewRound();
        }
      },
      onLoopRestart: () => {
        if (rerollOnLoop && autoConfig.mode === "overlap_interval" && autoConfig.randomized) {
          handleNewRound();
        }
      },
    });
  }, [rerollOnLoop, autoConfig.mode, autoConfig.randomized, handleNewRound]);

  // Animation loop for smooth 60fps HUD & playhead
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const eng = engineRef.current!;
      if (eng.isPlaying()) {
        setCurrentTime(eng.getCurrentTime());
      }
      const preview = claquetaRef.current?.getPreviewBeat() ?? null;
      setPreviewBeat((prev) => {
        if (!preview && !prev) return prev;
        if (preview && prev && preview.beat === prev.beat && preview.beatIndex === prev.beatIndex) return prev;
        return preview;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Claqueta scheduler shares the song AudioContext clock
  useEffect(() => {
    const claqueta = new TientosClaqueta(() => engineRef.current!.getClockSnapshot());
    claquetaRef.current = claqueta;
    claqueta.start();
    return () => {
      claqueta.stop();
      claquetaRef.current = null;
    };
  }, []);

  useEffect(() => {
    claquetaRef.current?.setSettings({
      mode: metroMode,
      bpm: metroBpm,
      phaseOffsetSec: metroPhase,
      beatTimes: scaledBeats,
      downbeatIndex,
      sections: scaledSections,
      sectionDownbeats,
      fineOffsetSec,
      soundEnabled: metroSound,
      previewEnabled: metroPreview && !isPlaying,
      volume: metroVolume,
      accent: metroAccent,
      timbre: metroTimbre,
      stopAtSec: METRONOME_STOP_SEC,
    });
  }, [
    metroMode,
    metroBpm,
    metroPhase,
    scaledBeats,
    downbeatIndex,
    scaledSections,
    sectionDownbeats,
    fineOffsetSec,
    metroSound,
    metroPreview,
    metroVolume,
    metroAccent,
    metroTimbre,
    isPlaying,
  ]);

  useEffect(() => {
    if (isPlaying && metroPreview) setMetroPreview(false);
  }, [isPlaying, metroPreview]);

  // Dispose AudioContext on unmount
  useEffect(() => {
    return () => engineRef.current?.dispose();
  }, []);

  // Live HUD status
  const liveHud = useMemo(() => {
    if (!envelope) {
      return {
        status: "active" as const,
        gain: 1,
        currentBlock: null,
        completedSoloChallenges: 0,
        soloSecondsSoFar: 0,
      };
    }
    return getLiveGameStatus(envelope, currentTime, autoConfig.floorGain);
  }, [envelope, currentTime, autoConfig.floorGain]);

  const loadDefaultTientos = useCallback(async () => {
    const gen = ++defaultLoadGen.current;
    setLoadError(null);
    setLoadingDefaults(true);
    try {
      const ctx = engineRef.current!.ensureContext();
      const [voiceRes, guitarRes] = await Promise.all([
        fetch("/audio/tientos-voz.mp3"),
        fetch("/audio/tientos-guitarra.mp3"),
      ]);
      if (!voiceRes.ok || !guitarRes.ok) {
        throw new Error("No se pudieron descargar las pistas de Tientos por defecto.");
      }
      const [voiceBuf, guitarBuf] = await Promise.all([
        voiceRes.arrayBuffer(),
        guitarRes.arrayBuffer(),
      ]);
      const [voiceDecoded, guitarDecoded] = await Promise.all([
        ctx.decodeAudioData(voiceBuf),
        ctx.decodeAudioData(guitarBuf),
      ]);
      if (gen !== defaultLoadGen.current) return;
      const rms = computeRmsEnvelopeDb(voiceDecoded);
      setVoiceRmsCache(rms);
      setVoiceTrack({
        name: "Tientos - Voz",
        buffer: voiceDecoded,
        peaks: extractWaveformPeaks(voiceDecoded, 4000),
      });
      setGuitarTrack({
        name: "Tientos - Guitarra",
        buffer: guitarDecoded,
        peaks: extractWaveformPeaks(guitarDecoded, 4000),
      });
      setOverrides({});
      setAutoConfig((p) => ({ ...p, seed: generateRandomSeed() }));
      setRoundNumber(1);
    } catch (err) {
      if (gen !== defaultLoadGen.current) return;
      console.error(err);
      setLoadError("No se pudieron cargar las pistas de Tientos por defecto.");
    } finally {
      if (gen === defaultLoadGen.current) setLoadingDefaults(false);
    }
  }, []);

  useEffect(() => {
    void loadDefaultTientos();
  }, [loadDefaultTientos]);

  const handleTogglePlay = useCallback(() => {
    if (!hasTracks) return;
    const eng = engineRef.current!;
    if (eng.isPlaying()) {
      eng.pause();
      setIsPlaying(false);
    } else {
      void eng.play();
      setIsPlaying(true);
    }
  }, [hasTracks]);

  const handleSeek = useCallback((t: number) => {
    engineRef.current!.seek(t);
    setCurrentTime(t);
  }, []);

  const handleSelectPreset = (id: DifficultyPresetId) => {
    const preset = DIFFICULTY_PRESETS[id];
    setActivePreset(id);
    setSurpriseMode(preset.surpriseMode);
    setOverrides({});
    setAutoConfig((prev) => ({
      ...prev,
      mode: "overlap_interval",
      randomized: true,
      independentIntervals: false,
      intervalSec: preset.intervalSec,
      intervalOffSec: preset.intervalSec,
      fluctuationSec: preset.fluctuationSec,
      fadeInMs: preset.fadeInMs,
      fadeOutMs: preset.fadeOutMs,
      floorGain: preset.floorGain,
      seed: generateRandomSeed(),
    }));
    setRoundNumber((n) => n + 1);
  };

  const handleToggleBlockOverride = (blk: TimelineBlock) => {
    setOverrides((prev) => {
      const next = { ...prev };
      const flipped: "on" | "off" = blk.effectiveState === "on" ? "off" : "on";
      if (flipped === blk.autoState) {
        delete next[blk.id];
      } else {
        next[blk.id] = flipped;
      }
      return next;
    });
  };


  const handleTapTempo = useCallback(() => {
    const eng = engineRef.current!;
    if (eng.isPlaying()) {
      // 4-tap live "Marcar 1-2-3-4" using exact track timestamps + linear regression
      const t = eng.getCurrentTime();
      const taps = tapTrackTimesRef.current;
      if (taps.length > 0 && (t - taps[taps.length - 1] > 2.5 || t <= taps[taps.length - 1])) {
        tapTrackTimesRef.current = [t];
        setTapSyncCount(1);
        setTapSyncNotice(null);
        return;
      }
      taps.push(t);
      if (taps.length < 4) {
        setTapSyncCount(taps.length);
        setTapSyncNotice(null);
        return;
      }
      const fit = fitTapSync(taps.slice(-4));
      tapTrackTimesRef.current = [];
      setTapSyncCount(0);
      if (fit) {
        if (metroMode === "auto" && scaledSections.length > 1 && scaledBeats.length >= 2) {
          const firstTap = taps[taps.length - 4] ?? taps[0];
          const nearest = findNearestBeatIndex(scaledBeats, firstTap, fineOffsetSec);
          const sec = sectionIndexAtTime(scaledSections, firstTap);
          setSectionDownbeats((prev) => {
            const next = scaledSections.map((section, index) => prev[index] ?? section.downbeatIndex);
            next[sec] = nearest;
            return next;
          });
          if (sec === 0) setDownbeatIndex(((nearest % 4) + 4) % 4);
          setTapSyncNotice("El 1 de este tramo queda marcado");
          window.setTimeout(() => setTapSyncNotice(null), 4000);
        } else {
          setMetroBpm(fit.bpm);
          setMetroPhase(fit.phaseOffsetSec);
          setMetroMode("fixed");
        setTapSyncNotice(`✓ Compás fijado a ${formatBpm(fit.bpm)} BPM`);
          window.setTimeout(() => setTapSyncNotice(null), 4000);
        }
      }
      return;
    }

    // While paused: classic wall-clock Tap Tempo
    const now = performance.now();
    const taps = tapTimesRef.current;
    if (taps.length > 0 && now - taps[taps.length - 1] > 2500) {
      tapTimesRef.current = [now];
      return;
    }
    taps.push(now);
    if (taps.length > 8) taps.shift();
    const bpm = bpmFromTaps(taps);
    if (bpm !== null) {
      setMetroBpm(bpm);
      setMetroMode("fixed");
    }
  }, [metroMode, scaledSections, scaledBeats, fineOffsetSec]);

  const handleShiftBeat = useCallback((delta: -1 | 1) => {
    if (metroMode === "auto" && scaledBeats.length >= 2) {
      const t = engineRef.current!.getCurrentTime();
      const sec = sectionIndexAtTime(scaledSections, t);
      if (scaledSections.length > 1) {
        setSectionDownbeats((prev) => {
          const next = scaledSections.map((section, index) => prev[index] ?? section.downbeatIndex);
          const current = prev[sec] ?? scaledSections[sec]?.downbeatIndex ?? 0;
          next[sec] = current - delta;
          return next;
        });
        if (sec === 0) setDownbeatIndex((prev) => prev - delta);
      } else {
        setDownbeatIndex((prev) => ((prev - delta) % 4 + 4) % 4);
      }
    } else {
      const beatDur = 60 / Math.max(1, metroBpm);
      setMetroPhase((prev) => prev - delta * beatDur);
    }
  }, [metroMode, scaledBeats.length, metroBpm, scaledSections]);

  const handleFixOne = useCallback(() => {
    const t = engineRef.current!.getCurrentTime();
    if (metroMode === "auto" && scaledBeats.length >= 2) {
      const nearest = findNearestBeatIndex(scaledBeats, t, fineOffsetSec);
      const sec = sectionIndexAtTime(scaledSections, t);
      if (scaledSections.length > 1) {
        setSectionDownbeats((prev) => {
          const next = scaledSections.map((section, index) => prev[index] ?? section.downbeatIndex);
          next[sec] = nearest;
          return next;
        });
      }
      if (scaledSections.length <= 1 || sec === 0) {
        setDownbeatIndex(((nearest % 4) + 4) % 4);
      }
    } else {
      setMetroPhase(t);
    }
  }, [metroMode, scaledBeats, fineOffsetSec, scaledSections]);

  const songBeatInfo = useMemo(() => {
    if (metroMode === "auto" && scaledBeats.length >= 2) {
      return getBeatStateFromMap(
        currentTime,
        scaledBeats,
        downbeatIndex,
        fineOffsetSec,
        scaledSections,
        sectionDownbeats
      );
    }
    return { ...getBeatState(currentTime, metroBpm, metroPhase), localBpm: metroBpm };
  }, [
    metroMode,
    scaledBeats,
    downbeatIndex,
    fineOffsetSec,
    currentTime,
    metroBpm,
    metroPhase,
    scaledSections,
    sectionDownbeats,
  ]);

  const displayedBeat =
    previewBeat && !isPlaying
      ? previewBeat
      : currentTime >= METRONOME_STOP_SEC
        ? { ...songBeatInfo, idle: true }
        : songBeatInfo;
  const activeSectionIndex = sectionIndexAtTime(scaledSections, currentTime);
  const activeSection = scaledSections[activeSectionIndex];
  const liveLocalBpm =
    metroMode === "auto" && scaledSections.length > 1 && activeSection
      ? Math.round(activeSection.medianBpm * beatGridScale * 10) / 10
      : songBeatInfo.localBpm;

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key.toLowerCase() === "n" && hasTracks) {
        e.preventDefault();
        handleNewRound();
      } else if (e.key.toLowerCase() === "s" && hasTracks) {
        e.preventDefault();
        setSurpriseMode((v) => !v);
      } else if (e.key.toLowerCase() === "a" && hasTracks) {
        setLoopA(currentTime);
        if (loopB !== null && currentTime >= loopB) setLoopB(null);
      } else if (e.key.toLowerCase() === "b" && hasTracks) {
        if (loopA === null) setLoopA(0);
        if (currentTime > (loopA ?? 0) + 0.2) {
          setLoopB(currentTime);
          setLoopEnabled(true);
        }
      } else if (e.key.toLowerCase() === "l" && loopA !== null && loopB !== null) {
        setLoopEnabled((v) => !v);
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        setMetroSound((v) => !v);
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        handleTapTempo();
      } else if (e.key === "1") {
        e.preventDefault();
        handleFixOne();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTogglePlay, handleNewRound, hasTracks, currentTime, loopA, loopB, handleTapTempo, handleFixOne]);

  // Export WAV
  const handleExportWav = async () => {
    if (!voiceTrack || !guitarTrack || !envelope || exportProgress !== null) return;
    setExportProgress(1);
    try {
      const useLoop = loopEnabled && loopA !== null && loopB !== null && loopB > loopA + 0.1;
      const bytes = await renderMixToWavBytes({
        voice: voiceTrack.buffer,
        guitar: guitarTrack.buffer,
        envelope,
        voiceVolume: voiceMuted ? 0 : voiceVolume,
        guitarVolume: guitarMuted ? 0 : guitarVolume,
        guitarOffsetMs,
        playbackRate,
        pitchSemitones,
        guitarOnly: exportGuitarOnly,
        startSec: useLoop ? loopA! : 0,
        endSec: useLoop ? loopB! : duration,
        onProgress: (pct) => setExportProgress(pct),
      });
      const suffix = exportGuitarOnly ? "solo-guitarra" : "mezcla";
      const tag = useLoop ? "_bucle" : "";
      triggerWavDownload(bytes, `juega-con-los-tientos_partida${roundNumber}_${suffix}${tag}.wav`);
    } finally {
      setTimeout(() => setExportProgress(null), 500);
    }
  };

  return (
    <div className="tablao-shell pb-14">
      {/* Studio Stage Header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#0e0908]/80 border-b border-[rgba(245,199,104,0.14)]">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 via-orange-500 to-red-600 flex items-center justify-center shadow-[0_0_20px_rgba(245,158,11,0.35)]">
              <Guitar className="w-5 h-5 text-zinc-950" />
            </div>
            <div>
              <h1 className="font-display title-shimmer text-2xl sm:text-3xl leading-tight">
                Juega con los tientos
              </h1>
              <p className="text-[12px] sm:text-sm text-[#b8a596] mt-0.5">
                El cante no para. La guitarra entra y sale al azar: cuando se va, ¡tocas tú!
              </p>
            </div>
          </div>

        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pt-5 space-y-5">
        {loadingDefaults && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-2.5 text-xs font-semibold text-amber-100">
            Cargando pistas de Tientos por defecto...
          </div>
        )}

        {loadError && (
          <div className="rounded-xl bg-red-950/60 border border-red-500/50 px-4 py-3 text-xs text-red-200 flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={() => void loadDefaultTientos()}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-500/20 hover:bg-red-500/30 border border-red-400/50 text-red-100 transition cursor-pointer"
            >
              Reintentar carga
            </button>
          </div>
        )}

        {/* Sync Mismatch Warning */}
        {hasTracks && durationDiff > 0.5 && (
          <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            La duración de Voz ({formatSec(voiceTrack!.buffer.duration)}) y Guitarra (
            {formatSec(guitarTrack!.buffer.duration)}) difiere en {durationDiff.toFixed(1)} s. Puedes ajustar la sincronía en «Ajustes avanzados».
          </div>
        )}

        {/* Hero Musical Game HUD */}
        <GameHud
          hasTracks={hasTracks}
          isPlaying={isPlaying}
          roundNumber={roundNumber}
          liveStatus={liveHud.status}
          liveGain={liveHud.gain}
          completedSoloChallenges={liveHud.completedSoloChallenges}
          totalSoloChallenges={envelope?.soloChallengeCount ?? 0}
          soloSecondsSoFar={liveHud.soloSecondsSoFar}
          activePreset={activePreset}
          onTogglePlay={handleTogglePlay}
          onNewRound={handleNewRound}
          onSelectPreset={handleSelectPreset}
          currentTime={currentTime}
          duration={duration}
          onSeek={handleSeek}
          compas={
            <TientosCompas
              mode={metroMode}
              analyzingBeats={analyzingBeats}
              beatMap={beatMap}
              beatGridScale={beatGridScale}
              liveLocalBpm={liveLocalBpm}
              tempoChangeCount={Math.max(0, scaledSections.length - 1)}
              activeSectionIndex={activeSectionIndex}
              beatState={displayedBeat}
              bpm={metroBpm}
              playbackRate={playbackRate}
              soundEnabled={metroSound}
              previewEnabled={metroPreview}
              volume={metroVolume}
              accent={metroAccent}
              timbre={metroTimbre}
              phaseOffsetSec={metroPhase}
              fineOffsetSec={fineOffsetSec}
              canAlign={hasTracks}
              tapSyncCount={tapSyncCount}
              tapSyncNotice={tapSyncNotice}
              onModeChange={setMetroMode}
              onScaleChange={(sc) => {
                setBeatGridScale(sc);
                setDownbeatIndex(1);
                setSectionDownbeats([]);
              }}
              onToggleSound={() => setMetroSound((v) => !v)}
              onTogglePreview={() => {
                const ctx = engineRef.current!.ensureContext();
                if (ctx.state === "suspended") void ctx.resume();
                setMetroPreview((v) => !v);
              }}
              onBpmChange={(bpm) => setMetroBpm(clampBpm(bpm))}
              onTap={handleTapTempo}
              onFixOne={handleFixOne}
              onShiftBeat={handleShiftBeat}
              onNudgePhase={(deltaMs) => {
                if (metroMode === "auto" && scaledBeats.length >= 2) {
                  setFineOffsetSec((p) => p + deltaMs / 1000);
                } else {
                  setMetroPhase((p) => p + deltaMs / 1000);
                }
              }}
              onResetPhase={() => {
                if (metroMode === "auto" && scaledBeats.length >= 2) {
                  setDownbeatIndex(1);
                  setSectionDownbeats(
                    (beatMap?.sections ?? []).map((section, index) =>
                      index === 0 ? 1 : section.beatStartIndex
                    )
                  );
                  setFineOffsetSec(0);
                } else {
                  setMetroPhase(0);
                }
              }}
              onVolumeChange={setMetroVolume}
              onAccentChange={setMetroAccent}
              onTimbreChange={setMetroTimbre}
              panel="stage"
            />
          }
          compasCheck={
            <div className="compas-check">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMicError(null);
                    setMicOn((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 min-h-10 px-3 rounded-full border text-sm font-semibold cursor-pointer ${
                    micOn
                      ? "border-[#f5c768] bg-[#e6a83a]/15 text-[#faf3e8]"
                      : "border-[rgba(245,199,104,0.28)] text-[#f5c768]"
                  }`}
                  aria-pressed={micOn}
                >
                  🎙 {micOn ? "Dejar de escuchar" : "Escuchar mi guitarra"}
                </button>
                {micOn && (
                  <span
                    className={`compas-pill ${
                      !isPlaying
                        ? "compas-pill-idle"
                        : compasStatus === "on"
                          ? "compas-pill-on"
                          : compasStatus === "off"
                            ? "compas-pill-off"
                            : "compas-pill-idle"
                    }`}
                  >
                    <span className="compas-dot" />
                    <span className="compas-meter" aria-hidden="true">
                      <span className="compas-meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
                    </span>
                    {!isPlaying
                      ? "Dale a JUGAR para medir el compás"
                      : compasStatus === "on"
                        ? "A compás"
                        : compasStatus === "off"
                          ? "Fuera de compás"
                          : "Escuchando tu guitarra…"}
                  </span>
                )}
              </div>
              {micOn && (
                <p className="text-[11px] text-[#b8a596] mt-1.5">Usa auriculares para que el micro solo oiga tu guitarra.</p>
              )}
              {micError && <p className="text-[11px] text-[#ff8a8a] mt-1.5">{micError}</p>}
            </div>
          }
          speedControls={
            <div className="rounded-2xl border border-[rgba(245,199,104,0.14)] bg-black/20 p-3 space-y-3">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#f5c768]">Velocidad y tono</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#faf3e8]">Velocidad</span>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => setPlaybackRate((v) => Math.max(0.5, Math.round((v - 0.05) * 100) / 100))} className="w-9 h-9 rounded-full border border-[rgba(245,199,104,0.28)] text-[#f5c768] font-bold cursor-pointer" aria-label="Bajar velocidad">−</button>
                      <button type="button" onClick={() => setPlaybackRate(1)} className="min-w-[4.4rem] h-9 rounded-full border border-[rgba(245,199,104,0.28)] font-mono text-sm text-[#faf3e8] cursor-pointer" title="Volver a 100 %">{Math.round(playbackRate * 100)} %</button>
                      <button type="button" onClick={() => setPlaybackRate((v) => Math.min(1.25, Math.round((v + 0.05) * 100) / 100))} className="w-9 h-9 rounded-full border border-[rgba(245,199,104,0.28)] text-[#f5c768] font-bold cursor-pointer" aria-label="Subir velocidad">+</button>
                    </div>
                  </div>
                  <input type="range" min={0.5} max={1.25} step={0.05} value={playbackRate} onChange={(e) => setPlaybackRate(Number(e.target.value))} className="w-full studio-slider" aria-label="Velocidad" />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#faf3e8]">Tono</span>
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => setPitchSemitones((v) => Math.max(-6, v - 1))} className="w-9 h-9 rounded-full border border-[rgba(245,199,104,0.28)] text-[#f5c768] font-bold cursor-pointer" aria-label="Bajar tono">−</button>
                      <button type="button" onClick={() => setPitchSemitones(0)} className="min-w-[4.4rem] h-9 rounded-full border border-[rgba(245,199,104,0.28)] font-mono text-sm text-[#faf3e8] cursor-pointer" title="Volver a 0 st">{pitchSemitones > 0 ? "+" : ""}{pitchSemitones} st</button>
                      <button type="button" onClick={() => setPitchSemitones((v) => Math.min(6, v + 1))} className="w-9 h-9 rounded-full border border-[rgba(245,199,104,0.28)] text-[#f5c768] font-bold cursor-pointer" aria-label="Subir tono">+</button>
                    </div>
                  </div>
                  <input type="range" min={-6} max={6} step={1} value={pitchSemitones} onChange={(e) => setPitchSemitones(Number(e.target.value))} className="w-full studio-slider" aria-label="Tono" />
                </div>
              </div>
            </div>
          }
        />

        {/* Collapsible Fine Settings Panel */}
        <section className="pedal-card rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between text-left hover:bg-white/[0.02] transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Sliders className="w-4 h-4 text-amber-400" />
              <span className="font-bold text-sm text-white">Ajustes avanzados</span>
              <span className="hidden sm:inline text-xs text-zinc-500">
                Mapa, velocidad, claqueta y exportación
              </span>
            </div>
            {showSettings ? (
              <ChevronUp className="w-4 h-4 text-zinc-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400" />
            )}
          </button>

          {showSettings && (
            <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-zinc-800/80 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="md:col-span-2 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#f5c768]">Forma de onda y mapa</h3>
                <button
                  type="button"
                  onClick={() => setSurpriseMode((v) => !v)}
                  className="px-3 py-2 rounded-full text-xs font-bold border border-[rgba(245,199,104,0.28)] text-[#f5c768] cursor-pointer"
                >
                  {surpriseMode ? "Mostrar mapa" : "Ocultar mapa / Modo sorpresa"}
                </button>
        {/* Dual Synchronized Waveform */}
        {hasTracks && (
          <DualWaveform
            voicePeaks={voiceTrack!.peaks}
            guitarPeaks={guitarTrack!.peaks}
            duration={duration}
            currentTime={currentTime}
            tempoChanges={scaledSections.slice(1).map((section) => section.startSec)}
            vocalSegments={vadResult.segments}
            envelope={envelope}
            surpriseMode={surpriseMode}
            loopEnabled={loopEnabled}
            loopA={loopA}
            loopB={loopB}
            overrideCount={Object.keys(overrides).length}
            onSeek={handleSeek}
            onToggleBlockOverride={handleToggleBlockOverride}
            onResetOverrides={() => setOverrides({})}
            onLoopChange={(a, b) => {
              setLoopA(a);
              setLoopB(b);
            }}
          />
        )}

        {/* Quick Mixer + Export Bar (always handy when tracks loaded) */}
        {hasTracks && (
          <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Voice Volume */}
            <div className="pedal-card rounded-xl p-3.5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setVoiceMuted((m) => !m)}
                className={`p-2 rounded-lg border transition cursor-pointer ${
                  voiceMuted
                    ? "bg-red-500/20 border-red-500/50 text-red-300"
                    : "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                }`}
                title="Silenciar / activar voz"
              >
                {voiceMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="text-emerald-300">Voz (siempre)</span>
                  <span className="font-mono text-zinc-400">{Math.round(voiceVolume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={voiceVolume}
                  onChange={(e) => setVoiceVolume(Number(e.target.value))}
                  className="w-full studio-slider emerald-slider"
                />
              </div>
            </div>

            {/* Guitar Volume */}
            <div className="pedal-card rounded-xl p-3.5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setGuitarMuted((m) => !m)}
                className={`p-2 rounded-lg border transition cursor-pointer ${
                  guitarMuted
                    ? "bg-red-500/20 border-red-500/50 text-red-300"
                    : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                }`}
                title="Silenciar / activar guitarra"
              >
                {guitarMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="text-amber-300">Guitarra (guía)</span>
                  <span className="font-mono text-zinc-400">{Math.round(guitarVolume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={guitarVolume}
                  onChange={(e) => setGuitarVolume(Number(e.target.value))}
                  className="w-full studio-slider"
                />
              </div>
            </div>

            <div className="pedal-card rounded-xl p-3.5 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-400">Escuchar mi guitarra</p>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-zinc-300">Latencia del micro</span>
                  <span className="font-mono text-amber-300">{micLatencyMs} ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={5}
                  value={micLatencyMs}
                  onChange={(e) => setMicLatencyMs(Number(e.target.value))}
                  className="w-full studio-slider"
                  aria-label="Latencia del micro"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-300">Exigencia</span>
                <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
                  {(["normal", "estricto"] as CompasStrictness[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setCompasStrictness(id)}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        compasStrictness === id ? "bg-amber-500 text-zinc-950" : "text-zinc-400"
                      }`}
                    >
                      {id === "normal" ? "Normal" : "Estricto"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Export WAV Card */}
            <div className="pedal-card rounded-xl p-3.5 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200">Exportar partida (WAV)</span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportGuitarOnly}
                    onChange={(e) => setExportGuitarOnly(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Solo guitarra
                </label>
              </div>
              <button
                type="button"
                disabled={exportProgress !== null}
                onClick={handleExportWav}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-100 transition cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                {exportProgress !== null
                  ? `Renderizando WAV... ${exportProgress}%`
                  : loopEnabled && loopA !== null && loopB !== null
                    ? "Descargar bucle A-B (.wav)"
                    : "Descargar WAV completo"}
              </button>
            </div>
          </section>
        )}


                <h3 className="text-xs font-bold uppercase tracking-wider text-[#f5c768] pt-2">Ajuste fino del metrónomo</h3>
                <TientosCompas
                  panel="advanced"
                  mode={metroMode}
                  analyzingBeats={analyzingBeats}
                  beatMap={beatMap}
                  beatGridScale={beatGridScale}
                  liveLocalBpm={liveLocalBpm}
                  tempoChangeCount={Math.max(0, scaledSections.length - 1)}
                  activeSectionIndex={activeSectionIndex}
                  beatState={displayedBeat}
                  bpm={metroBpm}
                  playbackRate={playbackRate}
                  soundEnabled={metroSound}
                  previewEnabled={metroPreview}
                  volume={metroVolume}
                  accent={metroAccent}
                  timbre={metroTimbre}
                  phaseOffsetSec={metroPhase}
                  fineOffsetSec={fineOffsetSec}
                  canAlign={hasTracks}
                  tapSyncCount={tapSyncCount}
                  tapSyncNotice={tapSyncNotice}
                  onModeChange={setMetroMode}
                  onScaleChange={(sc) => {
                    setBeatGridScale(sc);
                    setDownbeatIndex(1);
                    setSectionDownbeats([]);
                  }}
                  onToggleSound={() => setMetroSound((v) => !v)}
                  onTogglePreview={() => {
                    const ctx = engineRef.current!.ensureContext();
                    if (ctx.state === "suspended") void ctx.resume();
                    setMetroPreview((v) => !v);
                  }}
                  onBpmChange={(bpm) => setMetroBpm(clampBpm(bpm))}
                  onTap={handleTapTempo}
                  onFixOne={handleFixOne}
                  onShiftBeat={handleShiftBeat}
                  onNudgePhase={(deltaMs) => {
                    if (metroMode === "auto" && scaledBeats.length >= 2) {
                      setFineOffsetSec((p) => p + deltaMs / 1000);
                    } else {
                      setMetroPhase((p) => p + deltaMs / 1000);
                    }
                  }}
                  onResetPhase={() => {
                    if (metroMode === "auto" && scaledBeats.length >= 2) {
                      setDownbeatIndex(1);
                      setSectionDownbeats(
                        (beatMap?.sections ?? []).map((section, index) =>
                          index === 0 ? 1 : section.beatStartIndex
                        )
                      );
                      setFineOffsetSec(0);
                    } else {
                      setMetroPhase(0);
                    }
                  }}
                  onVolumeChange={setMetroVolume}
                  onAccentChange={setMetroAccent}
                  onTimbreChange={setMetroTimbre}
                />
              </div>

              {/* Column 1: Mode & Game Timing */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Reglas de entrada y salida
                </h3>

                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["overlap_interval", "Juego / Cada 12 s (solo voz)"],
                      ["alternate_phrases", "Alternar por frases"],
                      ["duck_on_voice", "Quitar al cantar"],
                      ["only_with_voice", "Solo cuando canta"],
                    ] as Array<[AutomationMode, string]>
                  ).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      type="button"
                      onClick={() => {
                        setActivePreset(null);
                        setAutoConfig((p) => ({ ...p, mode: modeId }));
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold border text-left transition cursor-pointer ${
                        autoConfig.mode === modeId
                          ? "bg-amber-500/20 border-amber-400 text-amber-200"
                          : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-600"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {autoConfig.mode === "overlap_interval" && (
                  <div className="space-y-3 rounded-xl bg-zinc-950/70 border border-zinc-800 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-200">Tipo de ritmo</span>
                      <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setActivePreset(null);
                            setAutoConfig((p) => ({ ...p, randomized: true }));
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            autoConfig.randomized ? "bg-amber-500 text-zinc-950" : "text-zinc-400"
                          }`}
                        >
                          Aleatorio (Juego)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActivePreset(null);
                            setAutoConfig((p) => ({ ...p, randomized: false }));
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            !autoConfig.randomized ? "bg-amber-500 text-zinc-950" : "text-zinc-400"
                          }`}
                        >
                          Fijo exacto
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-zinc-300">Intervalo base (solo con voz)</span>
                        <span className="font-mono text-amber-300">{autoConfig.intervalSec} s</span>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={30}
                        step={1}
                        value={autoConfig.intervalSec}
                        onChange={(e) => {
                          setActivePreset(null);
                          const v = Number(e.target.value);
                          setAutoConfig((p) => ({
                            ...p,
                            intervalSec: v,
                            intervalOffSec: p.independentIntervals ? p.intervalOffSec : v,
                          }));
                        }}
                        className="w-full studio-slider"
                      />
                    </div>

                    {autoConfig.randomized ? (
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-zinc-300">Fluctuación aleatoria (±)</span>
                          <span className="font-mono text-amber-300">
                            ±{autoConfig.fluctuationSec} s ({Math.max(2, autoConfig.intervalSec - autoConfig.fluctuationSec)}–
                            {autoConfig.intervalSec + autoConfig.fluctuationSec} s)
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={Math.max(1, Math.min(10, autoConfig.intervalSec - 2))}
                          step={1}
                          value={autoConfig.fluctuationSec}
                          onChange={(e) => {
                            setActivePreset(null);
                            setAutoConfig((p) => ({ ...p, fluctuationSec: Number(e.target.value) }));
                          }}
                          className="w-full studio-slider"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-300">Al empezar el cante:</span>
                        <button
                          type="button"
                          onClick={() =>
                            setAutoConfig((p) => ({ ...p, startWithGuitarOn: !p.startWithGuitarOn }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-amber-200 cursor-pointer"
                        >
                          {autoConfig.startWithGuitarOn ? "Guitarra activa" : "Guitarra silenciada"}
                        </button>
                      </div>
                    )}

                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={rerollOnLoop}
                        onChange={(e) => setRerollOnLoop(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Cambiar patrón automáticamente al repetir / dar la vuelta al bucle
                    </label>
                  </div>
                )}

                {autoConfig.mode === "alternate_phrases" && (
                  <div className="space-y-3 rounded-xl bg-zinc-950/70 border border-zinc-800 p-3.5 text-xs">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-zinc-400">Frases ON</span>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={autoConfig.phrasesOn}
                          onChange={(e) =>
                            setAutoConfig((p) => ({ ...p, phrasesOn: Math.max(1, Number(e.target.value)) }))
                          }
                          className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-2.5 py-1.5 text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-zinc-400">Frases OFF</span>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={autoConfig.phrasesOff}
                          onChange={(e) =>
                            setAutoConfig((p) => ({ ...p, phrasesOff: Math.max(1, Number(e.target.value)) }))
                          }
                          className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-2.5 py-1.5 text-white"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-400">En silencios de voz:</span>
                      <select
                        value={autoConfig.silenceBehavior}
                        onChange={(e) =>
                          setAutoConfig((p) => ({
                            ...p,
                            silenceBehavior: e.target.value as SilenceBehavior,
                          }))
                        }
                        className="rounded-lg bg-zinc-900 border border-zinc-700 px-2.5 py-1 text-zinc-200"
                      >
                        <option value="on">Guitarra activa (100 %)</option>
                        <option value="off">Silenciada</option>
                        <option value="hold">Mantener estado anterior</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Fades & Floor Volume */}
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-400">Fade-in</span>
                      <span className="font-mono text-zinc-200">{autoConfig.fadeInMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={1500}
                      step={50}
                      value={autoConfig.fadeInMs}
                      onChange={(e) => {
                        setActivePreset(null);
                        setAutoConfig((p) => ({ ...p, fadeInMs: Number(e.target.value) }));
                      }}
                      className="w-full studio-slider"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-400">Fade-out</span>
                      <span className="font-mono text-zinc-200">{autoConfig.fadeOutMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={1500}
                      step={50}
                      value={autoConfig.fadeOutMs}
                      onChange={(e) => {
                        setActivePreset(null);
                        setAutoConfig((p) => ({ ...p, fadeOutMs: Number(e.target.value) }));
                      }}
                      className="w-full studio-slider"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-400">Al salir</span>
                      <span className="font-mono text-zinc-200">
                        {Math.round(autoConfig.floorGain * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.5}
                      step={0.05}
                      value={autoConfig.floorGain}
                      onChange={(e) => {
                        setActivePreset(null);
                        setAutoConfig((p) => ({ ...p, floorGain: Number(e.target.value) }));
                      }}
                      className="w-full studio-slider"
                    />
                  </div>
                </div>
              </div>

              {/* Column 2: VAD Calibration, Sync, Speed & A-B Loop */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                  Detección de voz (VAD) y sincronía
                </h3>

                <div className="space-y-3 rounded-xl bg-zinc-950/70 border border-zinc-800 p-3.5 text-xs">
                  <div className="flex items-center justify-between text-emerald-300">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {vadResult.segments.length} frases de cante detectadas
                    </span>
                    <span className="font-mono text-zinc-400">
                      {vadResult.activeSeconds.toFixed(1)} s de voz
                    </span>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-300">Umbral de voz (calibrado: -38 dB)</span>
                      <span className="font-mono text-emerald-300">{vadOptions.thresholdDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={-50}
                      max={-12}
                      step={1}
                      value={vadOptions.thresholdDb}
                      onChange={(e) =>
                        setVadOptions((p) => ({ ...p, thresholdDb: Number(e.target.value) }))
                      }
                      className="w-full studio-slider emerald-slider"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-zinc-400">Pausa mín.</span>
                        <span className="font-mono text-zinc-200">{vadOptions.minPauseMs} ms</span>
                      </div>
                      <input
                        type="range"
                        min={150}
                        max={1500}
                        step={50}
                        value={vadOptions.minPauseMs}
                        onChange={(e) =>
                          setVadOptions((p) => ({ ...p, minPauseMs: Number(e.target.value) }))
                        }
                        className="w-full studio-slider emerald-slider"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-zinc-400">Frase mín.</span>
                        <span className="font-mono text-zinc-200">{vadOptions.minPhraseMs} ms</span>
                      </div>
                      <input
                        type="range"
                        min={150}
                        max={1000}
                        step={50}
                        value={vadOptions.minPhraseMs}
                        onChange={(e) =>
                          setVadOptions((p) => ({ ...p, minPhraseMs: Number(e.target.value) }))
                        }
                        className="w-full studio-slider emerald-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* Speed & Fine Sync */}
                <div className="grid grid-cols-1 gap-3 text-xs">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-zinc-400">Sincronía guitarra</span>
                      <span className="font-mono text-zinc-200">
                        {guitarOffsetMs > 0 ? `+${guitarOffsetMs}` : guitarOffsetMs} ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-500}
                      max={500}
                      step={10}
                      value={guitarOffsetMs}
                      onChange={(e) => setGuitarOffsetMs(Number(e.target.value))}
                      className="w-full studio-slider"
                    />
                  </div>
                </div>

                {/* A-B Loop Controls */}
                <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-sky-300 inline-flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5" />
                    Bucle A-B: {formatSec(loopA)} → {formatSec(loopB)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLoopA(currentTime);
                        if (loopB !== null && currentTime >= loopB) setLoopB(null);
                      }}
                      className="px-2 py-1 rounded bg-zinc-900 border border-zinc-700 hover:border-sky-400 text-zinc-200 cursor-pointer"
                    >
                      Marcar A
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const a = loopA ?? 0;
                        if (currentTime > a + 0.2) {
                          setLoopA(a);
                          setLoopB(currentTime);
                          setLoopEnabled(true);
                        }
                      }}
                      className="px-2 py-1 rounded bg-zinc-900 border border-zinc-700 hover:border-sky-400 text-zinc-200 cursor-pointer"
                    >
                      Marcar B
                    </button>
                    <button
                      type="button"
                      disabled={loopA === null || loopB === null}
                      onClick={() => setLoopEnabled((v) => !v)}
                      className={`px-2 py-1 rounded border cursor-pointer disabled:opacity-40 ${
                        loopEnabled
                          ? "bg-sky-500/25 border-sky-400 text-sky-200"
                          : "bg-zinc-900 border-zinc-700 text-zinc-300"
                      }`}
                    >
                      {loopEnabled ? "Activo" : "Activar"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoopA(null);
                        setLoopB(null);
                        setLoopEnabled(false);
                      }}
                      className="px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Keyboard shortcuts hint */}
        <footer className="text-center text-[11px] text-zinc-500 pt-1">
          Atajos: <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">Espacio</kbd> Jugar/Pausa ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">N</kbd> Nueva partida ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">S</kbd> Modo sorpresa ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">A</kbd>/
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">B</kbd>/
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">L</kbd> Bucle ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">M</kbd> Claqueta ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">T</kbd> Tap tempo ·{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">1</kbd> Fijar el 1
        </footer>
      </main>
    </div>
  );
}

export default App;
