import { useEffect, useRef } from "react";
import type { CoreVisualState } from "../types";
import { formatTimer, stripEmojis } from "../utils/humanize";

interface JenPersonaFieldProps {
  state: CoreVisualState;
  audioLevelsRef: React.MutableRefObject<number[]>;
  spokenLine: string;
  recSeconds: number;
  onActivateVoice: () => void;
}

const STATE_META: Record<
  CoreVisualState,
  { tag: string; tone: "violet" | "cyan" | "crimson" }
> = {
  idle: { tag: "PRESENÇA ATIVA", tone: "violet" },
  listening: { tag: "CAPTURANDO VOZ", tone: "crimson" },
  transcribing: { tag: "DECODIFICANDO FALA", tone: "cyan" },
  thinking: { tag: "SINTETIZANDO PROJEÇÃO", tone: "cyan" },
  executing: { tag: "FOCO EM CURSO", tone: "crimson" },
  speaking: { tag: "RESPONDENDO", tone: "violet" },
  offline_shield: { tag: "SIGILO LOCAL", tone: "cyan" },
};

export function JenPersonaField({
  state,
  audioLevelsRef,
  spokenLine,
  recSeconds,
  onActivateVoice,
}: JenPersonaFieldProps) {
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

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 280;
      const cssH = canvas.clientHeight || 168;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const cur = stateRef.current;
      const levels = audioLevelsRef.current;
      let avgEnergy = 0;
      for (let i = 0; i < levels.length; i++) {
        avgEnergy += levels[i] ?? 0;
      }
      avgEnergy = levels.length > 0 ? avgEnergy / levels.length : 0;

      const speed =
        cur === "listening"
          ? 0.085
          : cur === "thinking" || cur === "transcribing"
            ? 0.075
            : cur === "speaking"
              ? 0.065
              : cur === "executing"
                ? 0.045
                : 0.025;
      phase += speed;

      const cx = cssW * 0.5;
      const cy = cssH * 0.5;

      // Ambient deep aura behind harmonic filaments
      const aura = ctx.createRadialGradient(cx, cy, 4, cx, cy, cssW * 0.48);
      if (cur === "listening") {
        aura.addColorStop(0, "rgba(255, 59, 92, 0.28)");
        aura.addColorStop(0.55, "rgba(157, 107, 255, 0.12)");
        aura.addColorStop(1, "rgba(6, 5, 11, 0)");
      } else if (cur === "thinking" || cur === "transcribing") {
        aura.addColorStop(0, "rgba(34, 227, 240, 0.26)");
        aura.addColorStop(0.55, "rgba(124, 58, 237, 0.16)");
        aura.addColorStop(1, "rgba(6, 5, 11, 0)");
      } else if (cur === "executing") {
        aura.addColorStop(0, "rgba(255, 59, 92, 0.2)");
        aura.addColorStop(0.5, "rgba(124, 58, 237, 0.18)");
        aura.addColorStop(1, "rgba(6, 5, 11, 0)");
      } else {
        aura.addColorStop(0, "rgba(157, 107, 255, 0.24)");
        aura.addColorStop(0.55, "rgba(34, 227, 240, 0.1)");
        aura.addColorStop(1, "rgba(6, 5, 11, 0)");
      }
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle architectural horizon axis
      ctx.strokeStyle = "rgba(157, 107, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(14, cy);
      ctx.lineTo(cssW - 14, cy);
      ctx.stroke();

      // Precision reticle diamond in the center (gives persona focal anchor)
      const pulseScale = 1 + avgEnergy * 0.55 + Math.sin(phase * 1.4) * 0.06;
      const rOuter = 24 * pulseScale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * (cur === "thinking" ? 0.6 : 0.12));
      ctx.strokeStyle =
        cur === "listening"
          ? "rgba(255, 59, 92, 0.55)"
          : cur === "thinking" || cur === "transcribing"
            ? "rgba(34, 227, 240, 0.65)"
            : "rgba(157, 107, 255, 0.42)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -rOuter);
      ctx.lineTo(rOuter, 0);
      ctx.lineTo(0, rOuter);
      ctx.lineTo(-rOuter, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // 5 Harmonic Neural Filaments (Violet / Cyan / Crimson)
      const ribbons = [
        {
          color:
            cur === "listening"
              ? "rgba(255, 59, 92, 0.92)"
              : "rgba(167, 123, 255, 0.92)",
          amp: 26,
          freq: 2.1,
          offset: 0,
          width: 2.1,
        },
        {
          color: "rgba(34, 227, 240, 0.85)",
          amp: 20,
          freq: 3.1,
          offset: 1.4,
          width: 1.6,
        },
        {
          color:
            cur === "executing" || cur === "listening"
              ? "rgba(255, 59, 92, 0.65)"
              : "rgba(124, 58, 237, 0.62)",
          amp: 15,
          freq: 4.3,
          offset: 2.7,
          width: 1.25,
        },
        {
          color: "rgba(34, 227, 240, 0.42)",
          amp: 30,
          freq: 1.5,
          offset: 3.8,
          width: 1.0,
        },
        {
          color: "rgba(255, 59, 92, 0.34)",
          amp: 11,
          freq: 5.2,
          offset: 5.1,
          width: 0.95,
        },
      ];

      const liveBoost =
        cur === "listening" || cur === "speaking"
          ? 0.65 + avgEnergy * 2.2
          : cur === "thinking" || cur === "transcribing"
            ? 1.15
            : 0.42;

      const steps = 64;
      for (const rib of ribbons) {
        ctx.beginPath();
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const x = 14 + t * (cssW - 28);
          // Smooth bell envelope so filaments taper cleanly to horizon edges
          const env = Math.pow(Math.sin(t * Math.PI), 1.65);
          const binIdx = Math.min(
            levels.length - 1,
            Math.floor(t * levels.length)
          );
          const binVal = levels[binIdx] ?? 0;
          const dynamicAmp = rib.amp * liveBoost * (1 + binVal * 1.4);
          const y =
            cy +
            Math.sin(t * Math.PI * rib.freq + phase * 1.7 + rib.offset) *
              dynamicAmp *
              env +
            Math.cos(t * Math.PI * (rib.freq * 0.5) - phase + rib.offset) *
              (dynamicAmp * 0.32) *
              env;

          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = rib.color;
        ctx.lineWidth = rib.width;
        ctx.stroke();
      }

      // Luminous inner core singularity dot
      const coreDot = ctx.createRadialGradient(cx, cy, 0, cx, cy, 7 + avgEnergy * 8);
      coreDot.addColorStop(
        0,
        cur === "listening" ? "#FF3B5C" : "#22E3F0"
      );
      coreDot.addColorStop(0.5, "rgba(167, 123, 255, 0.7)");
      coreDot.addColorStop(1, "rgba(167, 123, 255, 0)");
      ctx.fillStyle = coreDot;
      ctx.beginPath();
      ctx.arc(cx, cy, 7 + avgEnergy * 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioLevelsRef]);

  const meta = STATE_META[state];
  const cleanLine = stripEmojis(spokenLine);

  return (
    <section className={`persona-card tone-${meta.tone}`}>
      <div className="persona-header-bar">
        <span className={`signal-tag ${meta.tone}`}>
          <span className="signal-pulse" />
          {meta.tag}
        </span>
        <span className="persona-hotkey">
          {state === "listening" ? formatTimer(recSeconds) : "PAUSE / BREAK"}
        </span>
      </div>

      <button
        type="button"
        className="persona-canvas-trigger"
        onClick={onActivateVoice}
        title="Clique ou aperte Pause/Break em qualquer tela para falar com a Jen"
      >
        <canvas ref={canvasRef} className="persona-canvas" />
      </button>

      <div className="persona-voice-line">
        <p className="persona-subtitle">
          {cleanLine || "Pronta para projetar o que você precisar."}
        </p>
      </div>
    </section>
  );
}
