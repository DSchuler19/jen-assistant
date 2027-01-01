import { useCallback, useEffect, useRef, useState } from "react";
import type { JenLiveVoiceClient } from "../utils/liveVoiceClient";

export interface PendingAutomationActionView {
  readonly id: string;
  readonly domain: "browser" | "desktop" | "screen";
  readonly actionName: string;
  readonly summary: string;
  readonly target: string;
  readonly riskLevel: "low" | "medium" | "high";
  readonly status: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

interface AutomationRoutineSummary {
  readonly id: string;
  readonly name: string;
  readonly steps: ReadonlyArray<{ readonly summary: string }>;
}

interface AutomationStatusResponse {
  readonly ok: boolean;
  readonly gate?: {
    readonly permissionMode: "fluid" | "strict" | "session" | "tutor";
    readonly pendingCount: number;
    readonly pending: readonly PendingAutomationActionView[];
    readonly activeGrants: ReadonlyArray<{
      readonly id: string;
      readonly domain: string;
      readonly scopePattern: string;
      readonly expiresAt: string;
    }>;
  };
  readonly routines?: {
    readonly recording: boolean;
    readonly recordingName: string | null;
    readonly recordedStepsCount: number;
    readonly routines: readonly AutomationRoutineSummary[];
  };
}

interface ActionApprovalCardProps {
  readonly liveConnected: boolean;
  readonly liveClientRef: { current: JenLiveVoiceClient | null };
  readonly onToast: (msg: string) => void;
}

export function ActionApprovalCard({
  liveConnected,
  liveClientRef,
  onToast,
}: ActionApprovalCardProps) {
  const [permissionMode, setPermissionMode] = useState<"fluid" | "strict" | "session" | "tutor">("fluid");
  const [pending, setPending] = useState<readonly PendingAutomationActionView[]>([]);
  const [grantsCount, setGrantsCount] = useState(0);
  const [screenSharing, setScreenSharing] = useState(false);
  const [monitorIndex, setMonitorIndex] = useState<1 | 2>(2);
  const [savedPct, setSavedPct] = useState(0);
  const [shieldNotice, setShieldNotice] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const [recording, setRecording] = useState(false);
  const [recordedSteps, setRecordedSteps] = useState(0);
  const [routines, setRoutines] = useState<readonly AutomationRoutineSummary[]>([]);
  const [showRoutines, setShowRoutines] = useState(false);

  const frameTimerRef = useRef<number | null>(null);
  const inFlightFrameRef = useRef<boolean>(false);
  const frameStatsRef = useRef<{ total: number; skipped: number }>({ total: 0, skipped: 0 });

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/automation/status");
      if (!res.ok) return;
      const data = (await res.json()) as AutomationStatusResponse;
      if (data.gate) {
        setPermissionMode(data.gate.permissionMode);
        setPending(data.gate.pending);
        setGrantsCount(data.gate.activeGrants.length);
      }
      if (data.routines) {
        setRecording(data.routines.recording);
        setRecordedSteps(data.routines.recordedStepsCount);
        setRoutines(data.routines.routines);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const ev = new EventSource("/api/events");
    const onAuto = () => {
      void refreshStatus();
    };
    ev.addEventListener("automation_event", onAuto);
    const poll = window.setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => {
      ev.removeEventListener("automation_event", onAuto);
      ev.close();
      window.clearInterval(poll);
    };
  }, [refreshStatus]);

  const stopScreenShare = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    inFlightFrameRef.current = false;
    frameStatsRef.current = { total: 0, skipped: 0 };
    setSavedPct(0);
    setScreenSharing(false);
    setShieldNotice(null);
  }, []);

  useEffect(() => {
    return () => stopScreenShare();
  }, [stopScreenShare]);

  const startMonitorStream = useCallback(
    (targetMonitor: 1 | 2) => {
      if (frameTimerRef.current !== null) {
        window.clearInterval(frameTimerRef.current);
        frameTimerRef.current = null;
      }
      frameStatsRef.current = { total: 0, skipped: 0 };
      setSavedPct(0);
      setMonitorIndex(targetMonitor);
      setScreenSharing(true);
      setShieldNotice(null);

      const tick = async () => {
        if (inFlightFrameRef.current) return;
        inFlightFrameRef.current = true;
        try {
          const res = await fetch(
            `/api/automation/screen-frame?monitor=${targetMonitor}&diff=1`
          );
          const data = (await res.json()) as {
            ok?: boolean;
            skipped?: boolean;
            blocked?: boolean;
            message?: string;
            data?: string;
            mimeType?: string;
          };

          if (data.blocked) {
            setShieldNotice(data.message ?? "Janela protegida pelo Escudo de Privacidade.");
            return;
          }
          setShieldNotice(null);

          if (!data.ok) return;
          frameStatsRef.current.total += 1;
          if (data.skipped) {
            frameStatsRef.current.skipped += 1;
            setSavedPct(
              Math.round(
                (frameStatsRef.current.skipped / frameStatsRef.current.total) * 100
              )
            );
            return;
          }

          setSavedPct(
            Math.round(
              (frameStatsRef.current.skipped / frameStatsRef.current.total) * 100
            )
          );
          if (data.data && liveClientRef.current?.isActive) {
            liveClientRef.current.sendVideoFrame(
              data.data,
              data.mimeType ?? "image/jpeg"
            );
          }
        } catch {
          // ignore transient network errors
        } finally {
          inFlightFrameRef.current = false;
        }
      };

      void tick();
      frameTimerRef.current = window.setInterval(() => {
        void tick();
      }, 750);
    },
    [liveClientRef]
  );

  const toggleScreenShare = async () => {
    if (screenSharing) {
      stopScreenShare();
      onToast(`Leitura da Tela ${monitorIndex} pausada.`);
      return;
    }
    startMonitorStream(monitorIndex);
    onToast(
      `Lendo automaticamente a Tela ${monitorIndex} (com filtro de frames + Escudo).`
    );
  };

  const handleToggleSkydiveDock = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !screenSharing) {
      // Por padrão, abrir o Modo Skydive já inicia automaticamente a leitura da Tela 2!
      startMonitorStream(2);
      onToast(
        liveConnected
          ? "Modo Skydive ativo: lendo sua Tela 2 ao vivo automaticamente."
          : "Modo Skydive ativo: Tela 2 pronta (ligue a voz ao vivo para conversar vendo a Tela 2)."
      );
    }
  };

  const handleSwitchMonitor = () => {
    const next: 1 | 2 = monitorIndex === 2 ? 1 : 2;
    setMonitorIndex(next);
    if (screenSharing) {
      startMonitorStream(next);
    }
    onToast(`Monitor alvo alterado para Tela ${next}.`);
  };

  const handleApprove = async (id: string) => {
    await fetch("/api/automation/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    onToast("Ação autorizada.");
    void refreshStatus();
  };

  const handleReject = async (id: string) => {
    await fetch("/api/automation/reject", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    onToast("Ação recusada.");
    void refreshStatus();
  };

  const handleAbortAll = async () => {
    stopScreenShare();
    await fetch("/api/automation/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Botão Abortar Tudo acionado no HUD." }),
    });
    onToast("Kill-switch acionado: todas as automações paradas.");
    void refreshStatus();
  };

  const handleCycleMode = async () => {
    if (permissionMode === "fluid") {
      await fetch("/api/automation/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "tutor" }),
      });
      onToast("Modo Tutor Visual ativado: a Jen só aponta na tela sem mexer no mouse.");
    } else if (permissionMode === "tutor") {
      await fetch("/api/automation/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "strict" }),
      });
      onToast("Modo Estrito ativado: cada ação pede confirmação.");
    } else {
      await fetch("/api/automation/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "fluid" }),
      });
      onToast("Modo Fluido ativado: ações normais rodam direto (só risco ALTO pede confirmação).");
    }
    void refreshStatus();
  };

  const handleToggleRecording = async () => {
    if (!recording) {
      const name = `Rotina ${new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      })}`;
      await fetch("/api/automation/routines/record/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      onToast(`Gravando "${name}" (os próximos passos poderão ser repetidos sem LLM).`);
    } else {
      const res = await fetch("/api/automation/routines/record/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { message?: string };
      onToast(json.message ?? "Gravação encerrada.");
    }
    void refreshStatus();
  };

  const handleReplayRoutine = async (id: string, name: string) => {
    onToast(`Repetindo rotina "${name}" (0 LLM)...`);
    const res = await fetch("/api/automation/routines/replay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const json = (await res.json()) as { message?: string };
    onToast(json.message ?? "Replay concluído.");
    void refreshStatus();
  };

  const modeLabel =
    permissionMode === "fluid"
      ? "Modo: Fluido"
      : permissionMode === "tutor"
      ? "Modo: Tutor Visual"
      : permissionMode === "strict"
      ? "Modo: Estrito"
      : `Sessão (${grantsCount})`;

  return (
    <div className="skydive-hud" aria-live="polite">
      {pending.length > 0 && (
        <div className="skydive-pending-stack">
          {pending.map((item) => (
            <div
              key={item.id}
              className={`skydive-approval-card risk-${item.riskLevel}`}
            >
              <div className="skydive-card-head">
                <span className="skydive-domain-pill">
                  {item.domain === "browser" ? "Navegador" : "Windows"}
                </span>
                <span className={`skydive-risk-pill risk-${item.riskLevel}`}>
                  Risco {item.riskLevel === "high" ? "ALTO" : item.riskLevel === "medium" ? "MÉDIO" : "BAIXO"}
                </span>
              </div>
              <div className="skydive-card-summary">{item.summary}</div>
              <div className="skydive-card-target">{item.target}</div>
              <div className="skydive-card-actions">
                <button
                  type="button"
                  className="skydive-btn approve"
                  onClick={() => void handleApprove(item.id)}
                >
                  Aprovar
                </button>
                <button
                  type="button"
                  className="skydive-btn reject"
                  onClick={() => void handleReject(item.id)}
                >
                  Recusar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showRoutines && (
        <div className="skydive-approval-card">
          <div className="skydive-card-head">
            <span className="skydive-domain-pill">Rotinas (0 LLM)</span>
            <button
              type="button"
              className="skydive-pill-btn"
              onClick={() => void handleToggleRecording()}
            >
              {recording ? `Parar (${recordedSteps})` : "Gravar Nova"}
            </button>
          </div>
          {routines.length === 0 ? (
            <div className="skydive-card-target">
              Nenhuma rotina salva ainda. Clique em "Gravar Nova" antes de executar ações.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {routines.slice(0, 6).map((r) => (
                <div
                  key={r.id}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}
                >
                  <span style={{ fontSize: "12px" }}>
                    {r.name} ({r.steps.length})
                  </span>
                  <button
                    type="button"
                    className="skydive-pill-btn active"
                    onClick={() => void handleReplayRoutine(r.id, r.name)}
                  >
                    Repetir
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {shieldNotice && (
        <div className="skydive-shield-banner">Escudo ativo: {shieldNotice}</div>
      )}

      <div className="skydive-dock">
        <button
          type="button"
          className="skydive-dock-toggle"
          onClick={handleToggleSkydiveDock}
          title="Abrir Modo Skydive (ativa automaticamente a leitura da Tela 2)"
        >
          <span className={`skydive-dot ${screenSharing ? "live" : ""}`} />
          Skydive {screenSharing ? `· Tela ${monitorIndex}` : ""} {pending.length > 0 ? `(${pending.length})` : ""}
        </button>

        {(expanded || screenSharing || pending.length > 0 || recording) && (
          <>
            <button
              type="button"
              className={`skydive-pill-btn ${screenSharing ? "active" : ""}`}
              onClick={() => void toggleScreenShare()}
              title="Ligar ou pausar leitura automática da tela"
            >
              {screenSharing
                ? savedPct > 0
                  ? `Parar Tela ${monitorIndex} (-${savedPct}%)`
                  : `Parar Tela ${monitorIndex}`
                : `Ler Tela ${monitorIndex}`}
            </button>
            <button
              type="button"
              className="skydive-pill-btn"
              onClick={handleSwitchMonitor}
              title="Trocar entre Tela 2 (padrão) e Tela 1"
            >
              Tela {monitorIndex}
            </button>
            <button
              type="button"
              className={`skydive-pill-btn ${permissionMode === "tutor" ? "active" : ""}`}
              onClick={() => void handleCycleMode()}
              title="Alternar: Estrito -> Tutor Visual -> Sessão 10 min"
            >
              {modeLabel}
            </button>
            <button
              type="button"
              className={`skydive-pill-btn ${recording ? "abort" : ""}`}
              onClick={() => setShowRoutines((v) => !v)}
              title="Gravar e repetir rotinas determinísticas sem LLM"
            >
              {recording ? `REC (${recordedSteps})` : `Rotinas (${routines.length})`}
            </button>
            <button
              type="button"
              className="skydive-pill-btn abort"
              onClick={() => void handleAbortAll()}
              title="Parar tudo imediatamente (ou aperte Esc duas vezes)"
            >
              Abortar (Esc×2)
            </button>
          </>
        )}
      </div>
    </div>
  );
}
