import { useEffect, useRef } from "react";
import type { CoreVisualState } from "../types";

interface HologramCoreProps {
  state: CoreVisualState;
  audioLevelsRef: React.MutableRefObject<number[]>;
  headline: string;
  subtitle: string;
  recSeconds: number;
  onCoreClick: () => void;
}

interface StateStyle {
  label: string;
  rgb: [number, number, number];
  speed: number;
  baseWaveAmp: number;
  badgeClass: string;
}

const STATE_STYLES: Record<CoreVisualState, StateStyle> = {
  idle: {
    label: "EM ESPERA",
    rgb: [56, 189, 248],
    speed: 0.55,
    baseWaveAmp: 5,
    badgeClass: "core-badge cyan",
  },
  listening: {
    label: "OUVINDO VOCÊ",
    rgb: [34, 211, 238],
    speed: 1.75,
    baseWaveAmp: 22,
    badgeClass: "core-badge live",
  },
  transcribing: {
    label: "TRANSCREVENDO",
    rgb: [129, 140, 248],
    speed: 2.2,
    baseWaveAmp: 14,
    badgeClass: "core-badge indigo",
  },
  thinking: {
    label: "ANALISANDO",
    rgb: [167, 139, 250],
    speed: 2.5,
    baseWaveAmp: 13,
    badgeClass: "core-badge indigo",
  },
  executing: {
    label: "EXECUTANDO",
    rgb: [245, 185, 66],
    speed: 1.85,
    baseWaveAmp: 15,
    badgeClass: "core-badge gold",
  },
  speaking: {
    label: "FALANDO",
    rgb: [56, 189, 248],
    speed: 1.45,
    baseWaveAmp: 20,
    badgeClass: "core-badge cyan",
  },
  offline_shield: {
    label: "ESCUDO OFFLINE",
    rgb: [52, 211, 153],
    speed: 0.85,
    baseWaveAmp: 9,
    badgeClass: "core-badge emerald",
  },
};

export function HologramCore({
  state,
  audioLevelsRef,
  headline,
  subtitle,
  recSeconds,
  onCoreClick,
}: HologramCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreVisualState>(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let currentRgb: [number, number, number] = [...STATE_STYLES[stateRef.current].rgb];

    const render = () => {
      const cfg = STATE_STYLES[stateRef.current] ?? STATE_STYLES.idle;
      // Smooth color interpolation for fluid transitions
      currentRgb = [
        currentRgb[0] + (cfg.rgb[0] - currentRgb[0]) * 0.08,
        currentRgb[1] + (cfg.rgb[1] - currentRgb[1]) * 0.08,
        currentRgb[2] + (cfg.rgb[2] - currentRgb[2]) * 0.08,
      ];
      const r = Math.round(currentRgb[0]);
      const g = Math.round(currentRgb[1]);
      const b = Math.round(currentRgb[2]);

      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;

      ctx.clearRect(0, 0, w, h);
      phase += 0.018 * cfg.speed;

      const levels = audioLevelsRef.current;
      let energyAvg = 0;
      for (let i = 0; i < levels.length; i++) {
        energyAvg += levels[i] ?? 0;
      }
      energyAvg = levels.length > 0 ? energyAvg / levels.length : 0;

      // Ambient reactor glow
      const glowRadius = 132 + energyAvg * 24;
      const glow = ctx.createRadialGradient(cx, cy, 14, cx, cy, glowRadius);
      glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${0.34 + energyAvg * 0.25})`);
      glow.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.10)`);
      glow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, glowRadius, 0, Math.PI * 2);
      ctx.fill();

      // Outer 60-tick tactical compass ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.22);
      for (let i = 0; i < 60; i++) {
        const ang = (i / 60) * Math.PI * 2;
        const major = i % 5 === 0;
        const r1 = 122;
        const r2 = major ? 132 : 127;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${major ? 0.68 : 0.24})`;
        ctx.lineWidth = major ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
        ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2);
        ctx.stroke();
      }
      ctx.restore();

      // Counter-rotating segmented arc ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.52);
      ctx.lineWidth = 2.8;
      for (let s = 0; s < 4; s++) {
        const start = s * (Math.PI / 2) + 0.2;
        const end = start + Math.PI / 3;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.78)`;
        ctx.beginPath();
        ctx.arc(0, 0, 104, start, end);
        ctx.stroke();
      }
      ctx.restore();

      // Radial 48-bar real audio spectrum ring (live mic + Jen TTS voice)
      ctx.save();
      ctx.translate(cx, cy);
      const bars = 48;
      const baseRadius = 74;
      const hasLiveAudio =
        (stateRef.current === "listening" || stateRef.current === "speaking") &&
        energyAvg > 0.015;

      for (let i = 0; i < bars; i++) {
        const ang = (i / bars) * Math.PI * 2 + phase * 0.16;
        const sample = levels[i % levels.length] ?? 0;
        const procedural = Math.abs(
          Math.sin(phase * 3.1 + i * 0.44) * Math.cos(phase * 1.7 - i * 0.26)
        );
        const amp = hasLiveAudio
          ? 5 + sample * 26 + procedural * 3
          : 4 + procedural * cfg.baseWaveAmp;
        const alpha = hasLiveAudio
          ? 0.42 + sample * 0.58
          : 0.36 + procedural * 0.52;

        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(1, alpha)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * baseRadius, Math.sin(ang) * baseRadius);
        ctx.lineTo(Math.cos(ang) * (baseRadius + amp), Math.sin(ang) * (baseRadius + amp));
        ctx.stroke();
      }
      ctx.restore();

      // Inner orbital precision ring + 3 nodes
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.88);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.52)`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let n = 0; n < 3; n++) {
        const a = (n / 3) * Math.PI * 2;
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.96)`;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 56, Math.sin(a) * 56, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Central pulsing nucleus
      const pulse = 1 + Math.sin(phase * 2.4) * 0.05 + energyAvg * 0.14;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(pulse, pulse);
      const coreGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 34);
      coreGrad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      coreGrad.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, 0.88)`);
      coreGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.10)`);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#040914";
      ctx.font = '700 12px "Segoe UI", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("J.E.N.", 0, 0);
      ctx.restore();

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [audioLevelsRef]);

  const currentStyle = STATE_STYLES[state] ?? STATE_STYLES.idle;

  return (
    <div className="core-stage">
      <div className="core-header-row">
        <div>
          <div className="hud-kicker">NÚCLEO HOLOGRÁFICO</div>
          <div className="core-headline">{headline}</div>
        </div>
        <span className={currentStyle.badgeClass}>
          {state === "listening"
            ? `${currentStyle.label} ${String(Math.floor(recSeconds / 60)).padStart(2, "0")}:${String(recSeconds % 60).padStart(2, "0")}`
            : currentStyle.label}
        </span>
      </div>

      <button
        type="button"
        className="core-canvas-btn"
        onClick={onCoreClick}
        title="Clique no núcleo ou aperte Pause/Break em qualquer tela para falar com a Jen"
      >
        <canvas ref={canvasRef} width={300} height={300} className="core-canvas" />
      </button>

      <div className="core-subtitle">{subtitle}</div>
    </div>
  );
}
