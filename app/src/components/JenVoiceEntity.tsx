import { useEffect, useRef } from "react";
import type { CoreVisualState } from "../types";
import { formatTimer, stripEmojis } from "../utils/humanize";

interface JenVoiceEntityProps {
  state: CoreVisualState;
  mode: "hero" | "horizon";
  audioLevelsRef: React.MutableRefObject<number[]>;
  spokenLine: string;
  recSeconds: number;
  onActivateVoice: () => void;
}

const STATE_LABEL: Record<CoreVisualState, string> = {
  idle: "Pronta",
  listening: "Ouvindo você",
  transcribing: "Decodificando fala",
  thinking: "Organizando resposta",
  executing: "Foco ativo",
  speaking: "Falando",
  offline_shield: "Só no seu computador",
};

export function JenVoiceEntity({
  state,
  mode,
  audioLevelsRef,
  spokenLine,
  recSeconds,
  onActivateVoice,
}: JenVoiceEntityProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreVisualState>(state);
  const modeRef = useRef<"hero" | "horizon">(mode);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  stateRef.current = state;
  modeRef.current = mode;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointerRef.current = {
        x: (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2,
        y: (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2,
      };
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothEnergy = 0;

    // Pre-seed subtle harmonic particles
    const dust = Array.from({ length: 46 }, (_, i) => ({
      u: (i + 0.5) / 46,
      speed: 0.35 + ((i * 37) % 100) / 140,
      offset: i * 1.37,
      radius: 0.9 + ((i * 19) % 10) * 0.14,
      tone: i % 3 === 0 ? "cyan" : i % 5 === 0 ? "crimson" : "violet",
    }));

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 860;
      const cssH = canvas.clientHeight || (modeRef.current === "hero" ? 340 : 104);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const cur = stateRef.current;
      const isHero = modeRef.current === "hero";
      const levels = audioLevelsRef.current;

      let rawEnergy = 0;
      for (let i = 0; i < levels.length; i++) {
        rawEnergy += levels[i] ?? 0;
      }
      rawEnergy = levels.length > 0 ? rawEnergy / levels.length : 0;
      smoothEnergy += (rawEnergy - smoothEnergy) * 0.16;

      const baseSpeed =
        cur === "listening"
          ? 0.068
          : cur === "thinking" || cur === "transcribing"
            ? 0.082
            : cur === "speaking"
              ? 0.056
              : cur === "executing"
                ? 0.038
                : 0.022;
      phase += baseSpeed;

      const px = pointerRef.current.x * (isHero ? 16 : 5);
      const py = pointerRef.current.y * (isHero ? 10 : 3);
      const cx = cssW * 0.5 + px;
      const cy = cssH * 0.5 + py;

      // Deep volumetric atmosphere (single focused light source, zero flat halo ring)
      const bgGrad = ctx.createRadialGradient(
        cx,
        cy,
        6,
        cx,
        cy,
        isHero ? cssW * 0.44 : cssW * 0.34
      );
      if (cur === "listening") {
        bgGrad.addColorStop(0, "rgba(255, 42, 84, 0.28)");
        bgGrad.addColorStop(0.42, "rgba(139, 92, 246, 0.14)");
        bgGrad.addColorStop(1, "rgba(5, 4, 10, 0)");
      } else if (cur === "thinking" || cur === "transcribing") {
        bgGrad.addColorStop(0, "rgba(0, 229, 255, 0.24)");
        bgGrad.addColorStop(0.45, "rgba(139, 92, 246, 0.16)");
        bgGrad.addColorStop(1, "rgba(5, 4, 10, 0)");
      } else if (cur === "executing") {
        bgGrad.addColorStop(0, "rgba(255, 42, 84, 0.20)");
        bgGrad.addColorStop(0.48, "rgba(124, 58, 237, 0.14)");
        bgGrad.addColorStop(1, "rgba(5, 4, 10, 0)");
      } else {
        bgGrad.addColorStop(0, "rgba(139, 92, 246, 0.22)");
        bgGrad.addColorStop(0.42, "rgba(0, 229, 255, 0.10)");
        bgGrad.addColorStop(0.75, "rgba(255, 42, 84, 0.04)");
        bgGrad.addColorStop(1, "rgba(5, 4, 10, 0)");
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle central acoustic meridian line
      const axisGrad = ctx.createLinearGradient(0, cy, cssW, cy);
      axisGrad.addColorStop(0, "rgba(139, 92, 246, 0)");
      axisGrad.addColorStop(0.25, "rgba(139, 92, 246, 0.2)");
      axisGrad.addColorStop(0.5, "rgba(0, 229, 255, 0.35)");
      axisGrad.addColorStop(0.75, "rgba(255, 42, 84, 0.18)");
      axisGrad.addColorStop(1, "rgba(139, 92, 246, 0)");
      ctx.strokeStyle = axisGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(cssW, cy);
      ctx.stroke();

      // Volumetric 3D-perspective Harmonic Veil (12 layered strands)
      const strandCount = isHero ? 12 : 7;
      const span = cssW * (isHero ? 0.88 : 0.82);
      const startX = (cssW - span) * 0.5;
      const baseMaxAmp = isHero ? cssH * 0.36 : cssH * 0.34;
      const energyGain =
        cur === "listening" || cur === "speaking"
          ? 0.55 + smoothEnergy * 2.5
          : cur === "thinking" || cur === "transcribing"
            ? 0.92
            : 0.44;

      const samples = isHero ? 120 : 84;
      ctx.globalCompositeOperation = "lighter";

      for (let k = 0; k < strandCount; k++) {
        const depth = k / Math.max(1, strandCount - 1); // 0..1
        const centerFocus = 1 - Math.abs(depth - 0.5) * 1.4;
        const freq = 1.6 + depth * 2.8;
        const strandPhase = phase * (0.9 + depth * 0.7) + depth * Math.PI * 1.7;
        const strandAmp = baseMaxAmp * (0.38 + centerFocus * 0.65) * energyGain;

        let stroke: string;
        if (cur === "listening") {
          stroke =
            k % 3 === 0
              ? `rgba(255, 42, 84, ${0.26 + centerFocus * 0.52})`
              : k % 3 === 1
                ? `rgba(0, 229, 255, ${0.18 + centerFocus * 0.38})`
                : `rgba(167, 123, 255, ${0.16 + centerFocus * 0.34})`;
        } else if (cur === "thinking" || cur === "transcribing") {
          stroke =
            k % 2 === 0
              ? `rgba(0, 229, 255, ${0.22 + centerFocus * 0.5})`
              : `rgba(155, 107, 255, ${0.2 + centerFocus * 0.44})`;
        } else {
          stroke =
            k % 4 === 0
              ? `rgba(0, 229, 255, ${0.2 + centerFocus * 0.48})`
              : k % 4 === 3
                ? `rgba(255, 42, 84, ${0.14 + centerFocus * 0.34})`
                : `rgba(155, 107, 255, ${0.22 + centerFocus * 0.46})`;
        }

        ctx.beginPath();
        for (let s = 0; s <= samples; s++) {
          const t = s / samples;
          const x = startX + t * span;
          // Smooth sculpted Gaussian-like envelope peaking at center
          const bell = Math.pow(Math.sin(t * Math.PI), 2.1);
          const bin = Math.min(levels.length - 1, Math.floor(t * levels.length));
          const freqVal = levels[bin] ?? 0;

          const waveA = Math.sin(t * Math.PI * freq + strandPhase);
          const waveB = Math.cos(t * Math.PI * (freq * 1.65) - strandPhase * 0.85);
          const yOffset =
            (waveA * 0.72 + waveB * 0.28) *
            strandAmp *
            bell *
            (1 + freqVal * 1.45);

          const perspectiveY = (depth - 0.5) * (isHero ? 26 : 8) * bell;
          const y = cy + yOffset + perspectiveY;

          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 0.85 + centerFocus * (isHero ? 1.85 : 1.25);
        ctx.stroke();
      }

      // Live Acoustic Frequency Harmonics (crisp vertical resonance ticks along the meridian)
      const barCount = isHero ? 56 : 36;
      const barSpan = span * 0.74;
      const barStart = (cssW - barSpan) * 0.5;
      for (let b = 0; b < barCount; b++) {
        const t = b / (barCount - 1);
        const x = barStart + t * barSpan;
        const bell = Math.pow(Math.sin(t * Math.PI), 1.8);
        const bin = Math.min(levels.length - 1, Math.floor(t * levels.length));
        const val = levels[bin] ?? 0;
        const idleWave =
          0.14 +
          0.12 * Math.sin(phase * 1.8 + b * 0.42) +
          0.08 * Math.cos(phase * 1.1 - b * 0.27);
        const h =
          (isHero ? 54 : 22) *
          bell *
          (cur === "listening" || cur === "speaking"
            ? 0.25 + val * 1.75
            : idleWave * (cur === "thinking" ? 2.1 : 1));

        const grad = ctx.createLinearGradient(x, cy - h, x, cy + h);
        if (cur === "listening") {
          grad.addColorStop(0, "rgba(255, 42, 84, 0.85)");
          grad.addColorStop(0.5, "rgba(0, 229, 255, 0.95)");
          grad.addColorStop(1, "rgba(255, 42, 84, 0.85)");
        } else {
          grad.addColorStop(0, "rgba(155, 107, 255, 0.65)");
          grad.addColorStop(0.5, "rgba(0, 229, 255, 0.9)");
          grad.addColorStop(1, "rgba(255, 42, 84, 0.55)");
        }

        ctx.strokeStyle = grad;
        ctx.lineWidth = isHero ? 2 : 1.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x, cy - h);
        ctx.lineTo(x, cy + h);
        ctx.stroke();
      }

      // Specular floating particles orbiting the harmonic field (hero mode only)
      if (isHero) {
        for (const p of dust) {
          const t = (p.u + phase * 0.015 * p.speed) % 1;
          const x = startX + t * span;
          const bell = Math.pow(Math.sin(t * Math.PI), 1.4);
          const y =
            cy +
            Math.sin(t * Math.PI * 3 + phase * p.speed + p.offset) *
              (cssH * 0.36) *
              bell;
          const alpha = bell * (0.35 + smoothEnergy * 0.6);
          ctx.fillStyle =
            p.tone === "cyan"
              ? `rgba(0, 229, 255, ${alpha})`
              : p.tone === "crimson"
                ? `rgba(255, 42, 84, ${alpha * 0.85})`
                : `rgba(167, 123, 255, ${alpha})`;
          ctx.beginPath();
          ctx.arc(x, y, p.radius * (1 + smoothEnergy * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalCompositeOperation = "source-over";
      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioLevelsRef]);

  const cleanLine = stripEmojis(spokenLine);

  return (
    <div className={`jen-entity mode-${mode} state-${state}`}>
      <button
        type="button"
        className="jen-entity-stage"
        onClick={onActivateVoice}
        aria-label="Falar com a Jen"
        title="Clique ou aperte Pause/Break em qualquer tela para falar com a Jen"
      >
        <canvas ref={canvasRef} className="jen-entity-canvas" />
      </button>

      <div className="jen-entity-caption">
        <div className="jen-state-line">
          <span className={`jen-state-dot state-${state}`} />
          <span className="jen-state-text">
            {state === "listening"
              ? `Ouvindo você · ${formatTimer(recSeconds)}`
              : STATE_LABEL[state]}
          </span>
        </div>

        <p className="jen-spoken-subtitle">
          {cleanLine || "Estou aqui. Aperte Pause/Break ou diga o que precisa."}
        </p>

        {mode === "hero" && (
          <span className="jen-whisper-hint">
            {state === "listening"
              ? "Aperte Pause/Break novamente para enviar · Esc cancela"
              : "Clique na onda ou aperte Pause/Break em qualquer tela"}
          </span>
        )}
      </div>
    </div>
  );
}
