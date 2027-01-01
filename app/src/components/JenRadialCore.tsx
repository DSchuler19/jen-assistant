import { useEffect, useRef, type MutableRefObject } from "react";
import type { BrainStatusData, CoreVisualState } from "../types";
import { formatTimer, stripEmojis } from "../utils/humanize";

interface JenRadialCoreProps {
  state: CoreVisualState;
  audioLevelsRef: MutableRefObject<number[]>;
  spokenLine: string;
  recSeconds: number;
  activeSprintId: string | null;
  secondsLeft: number;
  airGap: boolean;
  brainStatus: BrainStatusData | null;
  liveConnected?: boolean;
  liveConnecting?: boolean;
  livePreferred?: boolean;
  onActivateVoice: () => void;
  onToggleOffline: () => void;
  onRingAction?: (
    action: "projects" | "focus" | "content" | "finance" | "privacy" | "memory"
  ) => void;
}

export function JenRadialCore({
  state,
  audioLevelsRef,
  spokenLine,
  recSeconds,
  activeSprintId,
  secondsLeft,
  airGap,
  brainStatus,
  liveConnected = false,
  liveConnecting = false,
  livePreferred = true,
  onActivateVoice,
  onToggleOffline,
}: JenRadialCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreVisualState>(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;
    let smoothEnergy = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = canvas.clientWidth || 440;
      const target = Math.round(size * dpr);
      if (canvas.width !== target || canvas.height !== target) {
        canvas.width = target;
        canvas.height = target;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cur = stateRef.current;
      const levels = audioLevelsRef.current;
      let rawEnergy = 0;
      for (let i = 0; i < levels.length; i++) rawEnergy += levels[i] ?? 0;
      rawEnergy = levels.length > 0 ? rawEnergy / levels.length : 0;
      smoothEnergy += (rawEnergy - smoothEnergy) * 0.22;

      const speed =
        cur === "listening"
          ? 0.055
          : cur === "thinking" || cur === "transcribing"
            ? 0.075
            : cur === "speaking"
              ? 0.048
              : 0.022;
      tick += speed;

      const cx = size * 0.5;
      const cy = size * 0.5;
      const apertureR = size * 0.228;

      // 1. Subtle deep arcane radial bloom inside obsidian aperture
      const coreGlow = ctx.createRadialGradient(cx, cy, 4, cx, cy, apertureR);
      if (cur === "listening") {
        coreGlow.addColorStop(0, "rgba(240, 200, 110, 0.22)");
        coreGlow.addColorStop(0.55, "rgba(56, 224, 255, 0.14)");
      } else {
        coreGlow.addColorStop(0, "rgba(64, 232, 255, 0.24)");
        coreGlow.addColorStop(0.55, "rgba(20, 140, 180, 0.10)");
      }
      coreGlow.addColorStop(1, "rgba(6, 13, 20, 0)");
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, apertureR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Horizontal glowing arcane energy beam extending cleanly to the cardinal pins
      const beamHalfW = size * 0.36;
      const beamGrad = ctx.createLinearGradient(
        cx - beamHalfW,
        cy,
        cx + beamHalfW,
        cy
      );
      beamGrad.addColorStop(0, "rgba(56, 224, 255, 0)");
      beamGrad.addColorStop(0.14, "rgba(56, 224, 255, 0.55)");
      beamGrad.addColorStop(0.5, "rgba(210, 252, 255, 0.96)");
      beamGrad.addColorStop(0.86, "rgba(56, 224, 255, 0.55)");
      beamGrad.addColorStop(1, "rgba(56, 224, 255, 0)");

      // Outer cyan beam bloom
      ctx.save();
      ctx.shadowColor =
        cur === "listening"
          ? "rgba(244, 208, 128, 0.85)"
          : "rgba(56, 224, 255, 0.95)";
      ctx.shadowBlur = 14;
      ctx.strokeStyle = beamGrad;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(cx - beamHalfW, cy);
      ctx.lineTo(cx + beamHalfW, cy);
      ctx.stroke();

      // White-hot core beam line
      ctx.shadowBlur = 4;
      ctx.strokeStyle = "rgba(232, 253, 255, 0.92)";
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(cx - beamHalfW * 0.82, cy);
      ctx.lineTo(cx + beamHalfW * 0.82, cy);
      ctx.stroke();
      ctx.restore();

      // 3. Symmetrical tapered live vertical waveform inside the aperture (exact reference silhouette)
      const waveSpan = apertureR * 1.88;
      const barCount = 57;
      const halfBars = Math.floor(barCount / 2);
      const stepX = waveSpan / (barCount - 1);
      const maxBarH = apertureR * 0.46;

      ctx.save();
      ctx.lineCap = "round";
      for (let i = 0; i < barCount; i++) {
        const distNorm = Math.abs(i - halfBars) / halfBars; // 0 at center, 1 at edges
        const x = cx - waveSpan * 0.5 + i * stepX;

        // Multi-lobe reference envelope: tall central peak + symmetric secondary shoulders
        const mainLobe = Math.exp(-Math.pow(distNorm * 2.55, 2));
        const shoulderLobe =
          0.56 * Math.exp(-Math.pow((distNorm - 0.44) * 5.2, 2));
        const outerLobe =
          0.26 * Math.exp(-Math.pow((distNorm - 0.76) * 6.5, 2));
        const envelope = Math.min(1, mainLobe + shoulderLobe + outerLobe);

        const bin = Math.min(
          levels.length - 1,
          Math.floor(distNorm * levels.length)
        );
        const audioVal = levels[bin] ?? 0;

        const organicOsc =
          0.62 +
          0.22 * Math.sin(tick * 2.3 + i * 0.48) +
          0.16 * Math.cos(tick * 1.7 - i * 0.85);

        const activityBoost =
          cur === "listening" || cur === "speaking"
            ? 0.45 + audioVal * 1.45 + smoothEnergy * 0.4
            : cur === "thinking" || cur === "transcribing"
              ? 0.58 + 0.42 * Math.abs(Math.sin(tick * 3.2 + i * 0.32))
              : organicOsc;

        const halfH = Math.max(
          1.4,
          maxBarH * envelope * Math.min(1.22, activityBoost)
        );

        const barGrad = ctx.createLinearGradient(x, cy - halfH, x, cy + halfH);
        if (cur === "listening") {
          barGrad.addColorStop(0, "rgba(103, 232, 249, 0.25)");
          barGrad.addColorStop(0.32, "rgba(103, 232, 249, 0.92)");
          barGrad.addColorStop(0.5, "rgba(255, 248, 220, 1)");
          barGrad.addColorStop(0.68, "rgba(240, 200, 110, 0.92)");
          barGrad.addColorStop(1, "rgba(200, 155, 60, 0.22)");
        } else {
          barGrad.addColorStop(0, "rgba(34, 211, 238, 0.18)");
          barGrad.addColorStop(0.28, "rgba(56, 224, 255, 0.88)");
          barGrad.addColorStop(0.5, "rgba(230, 253, 255, 1)");
          barGrad.addColorStop(0.72, "rgba(56, 224, 255, 0.88)");
          barGrad.addColorStop(1, "rgba(34, 211, 238, 0.18)");
        }

        ctx.shadowColor =
          cur === "listening"
            ? "rgba(240, 200, 110, 0.6)"
            : "rgba(56, 224, 255, 0.85)";
        ctx.shadowBlur = distNorm < 0.25 ? 10 : 5;
        ctx.strokeStyle = barGrad;
        ctx.lineWidth = distNorm < 0.2 ? 2.2 : 1.75;
        ctx.beginPath();
        ctx.moveTo(x, cy - halfH);
        ctx.lineTo(x, cy + halfH);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Subtle animated arcane cyan ring shimmer just inside the runic channel
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tick * 0.12);
      ctx.strokeStyle =
        cur === "listening"
          ? "rgba(240, 200, 110, 0.45)"
          : "rgba(86, 232, 255, 0.28)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([12, 28, 6, 36]);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioLevelsRef]);

  const liveReady = !airGap && Boolean(brainStatus?.hasGeminiKey) && livePreferred;
  const voiceTelemetry = liveConnecting
    ? "VOICE: CONECTANDO LIVE..."
    : liveConnected && state === "speaking"
      ? `VOICE: LIVE DUPLEX · FALANDO`
      : liveConnected
        ? `VOICE: LIVE DUPLEX · ${formatTimer(recSeconds)}`
        : state === "listening"
          ? `VOICE: LOCAL · ${formatTimer(recSeconds)}`
          : state === "transcribing"
            ? "VOICE: DECODIFICANDO"
            : state === "thinking"
              ? "VOICE: PROCESSANDO"
              : state === "speaking"
                ? "VOICE: FLASH TTS · FALANDO"
                : state === "offline_shield"
                  ? "VOICE: LOCAL · AIR-GAP"
                  : activeSprintId
                    ? `VOICE: ${liveReady ? "LIVE" : "LOCAL"} · ${formatTimer(secondsLeft)}`
                    : liveReady
                      ? "VOICE: LIVE DUPLEX · PAUSE"
                      : "VOICE: LOCAL PTT · PAUSE";

  const syncPct = airGap
    ? "100%"
    : brainStatus?.ollamaOnline || brainStatus?.hasGeminiKey
      ? "99.4%"
      : "98.2%";
  const flowLabel = airGap ? "AIR-GAP" : "ACTIVE";
  const latencyLabel = airGap ? "LOCAL" : "12ms";

  const isDefaultIdlePrompt = spokenLine.startsWith("Núcleo pronto.");
  const showWhisperPill =
    !isDefaultIdlePrompt ||
    state === "listening" ||
    state === "transcribing" ||
    state === "thinking" ||
    state === "speaking";

  return (
    <div className={`artificer-core-stage state-${state}`}>
      {/* Tilted elliptical orbital arcs passing gracefully behind the medallion */}
      <svg
        className="artificer-orbital-arcs"
        viewBox="0 0 640 580"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="orbitGold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ecd29a" stopOpacity="0.12" />
            <stop offset="45%" stopColor="#e5c57e" stopOpacity="0.58" />
            <stop offset="75%" stopColor="#6ce6ff" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#c59d52" stopOpacity="0.08" />
          </linearGradient>
        </defs>
        <g transform="translate(320 285) rotate(-32)">
          <ellipse
            cx="0"
            cy="0"
            rx="276"
            ry="88"
            fill="none"
            stroke="url(#orbitGold)"
            strokeWidth="1.2"
          />
          <ellipse
            cx="0"
            cy="0"
            rx="262"
            ry="76"
            fill="none"
            stroke="#c59d52"
            strokeOpacity="0.22"
            strokeWidth="0.8"
            strokeDasharray="4 6"
          />
          <circle cx="-238" cy="43" r="3" fill="#e8cd8e" opacity="0.85" />
          <circle cx="244" cy="-38" r="2.4" fill="#67e8f9" opacity="0.85" />
        </g>
        <g transform="translate(320 285) rotate(24)">
          <ellipse
            cx="0"
            cy="0"
            rx="252"
            ry="66"
            fill="none"
            stroke="#c59d52"
            strokeOpacity="0.2"
            strokeWidth="0.9"
          />
        </g>
      </svg>

      {/* True 1:1 Circular 3D Brushed-Brass Medallion + Concentric Arch Title + Live Waveform */}
      <button
        type="button"
        className="artificer-medallion-btn"
        onClick={onActivateVoice}
        aria-label="Ativar comando de voz da Jen (Pause/Break)"
        title="Clique ou aperte Pause/Break em qualquer tela para falar com a Jen"
      >
        {/* Concentric SVG layer: Arched Title + Inner Voice Telemetry (always proportionally locked!) */}
        <svg
          className="artificer-medallion-svg"
          viewBox="0 0 500 500"
          aria-hidden="true"
        >
          <defs>
            <path
              id="artificerCoreArchPath"
              d="M 46 112 A 246 246 0 0 1 454 112"
            />
            <linearGradient
              id="archGoldText"
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor="#fdf3d2" />
              <stop offset="48%" stopColor="#e0bc74" />
              <stop offset="100%" stopColor="#9c7838" />
            </linearGradient>
          </defs>
          <text
            fill="url(#archGoldText)"
            fontSize="26.5"
            fontWeight="700"
            letterSpacing="3.2"
            fontFamily="'Cinzel', Georgia, serif"
            className="medallion-arch-text"
          >
            <textPath
              href="#artificerCoreArchPath"
              startOffset="50%"
              textAnchor="middle"
            >
              J.E.N. · ARTIFICER CORE
            </textPath>
          </text>
        </svg>

        <img
          src="/artificer/core-medallion.png"
          alt=""
          className="artificer-medallion-plate"
          draggable={false}
        />
        <canvas ref={canvasRef} className="artificer-wave-canvas" />

        {/* Voice Telemetry SVG locked cleanly inside the dark obsidian aperture */}
        <svg
          className="artificer-medallion-status-svg"
          viewBox="0 0 500 500"
          aria-hidden="true"
        >
          <text
            x="250"
            y="322"
            textAnchor="middle"
            fill="rgba(218, 240, 252, 0.9)"
            fontSize="11.5"
            fontWeight="500"
            letterSpacing="1"
            fontFamily="'Instrument Sans', sans-serif"
            className="medallion-status-text"
          >
            {voiceTelemetry}
          </text>
        </svg>
      </button>

      {/* Flanking Bottom-Left Reticle + Aether Sync Telemetry */}
      <button
        type="button"
        className="core-telemetry-left"
        onClick={onToggleOffline}
        title="Alternar Modo Híbrido / Sigilo Local"
      >
        <svg className="telemetry-reticle" viewBox="0 0 88 88" aria-hidden="true">
          <circle
            cx="44"
            cy="44"
            r="38"
            fill="none"
            stroke="#c59d52"
            strokeOpacity="0.34"
            strokeWidth="0.9"
          />
          <circle
            cx="44"
            cy="44"
            r="30"
            fill="none"
            stroke="#4ee4ff"
            strokeOpacity="0.38"
            strokeWidth="0.9"
            strokeDasharray="3 3"
          />
          <circle
            cx="44"
            cy="44"
            r="20"
            fill="none"
            stroke="#c59d52"
            strokeOpacity="0.48"
            strokeWidth="0.9"
          />
          <circle
            cx="44"
            cy="44"
            r="9"
            fill="none"
            stroke="#4ee4ff"
            strokeOpacity="0.55"
            strokeWidth="0.9"
          />
          <line
            x1="44"
            y1="2"
            x2="44"
            y2="86"
            stroke="#c59d52"
            strokeOpacity="0.24"
            strokeWidth="0.8"
          />
          <line
            x1="2"
            y1="44"
            x2="86"
            y2="44"
            stroke="#c59d52"
            strokeOpacity="0.24"
            strokeWidth="0.8"
          />
          <circle cx="44" cy="44" r="2.2" fill="#67e8f9" />
          <circle cx="66" cy="24" r="1.8" fill="#e6c275" />
        </svg>
        <div className="telemetry-readout">
          <span className="telemetry-k">AETHER SYNC:</span>
          <strong className="telemetry-v cyan">{syncPct}</strong>
          <span className="telemetry-k mt">LEYLINE FLOW:</span>
          <strong className={`telemetry-v ${airGap ? "emerald" : "gold"}`}>
            {flowLabel}
          </strong>
        </div>
      </button>

      {/* Flanking Bottom-Right Runic Latency & Aetheric Drift Mini-Charts */}
      <div className="core-telemetry-right" aria-hidden="true">
        <div className="runic-latency-callout">
          <span className="callout-leader" />
          <div className="callout-text">
            <span className="telemetry-k">RUNIC LATENCY:</span>
            <strong className="telemetry-v cyan">{latencyLabel}</strong>
          </div>
        </div>

        <div className="aetheric-drift-box">
          <div className="drift-label">
            <span className="telemetry-k">AETHERIC</span>
            <span className="telemetry-k">DRIFT:</span>
            <strong className="telemetry-v light">STABLE</strong>
          </div>
          <div className="drift-charts">
            <svg className="drift-svg top" viewBox="0 0 110 32">
              <defs>
                <linearGradient id="driftArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4ee4ff" stopOpacity="0.38" />
                  <stop offset="100%" stopColor="#4ee4ff" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path
                d="M0 24 L8 22 L15 25 L23 19 L32 23 L41 12 L49 18 L57 10 L66 19 L74 14 L82 6 L92 15 L100 9 L110 13 L110 32 L0 32 Z"
                fill="url(#driftArea)"
              />
              <path
                d="M0 24 L8 22 L15 25 L23 19 L32 23 L41 12 L49 18 L57 10 L66 19 L74 14 L82 6 L92 15 L100 9 L110 13"
                fill="none"
                stroke="#62e6ff"
                strokeWidth="1.2"
              />
            </svg>
            <svg className="drift-svg bottom" viewBox="0 0 110 30">
              <path
                d="M0 22 C14 14, 24 24, 38 14 C50 6, 62 20, 76 15 C88 10, 98 18, 110 9"
                fill="none"
                stroke="#4ee4ff"
                strokeWidth="1.25"
              />
              <path
                d="M0 17 C16 24, 28 11, 44 18 C58 24, 70 9, 86 16 C96 20, 104 14, 110 15"
                fill="none"
                stroke="#e0bc72"
                strokeWidth="1.15"
                opacity="0.88"
              />
            </svg>
          </div>
        </div>
      </div>

      {/* Subtle Whisper Speech Pill — visible only when Jen speaks / listens / responds */}
      {showWhisperPill && (
        <div className="artificer-whisper-pill" role="status" aria-live="polite">
          <p>{stripEmojis(spokenLine)}</p>
        </div>
      )}
    </div>
  );
}
