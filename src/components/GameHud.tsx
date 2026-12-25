import React from "react";
import { Play, Pause, Dices, Flame, Headphones, Guitar } from "lucide-react";
import { type DifficultyPresetId, type LiveGuitarStatus } from "../audio/automation";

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
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onNewRound: () => void;
  onSelectPreset: (id: DifficultyPresetId) => void;
  compas?: React.ReactNode;
  speedControls?: React.ReactNode;
  /** Defaults keep the Tientos HUD exactly as it was. */
  song?: "tientos" | "zapateao";
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, "0")}`;
}

const DIFFICULTY_COPY: Record<DifficultyPresetId, { name: string; hint: string }> = {
  facil: { name: "Suave", hint: "Retos cortos, más guía" },
  normal: { name: "Compás", hint: "Equilibrado, ~12 s" },
  pro: { name: "Tablao", hint: "Sorpresa, sin ver el mapa" },
};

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
  onTogglePlay,
  onNewRound,
  onSelectPreset,
  currentTime,
  duration,
  onSeek,
  compas,
  speedControls,
  song = "tientos",
}) => {
  const isSolo = hasTracks && (liveStatus === "solo" || liveStatus === "fading-out");
  const isInstrumental = hasTracks && liveStatus === "instrumental";
  const zapateao = song === "zapateao";
  const finished = !zapateao && currentTime >= 387;
  const tangos = !zapateao && currentTime >= 275 && !finished;

  const palo = zapateao
    ? { label: "Zapateao · ~98 BPM", tone: "border-[rgba(245,199,104,0.28)] bg-[#2a1c18] text-[#f5c768]" }
    : finished
    ? { label: "Final", tone: "border-[rgba(245,199,104,0.28)] text-[#b8a596]" }
    : tangos
      ? { label: "Tangos · 156 BPM", tone: "border-[#e6a83a]/70 bg-[#e6a83a]/15 text-[#f5c768] shadow-[0_0_18px_rgba(230,168,58,0.28)]" }
      : { label: "Tientos · 94 BPM", tone: "border-[rgba(245,199,104,0.28)] bg-[#2a1c18] text-[#f5c768]" };

  const stageTientos = !hasTracks
    ? {
        title: "PREPARANDO LOS TIENTOS",
        subtitle: "El cante no para. La guitarra entra y sale al azar.",
        glow: "shadow-[0_0_0_1px_rgba(245,199,104,0.14)]",
        icon: <Guitar className="w-7 h-7 text-[#f5c768]" />,
      }
    : !isPlaying
      ? {
          title: "LISTO PARA TOCAR",
          subtitle: "Pulsa Jugar. Cuando la guitarra se vaya, tocas tú.",
          glow: "shadow-[0_0_0_1px_rgba(245,199,104,0.16)]",
          icon: <Guitar className="w-7 h-7 text-[#f5c768]" />,
        }
      : isSolo
        ? {
            title: liveStatus === "fading-out" ? "LA GUITARRA SALE… ¡PREPÁRATE!" : "¡TU TURNO! TOCA SOLO",
            subtitle: "El cante sigue. Mantén el compás.",
            glow: "shadow-[0_0_48px_rgba(224,36,60,0.38)] ring-2 ring-[#ff3b52]/70",
            icon: <Flame className="w-7 h-7 text-[#ff3b52] animate-pulse" />,
          }
        : isInstrumental
          ? {
              title: "TRAMO INSTRUMENTAL",
              subtitle: "Sin cante · la guitarra se queda.",
              glow: "shadow-[0_0_28px_rgba(250,243,232,0.08)]",
              icon: <Guitar className="w-7 h-7 text-[#faf3e8]" />,
            }
          : {
              title: "GUÍA ACTIVA",
              subtitle: "Cante y guitarra juntos. Atento al siguiente corte.",
              glow: "shadow-[0_0_36px_rgba(230,168,58,0.28)]",
              icon: <Headphones className="w-7 h-7 text-[#f5c768]" />,
            };


  const stage = zapateao
    ? {
        ...stageTientos,
        subtitle: !hasTracks
          ? "El zapateado sigue. La guitarra entra y sale al azar."
          : !isPlaying
            ? "Pulsa Jugar. Cuando la guitarra se vaya, tocas tú."
            : isSolo
              ? "El zapateado sigue. Mantén el pulso."
              : isInstrumental
                ? "La guitarra se queda. Sigue el pulso."
                : "Guitarra y zapateado juntos. Atento al siguiente corte.",
      }
    : stageTientos;

  const gainPct = Math.round(liveGain * 100);
  const timeline = duration > 1 ? duration : 396.68;
  const markerLeft = Math.min(96, Math.max(8, (275 / timeline) * 100));

  return (
    <section
      className={`relative overflow-hidden rounded-[28px] border border-[rgba(245,199,104,0.16)] bg-[linear-gradient(180deg,rgba(42,26,22,0.92),rgba(14,9,8,0.96))] p-4 sm:p-6 space-y-5 transition-shadow duration-300 ${stage.glow}`}
    >
      <div className="tablao-motif pointer-events-none absolute inset-0 opacity-70" />
      <div className="relative space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold tracking-wide ${palo.tone}`}>
            {palo.label}
          </span>
          <span className="inline-flex items-center rounded-full border border-[rgba(245,199,104,0.18)] bg-black/20 px-3 py-1 text-xs font-semibold text-[#faf3e8]">
            {stage.title}
          </span>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-black/25 border border-[rgba(245,199,104,0.16)] flex items-center justify-center shrink-0">
            {stage.icon}
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-[1.7rem] sm:text-4xl leading-none tracking-tight text-[#faf3e8]">
              {stage.title}
            </h2>
            <p className="text-xs sm:text-sm text-[#b8a596] mt-1.5">{stage.subtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-[11px] uppercase tracking-[0.16em] text-[#b8a596] font-semibold">Guitarra</span>
          <div className="flex-1 h-2.5 rounded-full bg-black/35 border border-[rgba(245,199,104,0.12)] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-75 ${
                gainPct <= 18 ? "bg-[#e0243c]" : "bg-gradient-to-r from-[#e6a83a] to-[#f5c768]"
              }`}
              style={{ width: `${Math.max(3, gainPct)}%` }}
            />
          </div>
          <span className="font-mono text-xs font-bold text-[#faf3e8] w-10 text-right">{gainPct}%</span>
        </div>

        {compas}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-xs text-[#b8a596]">
            <span>{formatClock(currentTime)}</span>
            <span>{formatClock(duration || 396)}</span>
          </div>
          <div className="relative pt-4">
            {!zapateao && (
            <button
              type="button"
              disabled={!hasTracks || duration <= 0}
              onClick={() => onSeek(275)}
              className="absolute -top-0.5 -translate-x-1/2 text-[10px] font-bold text-[#f5c768] cursor-pointer disabled:opacity-40"
              style={{ left: `${markerLeft}%` }}
              title="Ir al cambio a tangos, 4:35"
            >
              4:35 Tangos
            </button>
            )}
            {!zapateao && (
            <span
              className="pointer-events-none absolute top-4 h-3 w-px bg-[#f5c768]"
              style={{ left: `${markerLeft}%` }}
            />
            )}
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 396}
              step={0.05}
              value={Math.min(currentTime, duration || 396)}
              disabled={!hasTracks}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="scrub"
              aria-label="Línea de tiempo"
            />
          </div>
        </div>

        <div className="flex items-stretch gap-2">
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onTogglePlay}
            className="flex-[1.6] inline-flex items-center justify-center gap-2 min-h-14 px-6 rounded-full font-extrabold text-base tracking-wide bg-[#e0243c] hover:bg-[#ff3b52] text-[#faf3e8] shadow-[0_10px_28px_rgba(224,36,60,0.38)] transition cursor-pointer disabled:opacity-40"
          >
            {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
            {isPlaying ? "PAUSA" : "JUGAR"}
          </button>
          <button
            type="button"
            disabled={!hasTracks}
            onClick={onNewRound}
            className="flex-1 inline-flex items-center justify-center gap-2 min-h-14 px-3 rounded-full font-bold text-sm bg-transparent border border-[rgba(245,199,104,0.28)] text-[#f5c768] hover:bg-[#e6a83a]/10 transition cursor-pointer disabled:opacity-40"
          >
            <Dices className="w-4 h-4" />
            Nueva partida
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(["facil", "normal", "pro"] as DifficultyPresetId[]).map((id) => {
            const copy = DIFFICULTY_COPY[id];
            const isActive = activePreset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectPreset(id)}
                className={`text-left rounded-2xl px-2.5 sm:px-3.5 py-2.5 border transition cursor-pointer ${
                  isActive
                    ? "bg-[#e6a83a]/15 border-[#e6a83a]/70 text-[#faf3e8]"
                    : "bg-black/20 border-[rgba(245,199,104,0.12)] text-[#b8a596]"
                }`}
              >
                <span className="block font-bold text-sm text-[#faf3e8]">{copy.name}</span>
                <span className="block text-[10px] sm:text-[11px] mt-0.5 leading-snug">{copy.hint}</span>
              </button>
            );
          })}
        </div>

        {speedControls}

        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[rgba(245,199,104,0.12)] bg-black/20 px-2 py-2.5 text-center">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#b8a596]">Partida</p>
            <p className="font-mono text-sm font-bold text-[#faf3e8]">#{roundNumber}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#b8a596]">Retos superados</p>
            <p className="font-mono text-sm font-bold text-[#faf3e8]">
              {completedSoloChallenges} / {totalSoloChallenges}
            </p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#b8a596]">Tiempo solo</p>
            <p className="font-mono text-sm font-bold text-[#faf3e8]">{formatClock(soloSecondsSoFar)}</p>
          </div>
        </div>
      </div>
    </section>
  );
};
