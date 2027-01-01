import { Radio } from "lucide-react";
import type { AssistantRoleId, JenActivityEvent } from "../types";

interface LiveActivityFeedProps {
  activities: JenActivityEvent[];
  sseConnected: boolean;
}

const ASSISTANT_LABELS: Record<AssistantRoleId, string> = {
  jen: "J.E.N.",
  secretary: "Mini-Secretária",
  producer: "Mini-Produtor",
  coach: "Mini-Coach",
  finance: "Mini-Financeiro",
  privacy: "Escudo Local",
};

function formatClock(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 5);
}

function stateTag(state: JenActivityEvent["state"], offlineOnly?: boolean): { text: string; cls: string } {
  if (offlineOnly) return { text: "LOCAL", cls: "pill emerald" };
  switch (state) {
    case "listening":
      return { text: "OUVINDO", cls: "pill" };
    case "transcribing":
      return { text: "WHISPER", cls: "pill" };
    case "thinking":
      return { text: "ANALISANDO", cls: "pill" };
    case "executing":
      return { text: "AGINDO", cls: "pill gold" };
    case "speaking":
      return { text: "VOZ", cls: "pill" };
    case "error":
      return { text: "AVISO", cls: "pill rose" };
    default:
      return { text: "FEITO", cls: "pill emerald" };
  }
}

export function LiveActivityFeed({ activities, sseConnected }: LiveActivityFeedProps) {
  return (
    <section className="hud-panel live-feed-panel">
      <div className="panel-head">
        <span className="hud-kicker">
          <Radio size={13} /> EXECUÇÃO EM TEMPO REAL
        </span>
        <span className={`hud-mono ${sseConnected ? "emerald" : "gold"}`}>
          {sseConnected ? "● SSE ATIVO" : "○ RECONECTANDO"}
        </span>
      </div>

      <div className="activity-stream">
        {activities.length === 0 ? (
          <div className="activity-empty">
            Núcleo conectado em tempo real. Aperte <strong>Pause/Break</strong> em qualquer tela ou mande um comando para ver cada ação acontecer aqui na hora.
          </div>
        ) : (
          activities.slice(0, 8).map((item) => {
            const tag = stateTag(item.state, item.offlineOnly);
            return (
              <div className="activity-row" key={item.id}>
                <div className="activity-row-top">
                  <strong>{ASSISTANT_LABELS[item.assistant] ?? "J.E.N."}</strong>
                  <div className="activity-meta">
                    <span className={tag.cls}>{tag.text}</span>
                    <span className="hud-mono muted-time">{formatClock(item.ts)}</span>
                  </div>
                </div>
                <p className="activity-msg">{item.message}</p>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
