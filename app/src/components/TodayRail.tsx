import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Flame,
  Lock,
  Pause,
  Play,
  Plus,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  AssistantRoleId,
  Compartment,
  ExecutiveReportData,
  VaultItem,
} from "../types";
import {
  COMPARTMENT_META,
  formatBrl,
  formatTimer,
} from "../utils/humanize";

interface TodayRailProps {
  executive: ExecutiveReportData | null;
  todayItems: VaultItem[];
  activeSprintId: string | null;
  activeSprintTitle: string;
  activeSprintMinutes: number;
  secondsLeft: number;
  activeAssistant: AssistantRoleId;
  activeNote: string | null;
  onStartFocus: (title: string, compartment: Compartment, minutes: number) => Promise<void>;
  onFinishFocus: (completed: boolean) => Promise<void>;
  onCompleteItem: (id: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onInspectItem: (item: VaultItem) => void;
  onSaveGoal: (targetBrl: number) => Promise<void>;
  onAddOpportunity: (input: {
    clientLabel: string;
    description: string;
    valueBrl: number;
  }) => Promise<void>;
  onOpenDrawers: () => void;
  onToast: (msg: string) => void;
}

const SPECIALISTS: Array<{ id: AssistantRoleId; label: string }> = [
  { id: "secretary", label: "Secretária" },
  { id: "producer", label: "Produtor" },
  { id: "coach", label: "Foco" },
  { id: "finance", label: "Financeiro" },
];

export function TodayRail({
  executive,
  todayItems,
  activeSprintId,
  activeSprintTitle,
  activeSprintMinutes,
  secondsLeft,
  activeAssistant,
  activeNote,
  onStartFocus,
  onFinishFocus,
  onCompleteItem,
  onDeleteItem,
  onInspectItem,
  onSaveGoal,
  onAddOpportunity,
  onOpenDrawers,
  onToast,
}: TodayRailProps) {
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [goalInput, setGoalInput] = useState("");
  const [showOppForm, setShowOppForm] = useState(false);
  const [oppClient, setOppClient] = useState("");
  const [oppDesc, setOppDesc] = useState("");
  const [oppValue, setOppValue] = useState("");

  const recommendedTitle =
    executive?.oneMissionNow?.plan.missionTitle ??
    executive?.oneMissionNow?.mission?.title ??
    "Escolher 1 ação importante agora";
  const recommendedComp: Compartment =
    executive?.oneMissionNow?.mission?.compartment ?? "secretaria";

  const sprintProgressPct =
    activeSprintId && activeSprintMinutes > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              ((activeSprintMinutes * 60 - secondsLeft) /
                (activeSprintMinutes * 60)) *
                100
            )
          )
        )
      : 0;

  const goalBrl = executive?.financialPulse?.goalBrl ?? null;
  const wonBrl = executive?.financialPulse?.wonBrl ?? 0;
  const openValueBrl = executive?.moneyOnTheTable?.totalOpenValueBrl ?? 0;
  const openCount = executive?.moneyOnTheTable?.openCount ?? 0;
  const dueFollowups = executive?.moneyOnTheTable?.dueFollowups ?? [];
  const goalPct =
    goalBrl && goalBrl > 0
      ? Math.min(100, Math.round((wonBrl / goalBrl) * 100))
      : 0;

  const openQueue = todayItems.filter(
    (item) => item.status !== "done" && item.status !== "archived"
  );

  return (
    <aside className="today-rail">
      {/* 1. Focus Block */}
      <section
        className={`rail-card focus-card ${activeSprintId ? "focus-running" : ""}`}
      >
        <div className="rail-card-header">
          <div className="rail-title">
            <Flame size={15} className="accent-amber" />
            <span>{activeSprintId ? "Foco em andamento" : "Bloco de Foco"}</span>
          </div>
          {executive?.consistency && (
            <span className="meta-pill">
              {executive.consistency.completedSprintsLast7Days} bloco(s) na semana
            </span>
          )}
        </div>

        {activeSprintId ? (
          <div className="focus-active-body">
            <div className="focus-timer-row">
              <div className="focus-timer-digits">{formatTimer(secondsLeft)}</div>
              <div className="focus-active-actions">
                <button
                  type="button"
                  className="btn btn-emerald btn-sm"
                  onClick={() => void onFinishFocus(true)}
                >
                  <CheckCircle2 size={14} /> Concluir
                </button>
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  onClick={() => void onFinishFocus(false)}
                >
                  <Pause size={13} /> Pausar
                </button>
              </div>
            </div>
            <div className="focus-mission-name">{activeSprintTitle}</div>
            <div className="progress-track">
              <div
                className="progress-fill amber"
                style={{ width: `${sprintProgressPct}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="focus-idle-body">
            <div className="focus-mission-name">{recommendedTitle}</div>
            {executive?.oneMissionNow?.plan.fiveMinuteStep && (
              <p className="rail-subtext">
                {executive.oneMissionNow.plan.fiveMinuteStep}
              </p>
            )}
            <div className="focus-quick-btns">
              <button
                type="button"
                className="btn btn-amber btn-sm"
                onClick={() =>
                  void onStartFocus(recommendedTitle, recommendedComp, 25)
                }
              >
                <Play size={13} /> Focar 25 min
              </button>
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={() =>
                  void onStartFocus(recommendedTitle, recommendedComp, 15)
                }
              >
                15 min rápido
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Dinheiro na Mesa & Meta */}
      <section className="rail-card money-card">
        <div className="rail-card-header">
          <div className="rail-title">
            <Coins size={15} className="accent-amber" />
            <span>Dinheiro na Mesa</span>
          </div>
          <div className="rail-header-btns">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => {
                setShowOppForm((v) => !v);
                setShowGoalForm(false);
              }}
            >
              {showOppForm ? <X size={12} /> : <Plus size={12} />} Proposta
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => {
                setShowGoalForm((v) => !v);
                setShowOppForm(false);
              }}
            >
              <Target size={12} /> Meta
            </button>
          </div>
        </div>

        <div className="money-metrics">
          <div className="money-metric">
            <span className="metric-label">Em aberto ({openCount})</span>
            <strong className="metric-value amber">
              {formatBrl(openValueBrl)}
            </strong>
          </div>
          <div className="money-metric">
            <span className="metric-label">
              {goalBrl ? `Meta: ${formatBrl(goalBrl)}` : "Fechado no mês"}
            </span>
            <strong className="metric-value emerald">
              {formatBrl(wonBrl)}
              {goalBrl ? ` (${goalPct}%)` : ""}
            </strong>
          </div>
        </div>

        {goalBrl && goalBrl > 0 && (
          <div className="progress-track">
            <div
              className="progress-fill emerald"
              style={{ width: `${goalPct}%` }}
            />
          </div>
        )}

        {showGoalForm && (
          <form
            className="inline-mini-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const parsed = Number.parseFloat(goalInput.replace(",", "."));
              if (!Number.isFinite(parsed) || parsed <= 0) return;
              await onSaveGoal(parsed);
              setGoalInput("");
              setShowGoalForm(false);
            }}
          >
            <input
              className="studio-input compact"
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="Meta do mês em R$ (ex: 8000)"
            />
            <button type="submit" className="btn btn-emerald btn-xs">
              Salvar
            </button>
          </form>
        )}

        {showOppForm && (
          <form
            className="inline-mini-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const valueBrl = Number.parseFloat(oppValue.replace(",", "."));
              if (!oppClient.trim() || !Number.isFinite(valueBrl) || valueBrl <= 0) {
                return;
              }
              await onAddOpportunity({
                clientLabel: oppClient.trim(),
                description: oppDesc.trim() || "Proposta de projeto",
                valueBrl,
              });
              setOppClient("");
              setOppDesc("");
              setOppValue("");
              setShowOppForm(false);
            }}
          >
            <input
              className="studio-input compact"
              value={oppClient}
              onChange={(e) => setOppClient(e.target.value)}
              placeholder="Cliente ou projeto"
            />
            <div className="inline-mini-form">
              <input
                className="studio-input compact"
                value={oppDesc}
                onChange={(e) => setOppDesc(e.target.value)}
                placeholder="Serviço"
              />
              <input
                className="studio-input compact"
                style={{ width: 96 }}
                value={oppValue}
                onChange={(e) => setOppValue(e.target.value)}
                placeholder="R$"
              />
            </div>
            <button type="submit" className="btn btn-amber btn-xs">
              Guardar proposta
            </button>
          </form>
        )}

        {dueFollowups.length > 0 && (
          <div className="followup-alert">
            <div className="followup-info">
              <strong>{dueFollowups[0].opportunity.clientLabel}</strong>
              <span>
                {formatBrl(dueFollowups[0].opportunity.valueBrl)} ·{" "}
                {dueFollowups[0].reason}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-subtle btn-xs"
              onClick={async () => {
                await navigator.clipboard.writeText(dueFollowups[0].draftMessage);
                onToast("Mensagem de acompanhamento copiada!");
              }}
            >
              <Copy size={12} /> Copiar
            </button>
          </div>
        )}
      </section>

      {/* 3. Fila de Hoje */}
      <section className="rail-card queue-card">
        <div className="rail-card-header">
          <div className="rail-title">
            <span>Fila de Hoje</span>
            <span className="count-badge">{openQueue.length}</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={onOpenDrawers}
          >
            Ver tudo
          </button>
        </div>

        <div className="queue-list">
          {openQueue.length === 0 ? (
            <p className="rail-empty">
              Tudo em dia por aqui! Fale ou escreva para criar uma nova tarefa ou pauta.
            </p>
          ) : (
            openQueue.slice(0, 12).map((item) => {
              const meta = COMPARTMENT_META[item.compartment];
              return (
                <div className="queue-row" key={item.id}>
                  <button
                    type="button"
                    className="queue-check-btn"
                    title="Concluir com 1 clique"
                    onClick={() => void onCompleteItem(item.id)}
                  >
                    <Check size={12} />
                  </button>

                  <button
                    type="button"
                    className="queue-item-main"
                    onClick={() => onInspectItem(item)}
                    title="Abrir formatado no Palco de Entregas"
                  >
                    <span className="queue-item-title">{item.title}</span>
                    <span className="queue-item-meta">
                      {meta.offlineLocked && <Lock size={10} />}
                      {meta.shortLabel}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="queue-trash-btn"
                    title="Apagar item"
                    onClick={() => void onDeleteItem(item.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 4. Especialistas (Discreto — só acende quando entra em ação) */}
      <section className="rail-specialists">
        <div className="specialist-pills">
          {SPECIALISTS.map((sp) => {
            const isLit = activeAssistant === sp.id;
            return (
              <span
                key={sp.id}
                className={`specialist-chip ${isLit ? "active" : ""}`}
              >
                <span className="specialist-dot" />
                {sp.label}
              </span>
            );
          })}
        </div>
        {activeNote && activeAssistant !== "jen" && (
          <p className="specialist-caption" title={activeNote}>
            {activeNote}
          </p>
        )}
      </section>
    </aside>
  );
}
