import {
  Compass,
  Feather,
  Mic,
  Search,
  Settings,
  Square,
  Users,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

interface ArtificerFrameProps {
  children: ReactNode;
  className?: string;
}

/**
 * Metallic dark-slate panel wrapped in antique brushed-brass borders
 * and 4 sculpted beveled corner brackets with rivets.
 */
export function ArtificerFrame({
  children,
  className = "",
}: ArtificerFrameProps) {
  return (
    <div className={`artificer-panel ${className}`.trim()}>
      <svg
        className="panel-corner tl"
        viewBox="0 0 22 22"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="cornerBrass" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ecd29a" />
            <stop offset="48%" stopColor="#b8914b" />
            <stop offset="100%" stopColor="#694e22" />
          </linearGradient>
        </defs>
        <path
          d="M 1 21 L 1 4 L 4 1 L 21 1 L 21 5 L 8 5 L 5 8 L 5 21 Z"
          fill="url(#cornerBrass)"
          stroke="#2d200d"
          strokeWidth="0.9"
        />
        <circle cx="5.5" cy="5.5" r="1.5" fill="#3a2a12" />
        <circle cx="5.2" cy="5.2" r="0.7" fill="#f4dfab" />
      </svg>
      <svg className="panel-corner tr" viewBox="0 0 22 22" aria-hidden="true">
        <path
          d="M 1 21 L 1 4 L 4 1 L 21 1 L 21 5 L 8 5 L 5 8 L 5 21 Z"
          fill="url(#cornerBrass)"
          stroke="#2d200d"
          strokeWidth="0.9"
        />
        <circle cx="5.5" cy="5.5" r="1.5" fill="#3a2a12" />
        <circle cx="5.2" cy="5.2" r="0.7" fill="#f4dfab" />
      </svg>
      <svg className="panel-corner bl" viewBox="0 0 22 22" aria-hidden="true">
        <path
          d="M 1 21 L 1 4 L 4 1 L 21 1 L 21 5 L 8 5 L 5 8 L 5 21 Z"
          fill="url(#cornerBrass)"
          stroke="#2d200d"
          strokeWidth="0.9"
        />
        <circle cx="5.5" cy="5.5" r="1.5" fill="#3a2a12" />
        <circle cx="5.2" cy="5.2" r="0.7" fill="#f4dfab" />
      </svg>
      <svg className="panel-corner br" viewBox="0 0 22 22" aria-hidden="true">
        <path
          d="M 1 21 L 1 4 L 4 1 L 21 1 L 21 5 L 8 5 L 5 8 L 5 21 Z"
          fill="url(#cornerBrass)"
          stroke="#2d200d"
          strokeWidth="0.9"
        />
        <circle cx="5.5" cy="5.5" r="1.5" fill="#3a2a12" />
        <circle cx="5.2" cy="5.2" r="0.7" fill="#f4dfab" />
      </svg>
      {children}
    </div>
  );
}

/**
 * Glowing emerald crystal padlock matching the Privacy Vaults drawers.
 */
export function EmeraldVaultLock({ offline = false }: { offline?: boolean }) {
  return (
    <span
      className={`emerald-lock-socket ${offline ? "is-offline" : ""}`}
      aria-hidden="true"
    >
      <svg width="22" height="26" viewBox="0 0 24 28" fill="none">
        <defs>
          <linearGradient id="emeraldShackle" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#d1fae5" />
            <stop offset="55%" stopColor="#6ee7b7" />
            <stop offset="100%" stopColor="#1e6b52" />
          </linearGradient>
          <linearGradient id="emeraldBody" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#86efac" />
            <stop offset="35%" stopColor="#22c55e" />
            <stop offset="72%" stopColor="#059669" />
            <stop offset="100%" stopColor="#064e3b" />
          </linearGradient>
        </defs>
        <path
          d="M7 12V8.5C7 5.46 9.24 3 12 3C14.76 3 17 5.46 17 8.5V12"
          stroke="url(#emeraldShackle)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <rect
          x="3.5"
          y="11"
          width="17"
          height="14"
          rx="3"
          fill="url(#emeraldBody)"
          stroke="#a7f3d0"
          strokeOpacity="0.65"
          strokeWidth="1"
        />
        <path
          d="M5.5 13H18.5L14 17.5H5.5V13Z"
          fill="#d1fae5"
          fillOpacity="0.24"
        />
        <circle cx="12" cy="17.1" r="1.75" fill="#042f2e" />
        <path
          d="M11.15 18.2H12.85L13.3 21.4H10.7L11.15 18.2Z"
          fill="#042f2e"
        />
      </svg>
    </span>
  );
}

/**
 * Full-viewport outer antique brass double-line perimeter with chamfered corners.
 */
export function ViewportCornerFrame() {
  return (
    <div className="artificer-viewport-frame" aria-hidden="true">
      <svg className="vp-ornament tl" viewBox="0 0 64 64">
        <path
          d="M 2 62 L 2 24 L 24 2 L 62 2"
          fill="none"
          stroke="#b8924b"
          strokeWidth="1.5"
          opacity="0.72"
        />
        <path
          d="M 7 52 L 7 27 L 27 7 L 52 7"
          fill="none"
          stroke="#d7b670"
          strokeWidth="0.9"
          opacity="0.4"
        />
        <circle cx="14" cy="14" r="2.2" fill="#c59d52" opacity="0.65" />
      </svg>
      <svg className="vp-ornament tr" viewBox="0 0 64 64">
        <path
          d="M 2 62 L 2 24 L 24 2 L 62 2"
          fill="none"
          stroke="#b8924b"
          strokeWidth="1.5"
          opacity="0.72"
        />
        <path
          d="M 7 52 L 7 27 L 27 7 L 52 7"
          fill="none"
          stroke="#d7b670"
          strokeWidth="0.9"
          opacity="0.4"
        />
        <circle cx="14" cy="14" r="2.2" fill="#c59d52" opacity="0.65" />
      </svg>
      <svg className="vp-ornament bl" viewBox="0 0 64 64">
        <path
          d="M 2 62 L 2 24 L 24 2 L 62 2"
          fill="none"
          stroke="#b8924b"
          strokeWidth="1.5"
          opacity="0.72"
        />
        <path
          d="M 7 52 L 7 27 L 27 7 L 52 7"
          fill="none"
          stroke="#d7b670"
          strokeWidth="0.9"
          opacity="0.4"
        />
      </svg>
      <svg className="vp-ornament br" viewBox="0 0 64 64">
        <path
          d="M 2 62 L 2 24 L 24 2 L 62 2"
          fill="none"
          stroke="#b8924b"
          strokeWidth="1.5"
          opacity="0.72"
        />
        <path
          d="M 7 52 L 7 27 L 27 7 L 52 7"
          fill="none"
          stroke="#d7b670"
          strokeWidth="0.9"
          opacity="0.4"
        />
      </svg>
    </div>
  );
}

interface ArtificerBottomDockProps {
  listening: boolean;
  liveConnected?: boolean;
  transcribing: boolean;
  chatBusy: boolean;
  speaking: boolean;
  commandOpen: boolean;
  onToggleCommand: () => void;
  onActivateVoice: () => void;
  onOpenPrivacy: () => void;
  onOpenContent: () => void;
  onOpenProjects: () => void;
  onOpenAgents: () => void;
  runningTeamJobs?: number;
  onOpenMemory: () => void;
  onAttachFile: () => void;
}

export function ArtificerBottomDock({
  listening,
  liveConnected = false,
  transcribing,
  chatBusy,
  speaking,
  commandOpen,
  onToggleCommand,
  onActivateVoice,
  onOpenPrivacy,
  onOpenContent,
  onOpenProjects,
  onOpenAgents,
  runningTeamJobs = 0,
  onOpenMemory,
  onAttachFile,
}: ArtificerBottomDockProps) {
  return (
    <nav className="artificer-dock-wrap" aria-label="Comandos rápidos da J.E.N.">
      <div className="artificer-dock-bar">
        <div className="dock-wing left">
          <button
            type="button"
            className="dock-brass-btn"
            onClick={onOpenPrivacy}
            title="Sigilo & Configurações"
            aria-label="Sigilo e Configurações"
          >
            <Settings size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="dock-brass-btn"
            onClick={onOpenContent}
            title="Roteiros & Presença Digital"
            aria-label="Roteiros e Presença Digital"
          >
            <Feather size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="dock-brass-btn"
            onClick={onOpenProjects}
            title="Gavetas & Projetos"
            aria-label="Gavetas e Projetos"
          >
            <Compass size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className={`dock-brass-btn ${runningTeamJobs > 0 ? "is-lit" : ""}`}
            onClick={onOpenAgents}
            title={
              runningTeamJobs > 0
                ? `Subagentes e Equipes (${runningTeamJobs} em execução)`
                : "Subagentes e Equipes"
            }
            aria-label="Subagentes e Equipes"
          >
            <Users size={18} strokeWidth={1.7} />
            {runningTeamJobs > 0 && <span className="dock-live-dot" aria-hidden="true" />}
          </button>
        </div>

        <div className="dock-orb-pedestal">
          <button
            type="button"
            className={`dock-mic-orb ${listening || liveConnected ? "is-listening" : ""} ${
              speaking || transcribing || chatBusy ? "is-active" : ""
            }`}
            onClick={onActivateVoice}
            disabled={!liveConnected && (transcribing || chatBusy)}
            title={
              liveConnected
                ? "Encerrar conversa ao vivo (Pause/Break ou Esc)"
                : "Falar com a Jen ao vivo (Pause/Break)"
            }
            aria-label={
              liveConnected
                ? "Encerrar conversa ao vivo da Jen"
                : "Ativar comando de voz da Jen"
            }
          >
            <span className="dock-mic-ring" aria-hidden="true" />
            <span className="dock-mic-glass" aria-hidden="true" />
            <span className="dock-mic-icon">
              {listening || liveConnected ? (
                <Square size={18} fill="currentColor" />
              ) : (
                <Mic size={22} strokeWidth={2.1} />
              )}
            </span>
          </button>
        </div>

        <div className="dock-wing right">
          <button
            type="button"
            className={`dock-brass-btn ${commandOpen ? "is-lit" : ""}`}
            onClick={onToggleCommand}
            title="Comando de Texto (/)"
            aria-label="Abrir barra de comando de texto"
          >
            <Search size={18} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="dock-brass-btn"
            onClick={onOpenMemory}
            title="Memória da Sessão"
            aria-label="Abrir Memória da Sessão"
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M8 3L16 11L8 19" />
              <path d="M16 3L8 11L16 19" />
              <path d="M12 2V22" />
            </svg>
          </button>
          <button
            type="button"
            className="dock-brass-btn"
            onClick={onAttachFile}
            title="Ler PDF ou Documento Localmente"
            aria-label="Ler PDF ou Documento Localmente"
          >
            <Wrench size={18} strokeWidth={1.7} />
          </button>
        </div>
      </div>
    </nav>
  );
}

interface SystemStatusFooterProps {
  airGap: boolean;
  busy: boolean;
  voiceReplyEnabled: boolean;
  livePreferred: boolean;
  liveConnected: boolean;
  liveAvailable: boolean;
  onToggleVoice: () => void;
  onToggleLiveMode: () => void;
  onToggleOffline: () => void;
}

export function SystemStatusFooter({
  airGap,
  busy,
  voiceReplyEnabled,
  livePreferred,
  liveConnected,
  liveAvailable,
  onToggleVoice,
  onToggleLiveMode,
  onToggleOffline,
}: SystemStatusFooterProps) {
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <footer className="artificer-status-footer">
      <button
        type="button"
        className="status-footer-btn"
        onClick={onToggleVoice}
        title={voiceReplyEnabled ? "Silenciar resposta falada" : "Ativar resposta falada"}
      >
        {voiceReplyEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
      </button>
      <span className="status-footer-sep" aria-hidden="true" />
      <button
        type="button"
        className="status-footer-pill"
        onClick={onToggleLiveMode}
        title={
          !liveAvailable
            ? "Modo Live requer modo híbrido + chave Gemini"
            : livePreferred
              ? "Conversa Ao Vivo Gemini Live ativa (clique para alternar para Whisper Local)"
              : "Captura Local Whisper ativa (clique para ativar Gemini Live Duplex)"
        }
      >
        <span
          className={`status-dot ${
            liveConnected
              ? "is-cyan"
              : liveAvailable && livePreferred
                ? "is-optimal"
                : "is-amber"
          }`}
        />
        <span>
          VOICE:{" "}
          <strong>
            {liveConnected
              ? "LIVE ON"
              : liveAvailable && livePreferred
                ? "LIVE"
                : "LOCAL"}
          </strong>
        </span>
      </button>
      <span className="status-footer-sep" aria-hidden="true" />
      <span className="status-footer-clock">
        <span className="status-clock-icon" aria-hidden="true">
          ◷
        </span>
        {clock}
      </span>
      <span className="status-footer-sep" aria-hidden="true" />
      <button
        type="button"
        className="status-footer-pill"
        onClick={onToggleOffline}
        title="Alternar Modo Híbrido / Air-Gap Local"
      >
        <span
          className={`status-dot ${
            airGap ? "is-amber" : busy ? "is-cyan" : "is-optimal"
          }`}
        />
        <span>
          SYSTEM:{" "}
          <strong>
            {airGap ? "AIR-GAP" : busy ? "SYNTHESIZING" : "OPTIMAL"}
          </strong>
        </span>
      </button>
    </footer>
  );
}
