import React, { useEffect, useRef, useState } from "react";
import { EyeOff, ZoomIn, ZoomOut, RotateCcw, MousePointerClick } from "lucide-react";
import type { GainEnvelope, TimelineBlock } from "../audio/automation";
import type { VocalSegment } from "../audio/vad";

interface DualWaveformProps {
  voicePeaks: Float32Array | null;
  guitarPeaks: Float32Array | null;
  duration: number;
  currentTime: number;
  tempoChanges?: number[];
  vocalSegments: VocalSegment[];
  envelope: GainEnvelope | null;
  surpriseMode: boolean;
  loopEnabled: boolean;
  loopA: number | null;
  loopB: number | null;
  overrideCount: number;
  onSeek: (timeSec: number) => void;
  onToggleBlockOverride: (block: TimelineBlock) => void;
  onResetOverrides: () => void;
  onLoopChange: (a: number | null, b: number | null) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const DualWaveform: React.FC<DualWaveformProps> = ({
  voicePeaks,
  guitarPeaks,
  duration,
  currentTime,
  tempoChanges = [],
  vocalSegments,
  envelope,
  surpriseMode,
  loopEnabled,
  loopA,
  loopB,
  overrideCount,
  onSeek,
  onToggleBlockOverride,
  onResetOverrides,
  onLoopChange,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [editBlocksMode, setEditBlocksMode] = useState<boolean>(false);
  const [draggingHandle, setDraggingHandle] = useState<"A" | "B" | "seek" | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(800);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.max(320, Math.floor(entry.contentRect.width)));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canvasWidth = Math.max(containerWidth, Math.floor(containerWidth * zoom));
  const canvasHeight = 224;
  const rulerH = 22;
  const voiceTop = rulerH;
  const voiceH = 88;
  const gapH = 12;
  const guitarTop = voiceTop + voiceH + gapH;
  const guitarH = 92;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvasWidth * dpr;
    canvas.height = canvasHeight * dpr;
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${canvasHeight}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    // Time ruler
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, 0, canvasWidth, rulerH);
    ctx.strokeStyle = "#27272a";
    ctx.beginPath();
    ctx.moveTo(0, rulerH);
    ctx.lineTo(canvasWidth, rulerH);
    ctx.stroke();

    if (duration > 0) {
      const targetTicks = Math.max(6, Math.floor(canvasWidth / 90));
      const rawStep = duration / targetTicks;
      const niceSteps = [1, 2, 5, 10, 15, 20, 30, 60];
      const step = niceSteps.find((s) => s >= rawStep) ?? 60;
      ctx.fillStyle = "#71717a";
      ctx.font = "10px ui-monospace, SFMono-Regular, monospace";
      for (let t = 0; t <= duration; t += step) {
        const x = (t / duration) * canvasWidth;
        ctx.fillRect(x, rulerH - 5, 1, 5);
        ctx.fillText(formatTime(t), x + 3, 14);
      }
    }

    // Lane backgrounds
    ctx.fillStyle = "rgba(16, 185, 129, 0.04)";
    ctx.fillRect(0, voiceTop, canvasWidth, voiceH);
    ctx.fillStyle = "rgba(245, 158, 11, 0.04)";
    ctx.fillRect(0, guitarTop, canvasWidth, guitarH);

    // Center divider
    ctx.fillStyle = "#18181b";
    ctx.fillRect(0, voiceTop + voiceH, canvasWidth, gapH);

    // Highlight detected vocal segments in Voice lane
    if (duration > 0) {
      for (const seg of vocalSegments) {
        const x1 = (seg.start / duration) * canvasWidth;
        const x2 = (seg.end / duration) * canvasWidth;
        ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
        ctx.fillRect(x1, voiceTop, Math.max(1, x2 - x1), voiceH);
      }
    }

    // Draw Voice waveform
    if (voicePeaks && voicePeaks.length > 0) {
      const midY = voiceTop + voiceH / 2;
      const amp = (voiceH - 12) / 2;
      ctx.fillStyle = "#10b981";
      const bars = Math.min(canvasWidth, 1800);
      const barW = canvasWidth / bars;
      for (let i = 0; i < bars; i++) {
        const pIdx = Math.floor((i / bars) * voicePeaks.length);
        const v = Math.min(1, voicePeaks[pIdx] * 1.15);
        const h = Math.max(1, v * amp);
        ctx.fillRect(i * barW, midY - h, Math.max(1, barW - 0.5), h * 2);
      }
    }

    // Highlight Guitar automation blocks in Guitar lane (hidden if surpriseMode)
    if (duration > 0 && envelope && !surpriseMode) {
      for (const blk of envelope.blocks) {
        const x1 = (blk.start / duration) * canvasWidth;
        const x2 = (blk.end / duration) * canvasWidth;
        const w = Math.max(1, x2 - x1);
        if (blk.isVocal && blk.effectiveState === "off") {
          // Solo challenge (Guitar OFF while voice sings!)
          ctx.fillStyle = "rgba(239, 68, 68, 0.20)";
          ctx.fillRect(x1, guitarTop, w, guitarH);
          ctx.strokeStyle = "rgba(248, 113, 113, 0.45)";
          ctx.lineWidth = 1;
          ctx.strokeRect(x1 + 0.5, guitarTop + 0.5, Math.max(0, w - 1), guitarH - 1);
        } else if (blk.isVocal && blk.effectiveState === "on") {
          ctx.fillStyle = "rgba(245, 158, 11, 0.12)";
          ctx.fillRect(x1, guitarTop, w, guitarH);
        } else {
          // Instrumental (always ON)
          ctx.fillStyle = "rgba(139, 92, 246, 0.08)";
          ctx.fillRect(x1, guitarTop, w, guitarH);
        }

        if (blk.isOverridden && w > 12) {
          ctx.fillStyle = "#facc15";
          ctx.fillRect(x1 + 3, guitarTop + 3, 5, 5);
        }
      }
    }

    // Draw Guitar waveform
    if (guitarPeaks && guitarPeaks.length > 0) {
      const midY = guitarTop + guitarH / 2;
      const amp = (guitarH - 12) / 2;
      const bars = Math.min(canvasWidth, 1800);
      const barW = canvasWidth / bars;
      for (let i = 0; i < bars; i++) {
        const frac = i / bars;
        const pIdx = Math.floor(frac * guitarPeaks.length);
        const v = Math.min(1, guitarPeaks[pIdx] * 1.15);
        const h = Math.max(1, v * amp);

        if (!surpriseMode && envelope && duration > 0) {
          const t = frac * duration;
          const eIdx = Math.min(envelope.samples.length - 1, Math.floor(t / envelope.stepSec));
          const g = envelope.samples[eIdx] ?? 1;
          ctx.fillStyle = g < 0.35 ? "rgba(245, 158, 11, 0.25)" : "#f59e0b";
        } else {
          ctx.fillStyle = surpriseMode ? "rgba(245, 158, 11, 0.45)" : "#f59e0b";
        }
        ctx.fillRect(i * barW, midY - h, Math.max(1, barW - 0.5), h * 2);
      }
    }

    // Draw smooth automation gain curve over Guitar lane (hidden if surpriseMode)
    if (duration > 0 && envelope && !surpriseMode && envelope.samples.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      const stepPx = Math.max(1, Math.floor(canvasWidth / 900));
      for (let x = 0; x <= canvasWidth; x += stepPx) {
        const t = (x / canvasWidth) * duration;
        const idx = Math.min(envelope.samples.length - 1, Math.floor(t / envelope.stepSec));
        const g = envelope.samples[idx] ?? 1;
        const y = guitarTop + guitarH - 6 - g * (guitarH - 12);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Surprise mode veil on Guitar lane
    if (surpriseMode) {
      ctx.fillStyle = "rgba(9, 9, 11, 0.62)";
      ctx.fillRect(0, guitarTop, canvasWidth, guitarH);
      ctx.fillStyle = "#fbbf24";
      ctx.font = "bold 12px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        "MODO SORPRESA ACTIVO — MAPA DE GUITARRA OCULTO (¡TOCA DE OÍDO!)",
        canvasWidth / 2,
        guitarTop + guitarH / 2 + 4
      );
      ctx.textAlign = "left";
    }

    // Lane labels
    ctx.font = "bold 10px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = "rgba(9, 9, 11, 0.72)";
    ctx.fillRect(6, voiceTop + 5, 86, 16);
    ctx.fillStyle = "#34d399";
    ctx.fillText("CANTE / VOZ", 11, voiceTop + 16);

    ctx.fillStyle = "rgba(9, 9, 11, 0.72)";
    ctx.fillRect(6, guitarTop + 5, 114, 16);
    ctx.fillStyle = "#fbbf24";
    ctx.fillText("TOQUE / GUITARRA", 11, guitarTop + 16);

    // Loop A-B region
    if (duration > 0 && loopA !== null && loopB !== null && loopB > loopA) {
      const ax = (loopA / duration) * canvasWidth;
      const bx = (loopB / duration) * canvasWidth;
      ctx.fillStyle = loopEnabled ? "rgba(56, 189, 248, 0.14)" : "rgba(161, 161, 170, 0.08)";
      ctx.fillRect(ax, rulerH, bx - ax, canvasHeight - rulerH);

      ctx.strokeStyle = loopEnabled ? "#38bdf8" : "#71717a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, rulerH);
      ctx.lineTo(ax, canvasHeight);
      ctx.moveTo(bx, rulerH);
      ctx.lineTo(bx, canvasHeight);
      ctx.stroke();

      // A/B badges
      ctx.fillStyle = loopEnabled ? "#0284c7" : "#52525b";
      ctx.fillRect(ax - 8, 2, 16, 16);
      ctx.fillRect(bx - 8, 2, 16, 16);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 10px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("A", ax, 14);
      ctx.fillText("B", bx, 14);
      ctx.textAlign = "left";
    }

    // Playhead
    if (duration > 0) {
      if (duration > 0 && tempoChanges.length > 0) {
        ctx.save();
        ctx.strokeStyle = "rgba(196, 181, 253, 0.85)";
        ctx.fillStyle = "rgba(221, 214, 254, 0.95)";
        ctx.lineWidth = 1.25;
        ctx.setLineDash([5, 4]);
        ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
        for (const change of tempoChanges) {
          const x = (change / duration) * canvasWidth;
          ctx.beginPath();
          ctx.moveTo(x, rulerH);
          ctx.lineTo(x, canvasHeight);
          ctx.stroke();
          const label = "Cambio de ritmo · " + formatTime(change);
          const tw = ctx.measureText(label).width;
          const lx = Math.min(canvasWidth - tw - 6, Math.max(4, x + 5));
          ctx.fillText(label, lx, rulerH + 14);
        }
        ctx.restore();
      }

      const px = (currentTime / duration) * canvasWidth;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, canvasHeight);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();
    }
  }, [
    voicePeaks,
    guitarPeaks,
    duration,
    currentTime,
    tempoChanges,
    vocalSegments,
    envelope,
    surpriseMode,
    loopEnabled,
    loopA,
    loopB,
    canvasWidth,
  ]);

  const timeFromClientX = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || duration <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return (x / rect.width) * duration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (duration <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const t = timeFromClientX(e.clientX);

    // Check A/B handle hit
    if (loopA !== null && loopB !== null) {
      const ax = (loopA / duration) * rect.width;
      const bx = (loopB / duration) * rect.width;
      if (Math.abs(x - ax) <= 12) {
        setDraggingHandle("A");
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (Math.abs(x - bx) <= 12) {
        setDraggingHandle("B");
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }

    // If user clicked in Guitar lane with editBlocksMode (or Shift+Click) and not in surprise mode -> toggle override
    if (!surpriseMode && envelope && (editBlocksMode || e.shiftKey) && y >= guitarTop) {
      const blk = envelope.blocks.find((b) => t >= b.start && t <= b.end);
      if (blk) {
        onToggleBlockOverride(blk);
        return;
      }
    }

    setDraggingHandle("seek");
    canvas.setPointerCapture(e.pointerId);
    onSeek(t);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingHandle || duration <= 0) return;
    const t = timeFromClientX(e.clientX);
    if (draggingHandle === "seek") {
      onSeek(t);
    } else if (draggingHandle === "A" && loopB !== null) {
      onLoopChange(Math.min(t, loopB - 0.5), loopB);
    } else if (draggingHandle === "B" && loopA !== null) {
      onLoopChange(loopA, Math.max(t, loopA + 0.5));
    }
  };

  const handlePointerUp = () => {
    setDraggingHandle(null);
  };

  return (
    <div className="pedal-card rounded-2xl p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
            Voz ({vocalSegments.length} frases)
          </span>
          {!surpriseMode ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                Guía activa
              </span>
              <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
                ¡Tu turno! (sin guitarra)
              </span>
              <span className="inline-flex items-center gap-1.5 text-violet-400 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-400/70" />
                Instrumental (100 %)
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
              <EyeOff className="w-3.5 h-3.5" />
              Mapa oculto (Modo sorpresa)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!surpriseMode && (
            <button
              type="button"
              onClick={() => setEditBlocksMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                editBlocksMode
                  ? "bg-amber-500/20 border-amber-400 text-amber-200"
                  : "bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-zinc-500"
              }`}
              title="Al activarlo, pulsar en un tramo de guitarra lo enciende o silencia manualmente"
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              {editBlocksMode ? "Editando tramos" : "Editar tramos"}
            </button>
          )}
          {overrideCount > 0 && !surpriseMode && (
            <button
              type="button"
              onClick={onResetOverrides}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs bg-zinc-900 border border-zinc-700 text-yellow-300 hover:border-yellow-500/60"
              title="Restablecer ajustes manuales"
            >
              <RotateCcw className="w-3 h-3" />
              Reset ({overrideCount})
            </button>
          )}
          <div className="inline-flex items-center bg-zinc-900 border border-zinc-800 rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, z / 2))}
              disabled={zoom <= 1}
              className="p-1.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
              title="Alejar onda"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-xs font-mono text-zinc-400">{zoom}x</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(8, z * 2))}
              disabled={zoom >= 8}
              className="p-1.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
              title="Acercar onda"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="w-full overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`block touch-pan-x ${editBlocksMode && !surpriseMode ? "cursor-pointer" : "cursor-crosshair"}`}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] text-zinc-500">
        <span>
          {surpriseMode
            ? "Pulsa o arrastra para moverte por el tema."
            : editBlocksMode
              ? "Modo edición activo: pulsa cualquier tramo en la pista de Guitarra para activarlo o silenciarlo."
              : "Pulsa para buscar posición · Activa «Editar tramos» (o Shift + clic) para cambiar un tramo concreto."}
        </span>
        <span className="font-mono text-zinc-400">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
      </div>
    </div>
  );
};
