import React from "react";
import { Activity, Hand, Minus, Plus, RotateCcw, Volume2, VolumeX } from "lucide-react";
import {
  formatBpm,
  isAccentBeat,
  MAX_BPM,
  MIN_BPM,
  type AccentMode,
  type BeatState,
  type ClaquetaTimbre,
  type MetronomeMode,
} from "../audio/metronome";
import type { BeatGridScale, BeatMap } from "../audio/beatTracker";

interface TientosCompasProps {
  mode: MetronomeMode;
  analyzingBeats: boolean;
  beatMap: BeatMap | null;
  beatGridScale: BeatGridScale;
  liveLocalBpm: number;
  tempoChangeCount?: number;
  activeSectionIndex?: number;
  beatState: BeatState;
  bpm: number;
  playbackRate: number;
  soundEnabled: boolean;
  previewEnabled: boolean;
  volume: number;
  accent: AccentMode;
  timbre: ClaquetaTimbre;
  phaseOffsetSec: number;
  fineOffsetSec: number;
  canAlign: boolean;
  tapSyncCount: number;
  tapSyncNotice: string | null;
  onModeChange: (mode: MetronomeMode) => void;
  onScaleChange: (scale: BeatGridScale) => void;
  onToggleSound: () => void;
  onTogglePreview: () => void;
  onBpmChange: (bpm: number) => void;
  onTap: () => void;
  onFixOne: () => void;
  onShiftBeat: (delta: -1 | 1) => void;
  onNudgePhase: (deltaMs: number) => void;
  onResetPhase: () => void;
  onVolumeChange: (volume: number) => void;
  onAccentChange: (accent: AccentMode) => void;
  onTimbreChange: (timbre: ClaquetaTimbre) => void;
  panel?: "stage" | "advanced";
  /** 4 keeps the tientos 1·2·3·4 display. 1 shows a single pulse pad. */
  beatsPerBar?: 1 | 4;
}

export const TientosCompas: React.FC<TientosCompasProps> = ({
  mode,
  analyzingBeats,
  beatMap,
  beatGridScale,
  liveLocalBpm,
  tempoChangeCount = 0,
  activeSectionIndex = 0,
  beatState,
  bpm,
  playbackRate,
  soundEnabled,
  previewEnabled,
  volume,
  accent,
  timbre,
  phaseOffsetSec,
  fineOffsetSec,
  canAlign,
  tapSyncCount,
  tapSyncNotice,
  onModeChange,
  onScaleChange,
  onToggleSound,
  onTogglePreview,
  onBpmChange,
  onTap,
  onFixOne,
  onShiftBeat,
  onNudgePhase,
  onResetPhase,
  onVolumeChange,
  onAccentChange,
  onTimbreChange,
  panel = "stage",
  beatsPerBar = 4,
}) => {
  const isAutoActive = mode === "auto" && Boolean(beatMap && beatMap.beats.length >= 2);
  const shownBpm = isAutoActive ? liveLocalBpm : bpm;
  const effective = Math.round(shownBpm * playbackRate * 10) / 10;
  const offsetMs = Math.round((isAutoActive ? fineOffsetSec : phaseOffsetSec) * 1000);

  const tapLabel =
    tapSyncCount > 0 && tapSyncCount < 4
      ? `Pulsa ${tapSyncCount + 1} de 4...`
      : "Marcar 1-2-3-4";

  if (panel === "stage") {
    const silent = !soundEnabled;
    if (beatsPerBar === 1) {
      const active = !beatState.idle;
      const pulse = active ? Math.max(0, 1 - beatState.progress) : 0;
      return (
        <div className="space-y-3">
          <div className="flex flex-col items-center gap-2" aria-label="Pulso">
            <div
              className={`w-full max-w-xs h-[4.6rem] sm:h-24 rounded-[22px] border flex items-center justify-center font-display text-3xl sm:text-5xl transition-all duration-75 ${
                active && beatState.progress < 0.45
                  ? "bg-gradient-to-b from-[#f5c768] to-[#e6a83a] text-[#1a0d0a] border-[#f5c768] shadow-[0_0_28px_rgba(230,168,58,0.55)]"
                  : "bg-[#2a1c18]/80 border-[#e6a83a]/40 text-[#f5c768]"
              }`}
              style={{ transform: `scale(${1 + pulse * 0.03})` }}
            >
              Pulso
            </div>
            <p className="text-xs font-semibold tracking-wide text-[#b8a596]">
              Pulso · {formatBpm(Math.round(shownBpm * playbackRate * 10) / 10)} BPM
            </p>
          </div>
          {beatState.idle && (
            <p className="text-center text-xs font-semibold tracking-wide text-[#b8a596]">Claqueta apagada</p>
          )}
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Sonido de la claqueta">
            <button
              type="button"
              onClick={() => {
                onTimbreChange("claqueta");
                if (!soundEnabled) onToggleSound();
              }}
              className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
                !silent && timbre === "claqueta"
                  ? "bg-[#e6a83a] text-[#1a0d0a] border-[#f5c768]"
                  : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
              }`}
            >
              Claqueta
            </button>
            <button
              type="button"
              onClick={() => {
                onTimbreChange("palmas");
                if (!soundEnabled) onToggleSound();
              }}
              className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
                !silent && timbre === "palmas"
                  ? "bg-[#e6a83a] text-[#1a0d0a] border-[#f5c768]"
                  : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
              }`}
            >
              Palmas
            </button>
            <button
              type="button"
              onClick={() => {
                if (soundEnabled) onToggleSound();
              }}
              className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
                silent
                  ? "bg-[#e0243c] text-[#faf3e8] border-[#ff3b52]"
                  : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
              }`}
            >
              Silencio
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-4 gap-2 sm:gap-3" aria-label="Compás 1 2 3 4">
          {([1, 2, 3, 4] as const).map((n) => {
            const active = !beatState.idle && beatState.beat === n;
            const accented = n === 1;
            return (
              <div
                key={n}
                className={`h-[4.6rem] sm:h-24 rounded-[22px] border flex items-center justify-center font-display text-4xl sm:text-6xl transition-all duration-75 ${
                  active
                    ? accented
                      ? "bg-gradient-to-b from-[#f5c768] to-[#e6a83a] text-[#1a0d0a] border-[#f5c768] shadow-[0_0_28px_rgba(230,168,58,0.55)]"
                      : "bg-gradient-to-b from-[#ff3b52] to-[#e0243c] text-[#faf3e8] border-[#ff3b52] shadow-[0_0_22px_rgba(224,36,60,0.42)]"
                    : accented
                      ? "bg-[#2a1c18]/80 border-[#e6a83a]/40 text-[#f5c768]"
                      : "bg-black/25 border-[rgba(245,199,104,0.12)] text-[#b8a596]"
                }`}
              >
                {n}
              </div>
            );
          })}
        </div>
        {beatState.idle && (
          <p className="text-center text-xs font-semibold tracking-wide text-[#b8a596]">Claqueta apagada al final</p>
        )}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Sonido de la claqueta">
          <button
            type="button"
            onClick={() => {
              onTimbreChange("claqueta");
              if (!soundEnabled) onToggleSound();
            }}
            className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
              !silent && timbre === "claqueta"
                ? "bg-[#e6a83a] text-[#1a0d0a] border-[#f5c768]"
                : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
            }`}
          >
            Claqueta
          </button>
          <button
            type="button"
            onClick={() => {
              onTimbreChange("palmas");
              if (!soundEnabled) onToggleSound();
            }}
            className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
              !silent && timbre === "palmas"
                ? "bg-[#e6a83a] text-[#1a0d0a] border-[#f5c768]"
                : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
            }`}
          >
            Palmas
          </button>
          <button
            type="button"
            onClick={() => {
              if (soundEnabled) onToggleSound();
            }}
            className={`min-h-11 rounded-full text-sm font-bold border cursor-pointer ${
              silent
                ? "bg-[#e0243c] text-[#faf3e8] border-[#ff3b52]"
                : "bg-black/20 text-[#faf3e8] border-[rgba(245,199,104,0.18)]"
            }`}
          >
            Silencio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-amber-500/25 bg-zinc-950/70 p-3 sm:p-4 space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-300/90">
              Compás de tientos
            </p>
            {analyzingBeats ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40 animate-pulse">
                <Activity className="w-3 h-3" />
                Analizando compás...
              </span>
            ) : isAutoActive && beatMap ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                <Activity className="w-3 h-3" />
                ~{formatBpm(shownBpm)} BPM · Auto ({formatBpm(beatMap.minBpm * beatGridScale)}–
                {formatBpm(beatMap.maxBpm * beatGridScale)})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/40">
                {formatBpm(bpm)} BPM · Fijo
              </span>
            )}
            {tempoChangeCount > 0 && isAutoActive && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/15 text-violet-200 border border-violet-400/30">
                Cambio de ritmo · tramo {activeSectionIndex + 1}
              </span>
            )}
            {tapSyncNotice && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-200 border border-sky-400/40">
                {tapSyncNotice}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            {isAutoActive
              ? "Sigue el pulso real de la guitarra"
              : `${formatBpm(bpm)} BPM fijo`}
            {Math.abs(playbackRate - 1) > 0.001
              ? ` · suena a ${formatBpm(effective)} BPM al ${Math.round(playbackRate * 100)} %`
              : ""}
            {" · "}
            ajuste {offsetMs >= 0 ? "+" : ""}
            {offsetMs} ms
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Auto vs Fixed Mode Switch */}
          <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-700 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onModeChange("auto")}
              disabled={!beatMap && !analyzingBeats}
              className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer disabled:opacity-40 ${
                mode === "auto"
                  ? "bg-emerald-500 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
              title="Detecta y sigue automáticamente el pulso real de la grabación"
            >
              Auto (sigue pista)
            </button>
            <button
              type="button"
              onClick={() => onModeChange("fixed")}
              className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${
                mode === "fixed"
                  ? "bg-amber-500 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
              title="Metrónomo a BPM fijo (precisión 0,1 BPM)"
            >
              BPM fijo
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleSound}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
              soundEnabled
                ? "bg-amber-500/20 border-amber-400 text-amber-100"
                : "bg-zinc-900 border-zinc-700 text-zinc-400"
            }`}
            title="Activar o silenciar la claqueta (tecla M)"
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Claqueta: {soundEnabled ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={onTogglePreview}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
              previewEnabled
                ? "bg-orange-500/20 border-orange-400 text-orange-100"
                : "bg-zinc-900 border-zinc-700 text-zinc-300"
            }`}
            title="Escuchar el compás aunque la canción esté en pausa"
          >
            {previewEnabled ? "Parar prueba" : "Probar claqueta"}
          </button>
        </div>
      </div>

      {/* 1 · 2 · 3 · 4 Visual Compás */}
      <div className="grid grid-cols-4 gap-2 sm:gap-3" aria-label="Compás 1 2 3 4">
        {([1, 2, 3, 4] as const).map((n) => {
          const active = !beatState.idle && beatState.beat === n;
          const accented = isAccentBeat(n, accent);
          const activeClass = accented
            ? "bg-gradient-to-b from-amber-300 to-orange-500 text-zinc-950 border-amber-200 shadow-[0_0_28px_rgba(251,191,36,0.55)] scale-[1.03]"
            : "bg-gradient-to-b from-orange-400 to-red-600 text-white border-orange-300 shadow-[0_0_22px_rgba(249,115,22,0.4)] scale-[1.02]";
          return (
            <div
              key={n}
              className={`h-16 sm:h-20 rounded-2xl border flex items-center justify-center text-3xl sm:text-5xl font-black tabular-nums transition-all duration-75 ${
                active
                  ? activeClass
                  : accented
                    ? "bg-zinc-900/80 border-amber-500/40 text-amber-200/80"
                    : "bg-zinc-900/70 border-zinc-800 text-zinc-500"
              }`}
            >
              {n}
            </div>
          );
        })}
      </div>

      {/* Tempo / Auto-Grid Controls + Always-Accessible Marcar 1-2-3-4 */}
      {isAutoActive ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-400">Pulso:</span>
          <div className="inline-flex rounded-lg border border-zinc-700 bg-zinc-900 overflow-hidden text-xs">
            {(
              [
                [0.5, "÷2"],
                [1, "1×"],
                [2, "×2"],
              ] as Array<[BeatGridScale, string]>
            ).map(([sc, label]) => (
              <button
                key={sc}
                type="button"
                onClick={() => onScaleChange(sc)}
                className={`px-2.5 py-1.5 font-bold cursor-pointer transition ${
                  beatGridScale === sc
                    ? "bg-emerald-500/25 text-emerald-200"
                    : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onTap}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
              tapSyncCount > 0 && tapSyncCount < 4
                ? "bg-sky-500/25 border-sky-400 text-sky-100 animate-pulse"
                : "bg-zinc-900 border-zinc-700 text-zinc-100 hover:border-sky-400/70"
            }`}
            title="Pulsa 4 veces a compás (1-2-3-4) mientras suena la canción para clavar el tempo exacto (tecla T)"
          >
            <Hand className="w-3.5 h-3.5 text-sky-300" />
            {tapLabel}
          </button>


          <button
            type="button"
            onClick={() => onShiftBeat(-1)}
            disabled={!canAlign}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-amber-400/70 disabled:opacity-40 cursor-pointer"
            title="Desplazar compás 1 tiempo hacia atrás"
          >
            ◀ −1
          </button>
          <button
            type="button"
            onClick={() => onShiftBeat(1)}
            disabled={!canAlign}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-amber-400/70 disabled:opacity-40 cursor-pointer"
            title="Desplazar compás 1 tiempo hacia delante"
          >
            ▶ +1
          </button>
          <button
            type="button"
            onClick={onFixOne}
            disabled={!canAlign}
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer ml-auto"
            title="Encaja el tiempo 1 en el pulso actual de la grabación (tecla 1)"
          >
            Fijar el 1 aquí
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-900 overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => onBpmChange(bpm - 1)}
              disabled={bpm <= MIN_BPM}
              className="p-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
              aria-label="Bajar 1 BPM"
              title="-1 BPM"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onBpmChange(bpm - 0.1)}
              disabled={bpm <= MIN_BPM}
              className="px-1.5 py-2 text-[11px] font-mono text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer border-l border-zinc-800"
              title="-0.1 BPM"
            >
              −0.1
            </button>
            <span className="px-2.5 text-sm font-mono font-bold text-amber-200 min-w-[4.2rem] text-center border-x border-zinc-800">
              {formatBpm(bpm)}
            </span>
            <button
              type="button"
              onClick={() => onBpmChange(bpm + 0.1)}
              disabled={bpm >= MAX_BPM}
              className="px-1.5 py-2 text-[11px] font-mono text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer border-r border-zinc-800"
              title="+0.1 BPM"
            >
              +0.1
            </button>
            <button
              type="button"
              onClick={() => onBpmChange(bpm + 1)}
              disabled={bpm >= MAX_BPM}
              className="p-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
              aria-label="Subir 1 BPM"
              title="+1 BPM"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="range"
            min={MIN_BPM}
            max={MAX_BPM}
            step={0.1}
            value={bpm}
            onChange={(e) => onBpmChange(Number(e.target.value))}
            className="studio-slider flex-1 min-w-[110px]"
            aria-label="Tempo de la claqueta"
          />
          <button
            type="button"
            onClick={onTap}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition cursor-pointer ${
              tapSyncCount > 0 && tapSyncCount < 4
                ? "bg-sky-500/25 border-sky-400 text-sky-100 animate-pulse"
                : "bg-zinc-900 border-zinc-700 text-zinc-100 hover:border-sky-400/70"
            }`}
            title="Pulsa 4 veces a compás (1-2-3-4) para clavar el tempo y el tiempo 1 (tecla T)"
          >
            <Hand className="w-3.5 h-3.5 text-sky-300" />
            {tapLabel}
          </button>

          <button
            type="button"
            onClick={() => onShiftBeat(-1)}
            disabled={!canAlign}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-amber-400/70 disabled:opacity-40 cursor-pointer"
            title="Desplazar compás 1 tiempo hacia atrás"
          >
            ◀ −1
          </button>
          <button
            type="button"
            onClick={() => onShiftBeat(1)}
            disabled={!canAlign}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-amber-400/70 disabled:opacity-40 cursor-pointer"
            title="Desplazar compás 1 tiempo hacia delante"
          >
            ▶ +1
          </button>
          <button
            type="button"
            onClick={onFixOne}
            disabled={!canAlign}
            className="px-3 py-2 rounded-lg text-xs font-bold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
            title="Coloca el tiempo 1 en la posición actual (tecla 1)"
          >
            Fijar el 1 aquí
          </button>
        </div>
      )}

      {/* Fine Nudge & Volume */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-zinc-400">Ajuste fino</span>
        <button
          type="button"
          onClick={() => onNudgePhase(-50)}
          className="px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-zinc-200 cursor-pointer"
        >
          −50 ms
        </button>
        <button
          type="button"
          onClick={() => onNudgePhase(-10)}
          className="px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-zinc-200 cursor-pointer"
        >
          −10 ms
        </button>
        <button
          type="button"
          onClick={() => onNudgePhase(10)}
          className="px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-zinc-200 cursor-pointer"
        >
          +10 ms
        </button>
        <button
          type="button"
          onClick={() => onNudgePhase(50)}
          className="px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-zinc-200 cursor-pointer"
        >
          +50 ms
        </button>
        <button
          type="button"
          onClick={onResetPhase}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-900 border border-zinc-700 text-zinc-300 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reiniciar 1
        </button>

        <label className="inline-flex items-center gap-1.5 text-zinc-300 ml-auto">
          Volumen
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="studio-slider w-24"
          />
        </label>
      </div>

      {/* Accent & Timbre */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-zinc-400">Acento</span>
        {(
          [
            ["one", "Acento en 1"],
            ["one-three", "Acento en 1 y 3"],
            ["none", "Sin acento"],
          ] as Array<[AccentMode, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onAccentChange(id)}
            className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
              accent === id
                ? "bg-amber-500/20 border-amber-400 text-amber-100"
                : "bg-zinc-900 border-zinc-700 text-zinc-400"
            }`}
          >
            {label}
          </button>
        ))}
        <span className="text-zinc-400 sm:ml-2">Sonido</span>
        {(
          [
            ["claqueta", "Claqueta"],
            ["palmas", "Palmas"],
          ] as Array<[ClaquetaTimbre, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onTimbreChange(id)}
            className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
              timbre === id
                ? "bg-orange-500/20 border-orange-400 text-orange-100"
                : "bg-zinc-900 border-zinc-700 text-zinc-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};
