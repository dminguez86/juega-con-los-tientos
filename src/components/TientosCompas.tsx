import React from "react";
import { Activity, Hand, Minus, Plus, RotateCcw, Volume2, VolumeX } from "lucide-react";
import {
  MAX_BPM,
  MIN_BPM,
  isAccentBeat,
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
  onModeChange: (mode: MetronomeMode) => void;
  onScaleChange: (scale: BeatGridScale) => void;
  onToggleSound: () => void;
  onTogglePreview: () => void;
  onBpmChange: (bpm: number) => void;
  onTap: () => void;
  onFixOne: () => void;
  onNudgePhase: (deltaMs: number) => void;
  onResetPhase: () => void;
  onVolumeChange: (volume: number) => void;
  onAccentChange: (accent: AccentMode) => void;
  onTimbreChange: (timbre: ClaquetaTimbre) => void;
}

export const TientosCompas: React.FC<TientosCompasProps> = ({
  mode,
  analyzingBeats,
  beatMap,
  beatGridScale,
  liveLocalBpm,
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
  onModeChange,
  onScaleChange,
  onToggleSound,
  onTogglePreview,
  onBpmChange,
  onTap,
  onFixOne,
  onNudgePhase,
  onResetPhase,
  onVolumeChange,
  onAccentChange,
  onTimbreChange,
}) => {
  const isAutoActive = mode === "auto" && Boolean(beatMap && beatMap.beats.length >= 2);
  const shownBpm = isAutoActive ? liveLocalBpm : bpm;
  const effective = Math.round(shownBpm * playbackRate);
  const offsetMs = Math.round((isAutoActive ? fineOffsetSec : phaseOffsetSec) * 1000);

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
                ~{shownBpm} BPM · Auto ({Math.round(beatMap.minBpm * beatGridScale)}–{Math.round(beatMap.maxBpm * beatGridScale)} BPM)
              </span>
            ) : null}
          </div>
          <p className="text-xs text-zinc-400 mt-0.5">
            {isAutoActive
              ? `Sigue el pulso real de la guitarra`
              : `${bpm} BPM fijo`}
            {Math.abs(playbackRate - 1) > 0.001
              ? ` · suena a ${effective} BPM al ${Math.round(playbackRate * 100)} %`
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
              title="Metrónomo clásico a BPM fijo"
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
          const active = beatState.beat === n;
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

      {/* Tempo / Auto-Grid Controls */}
      {isAutoActive ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-zinc-400">Pulso detectado:</span>
          <div className="inline-flex rounded-lg border border-zinc-700 bg-zinc-900 overflow-hidden text-xs">
            {(
              [
                [0.5, "÷2 (Mitad)"],
                [1, "1× (Normal)"],
                [2, "×2 (Doble)"],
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
          <div className="inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-900 overflow-hidden">
            <button
              type="button"
              onClick={() => onBpmChange(bpm - 1)}
              disabled={bpm <= MIN_BPM}
              className="p-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
              aria-label="Bajar BPM"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-sm font-mono font-bold text-amber-200 min-w-[4.5rem] text-center">
              {bpm}
            </span>
            <button
              type="button"
              onClick={() => onBpmChange(bpm + 1)}
              disabled={bpm >= MAX_BPM}
              className="p-2 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
              aria-label="Subir BPM"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="range"
            min={MIN_BPM}
            max={MAX_BPM}
            step={1}
            value={bpm}
            onChange={(e) => onBpmChange(Number(e.target.value))}
            className="studio-slider flex-1 min-w-[120px]"
            aria-label="Tempo de la claqueta"
          />
          <button
            type="button"
            onClick={onTap}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-amber-400/70 cursor-pointer"
            title="Marca el tempo tocando varias veces (tecla T)"
          >
            <Hand className="w-3.5 h-3.5 text-amber-300" />
            Tap tempo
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
