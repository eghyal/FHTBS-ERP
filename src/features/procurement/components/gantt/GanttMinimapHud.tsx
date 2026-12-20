import React, { useEffect, useMemo, useRef, memo } from "react";
import type { WaveBottleneckMetric } from "@/features/procurement/components/WaveBottleneckInsightPanel";
import type { EffectiveWaveDates, WaveGanttRow } from "./ganttTypes";

interface GanttMinimapHudProps {
  waves: WaveGanttRow[];
  liveMetrics: WaveBottleneckMetric[];
  selectedWaveNumbers: number[];
  zoomLevel: number;
  viewportThumb: { leftPct: number; widthPct: number };
  getEffectiveWaveDates: (w: WaveGanttRow) => EffectiveWaveDates;
  getPct: (isoDate?: string | null) => number;
  onJumpToRatio: (clickRatio: number) => void;
}

export const GanttMinimapHud: React.FC<GanttMinimapHudProps> = memo(({
  waves,
  liveMetrics,
  selectedWaveNumbers,
  zoomLevel,
  viewportThumb,
  getEffectiveWaveDates,
  getPct,
  onJumpToRatio,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const metricsByWave = useMemo(() => {
    const m = new Map<number, WaveBottleneckMetric>();
    for (let i = 0; i < liveMetrics.length; i++) {
      m.set(liveMetrics[i].waveNumber, liveMetrics[i]);
    }
    return m;
  }, [liveMetrics]);

  const selectedSet = useMemo(() => new Set(selectedWaveNumbers), [selectedWaveNumbers]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || waves.length === 0) return;

    const cssWidth = Math.max(160, canvas.clientWidth || 190);
    const cssHeight = Math.max(40, canvas.clientHeight || 48);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const isDark =
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark");

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const barH = 6;
    const count = waves.length;
    for (let idx = 0; idx < count; idx++) {
      const w = waves[idx];
      const eff = getEffectiveWaveDates(w);
      const sPct = getPct(eff.orderDate);
      const ePct = getPct(eff.arrivalDate);
      const wPct = Math.max(4, ePct - sPct);
      const bopStartPct = getPct(w.production_need_date || eff.arrivalDate);
      const topPct = (idx / count) * 84 + 6;

      const x = (sPct / 100) * cssWidth;
      const bw = Math.max(3, (wPct / 100) * cssWidth);
      const y = (topPct / 100) * cssHeight;

      const metric = metricsByWave.get(w.wave_number);
      const isSel = selectedSet.has(w.wave_number);

      if (isSel) {
        ctx.fillStyle = isDark ? "#f5f5f4" : "#1c1917";
      } else if (metric?.severity === "CRITICAL") {
        ctx.fillStyle = "#f43f5e";
      } else if (metric?.severity === "WARNING") {
        ctx.fillStyle = "#f59e0b";
      } else {
        ctx.fillStyle = "#10b981";
      }

      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(x, y, bw, barH, 1.5);
      } else {
        ctx.rect(x, y, bw, barH);
      }
      ctx.fill();

      // Tiny BOP need marker
      const bx = (bopStartPct / 100) * cssWidth;
      ctx.fillStyle = isDark ? "#d6d3d1" : "#44403c";
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(bx, y, 4, barH, 1);
      } else {
        ctx.rect(bx, y, 4, barH);
      }
      ctx.fill();
    }

    ctx.restore();
  }, [waves, metricsByWave, selectedSet, getEffectiveWaveDates, getPct]);

  if (waves.length === 0) return null;

  return (
    <div
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const clickRatio = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / rect.width),
        );
        onJumpToRatio(clickRatio);
      }}
      className="absolute bottom-4 right-4 z-30 pointer-events-auto w-44 sm:w-52 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border border-stone-300 dark:border-stone-700 rounded-xl p-2 shadow-lg cursor-pointer select-none"
      title="Interactive Minimap — Click anywhere to jump timeline viewport"
    >
      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-stone-500 dark:text-stone-400 mb-1">
        <span className="font-bold uppercase tracking-wider">
          Minimap Overview
        </span>
        <span>{zoomLevel}%</span>
      </div>
      <div className="relative h-12 bg-stone-100 dark:bg-stone-850 rounded border border-stone-200 dark:border-stone-800 overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full block pointer-events-none"
        />

        {/* Viewport Indicator Box */}
        <div
          style={{
            left: `${viewportThumb.leftPct}%`,
            width: `${viewportThumb.widthPct}%`,
          }}
          className="absolute top-0 bottom-0 border-2 border-stone-800 dark:border-stone-200 bg-stone-800/10 dark:bg-stone-200/10 rounded pointer-events-none"
        />
      </div>
    </div>
  );
});
