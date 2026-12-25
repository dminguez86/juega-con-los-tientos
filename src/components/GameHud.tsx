import React from "react";
import {
  Play,
  Pause,
  Dices,
  Eye,
  EyeOff,
  Flame,
  Headphones,
  Guitar,
  Trophy,
  Timer,
  ArrowLeftRight,
} from "lucide-react";
import {
  DIFFICULTY_PRESETS,
  type DifficultyPresetId,
  type LiveGuitarStatus,
} from "../audio/automation";

interface GameHudProps {
  hasTracks: boolean;
  isPlaying: boolean;
  roundNumber: number;
  liveStatus: LiveGuitarStatus;
  liveGain: number;
  completedSoloChallenges: number;
  totalSoloChallenges: number;
  soloSecondsSoFar: number;
  activePreset: DifficultyPresetId | null;
  surpriseMode: boolean;
  hasOriginal: boolean;
  compareOriginal: boolean;
  onTogglePlay: () => void;
  onNewRound: () => void;
  onToggleSurprise: () => void;
  onToggleCompareOriginal: () => void;
  onSelectPreset: (id: DifficultyPresetId) => void;
  compas?: React.ReactNode;
}

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

export const GameHud: React.FC<GameHudProps> = ({
  hasTracks,
  isPlaying,
  roundNumber,
  liveStatus,
  liveGain,
  completedSoloChallenges,
  totalSoloChallenges,
  soloSecondsSoFar,
  activePreset,
  surpriseMode,
  hasOriginal,
  compareOriginal,
  onTogglePlay,
  onNewRound,
  onToggleSurprise,
  onToggleCompareOriginal,
  onSelectPreset,
  compas,
}) => {
  const isSolo = hasTracks && !compareOriginal && (liveStatus === "solo" || liveStatus === "fading-out");
  const isInstrumental = hasTracks && !compareOriginal && liveStatus === "instrumental";

  const stageTheme = !hasTracks
    ? {
        border: "border-zinc-800",
        bg: "from-zinc-900/90 to-zinc-950",
        badgeBg: "bg-zinc-800 text-zinc-300",
        title: "CARGA TUS PISTAS O PRUEBA EL EJEMPLO",
        subtitle: "El cante suena siempre · La guitarra entra y sale de forma aleatoria cuando coincide con la voz",
        icon: <Guitar className="w-7 h-7 text-amber-400" />,
      }
    : compareOriginal
      ? {
          border: "border-sky-500/60 shadow-[0_0_32px_rgba(56,189,248,0.18)]",
          bg: "from-sky-950/50 via-zinc-900 to-zinc-950",
          badgeBg: "bg-sky-500/20 text-sky-300 border border-sky-500/40",
          title: "REFERENCIA ORIGINAL (A/B)",
          subtitle: "Escuchando la canción original completa para comparar",
          icon: <ArrowLeftRight className="w-7 h-7 text-sky-400" />,
        }
      : isSolo
        ? {
            border: "border-orange-500/80 shadow-[0_0_40px_rgba(249,115,22,0.28)]",
            bg: "from-orange-950/65 via-red-950/40 to-zinc-950",
            badgeBg: "bg-orange-500/20 text-orange-200 border border-orange-500/50",
            title: liveStatus === "fading-out" ? "LA GUITARRA SALE... ¡PREPÁRATE!" : "¡TU TURNO! — TOCA SOLO",
            subtitle: "El cante sigue sonando sin guitarra · ¡Mantén el compás de los tientos!",
            icon: <Flame className={`w-7 h-7 text-orange-400 ${isPlaying ? "animate-pulse" : ""}`} />,
          }
        : isInstrumental
          ? {
              border: "border-violet-500/60 shadow-[0_0_28px_rgba(139,92,246,0.18)]",
              bg: "from-violet-950/45 via-zinc-900 to-zinc-950",
              badgeBg: "bg-violet-500/20 text-violet-200 border border-violet-500/40",
              title: "TRAMO INSTRUMENTAL",
              subtitle: "Sin cante · La guitarra se mantiene al 100 % automáticamente",
              icon: <Guitar className="w-7 h-7 text-violet-400" />,
            }
          : {
              border: "border-emerald-500/65 shadow-[0_0_32px_rgba(16,185,129,0.20)]",
              bg: "from-emerald-950/50 via-zinc-900 to-zinc-950",
              badgeBg: "bg-emerald-500/20 text-emerald-200 border border-emerald-500/40",
              title: liveStatus === "fading-in" ? "VUELVE LA GUITARRA GUÍA..." : "GUÍA ACTIVA",
              subtitle: "Cante y guitarra sonando juntos · Atento al siguiente corte",
              icon: <Headphones className="w-7 h-7 text-emerald-400" />,
            };

  const gainPct = Math.round(liveGain * 100);

  return (
    <section
      className={`rounded-2xl border bg-gradient-to-br ${stageTheme.bg} ${stageTheme.border} p-4 sm:p-6 transition-all duration-300 space-y-5`}
    >
      {/* Top Stats Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold tracking-wide bg-zinc-900/90 border border-zinc-700 text-amber-300">
            <Dices className="w-3.5 h-3.5" />
            PARTIDA #{roundNumber}
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-zinc-900/90 border border-zinc-800 text-zinc-200">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            Retos: {completedSoloChallenges} / {totalSoloChallenges}
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-zinc-900/90 border border-zinc-800 text-zinc-200 font-mono">
            <Timer className="w-3.5 h-3.5 text-orange-400" />
            Solo: {formatSeconds(soloSecondsSoFar)}
          </span>
        </div>

        {/* Live Guitar Gain Meter */}
        <div className="flex items-center gap-2.5 min-w-[175px]">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Guitarra
          </span>
          <div className="flex-1 h-2.5 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-75 ${
                gainPct <= 18
                  ? "bg-gradient-to-r from-red-500 to-orange-500"
                  : gainPct < 85
                    ? "bg-gradient-to-r from-amber-500 to-yellow-400"
                    : "bg-gradient-to-r from-emerald-500 to-amber-400"
              }`}
              style={{ width: `${Math.max(4, gainPct)}%` }}
            />
          </div>
          <span className="text-xs font-mono font-bold text-zinc-200 w-9 text-right">
            {gainPct}%
          </span>
        </div>
      </div>

      {/* Hero Live Status Stage */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 py-1">
        <div className="flex items-center gap-4">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${stageTheme.badgeBg}`}
          >
            {stageTheme.icon}
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              {stageTheme.title}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-300 mt-0.5">{stageTheme.subtitle}</p>
          </div>
        </div>

        {/* Primary Game Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onTogglePlay}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isPlaying
                ? "bg-amber-400 text-zinc-950 hover:bg-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.35)]"
                : "bg-gradient-to-r from-amber-500 to-orange-500 text-zinc-950 hover:from-amber-400 hover:to-orange-400 shadow-[0_0_24px_rgba(245,158,11,0.35)]"
            }`}
          >
            {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
            {isPlaying ? "Pausa" : "Jugar"}
          </button>

          <button
            type="button"
            disabled={!hasTracks}
            onClick={onNewRound}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 hover:border-amber-400/60 text-amber-200 transition cursor-pointer disabled:opacity-40"
            title="Generar nuevas entradas y salidas aleatorias (tecla N)"
          >
            <Dices className="w-4 h-4" />
            Nueva partida
          </button>

          <button
            type="button"
            disabled={!hasTracks}
            onClick={onToggleSurprise}
            className={`inline-flex items-center justify-center gap-2 px-3.5 py-3 rounded-xl font-semibold text-sm border transition cursor-pointer disabled:opacity-40 ${
              surpriseMode
                ? "bg-red-500/20 border-red-400/70 text-red-200"
                : "bg-zinc-900/90 border-zinc-700 text-zinc-300 hover:border-zinc-500"
            }`}
            title="Ocultar el mapa de cortes en la onda para tocar 100 % de oído (tecla S)"
          >
            {surpriseMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            <span className="hidden sm:inline">{surpriseMode ? "Sorpresa ON" : "Modo sorpresa"}</span>
          </button>

          {hasOriginal && (
            <button
              type="button"
              onClick={onToggleCompareOriginal}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl font-semibold text-sm border transition cursor-pointer ${
                compareOriginal
                  ? "bg-sky-500/25 border-sky-400 text-sky-200"
                  : "bg-zinc-900/90 border-zinc-700 text-zinc-300 hover:border-sky-500/50"
              }`}
              title="Comparar A/B con la canción original"
            >
              <ArrowLeftRight className="w-4 h-4" />
              Original
            </button>
          )}
        </div>
      </div>

      {compas}

      {/* 1-Click Difficulty Preset Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-white/10">
        {(["facil", "normal", "pro"] as DifficultyPresetId[]).map((id) => {
          const preset = DIFFICULTY_PRESETS[id];
          const isActive = activePreset === id;
          const dotColor =
            id === "facil" ? "bg-emerald-400" : id === "normal" ? "bg-amber-400" : "bg-red-500";
          const activeClasses =
            id === "facil"
              ? "bg-emerald-500/15 border-emerald-400/70 text-emerald-100"
              : id === "normal"
                ? "bg-amber-500/15 border-amber-400/70 text-amber-100"
                : "bg-red-500/15 border-red-400/70 text-red-100";

          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectPreset(id)}
              className={`text-left rounded-xl px-3.5 py-2.5 border transition cursor-pointer ${
                isActive
                  ? activeClasses
                  : "bg-zinc-950/60 border-zinc-800 hover:border-zinc-600 text-zinc-300"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${dotColor}`} />
                <span className="font-bold text-sm">{preset.label}</span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">{preset.subtitle}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
};
