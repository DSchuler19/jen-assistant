import {
  Check,
  CheckCircle2,
  Copy,
  FileText,
  FolderOpen,
  Lock,
  Pause,
  Play,
  Plus,
  ScrollText,
  Sparkles,
  Target,
  Volume2,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  Compartment,
  ContentAngle,
  DeliveryStageItem,
  ExecutiveReportData,
  LocalFileReadData,
} from "../types";
import {
  COMPARTMENT_META,
  FORMAT_LABELS,
  formatBrl,
  formatFriendlyDate,
  formatTimer,
  stripEmojis,
} from "../utils/humanize";
import { ArtificerFrame, EmeraldVaultLock } from "./ArtificerOrnament";
import { RichText } from "./RichText";

export type ProjectionKind =
  | "none"
  | "content"
  | "focus"
  | "finance"
  | "document"
  | "delivery";

interface ProjectionStageProps {
  projectionKind: Exclude<ProjectionKind, "none">;
  onCloseProjection: () => void;
  executive: ExecutiveReportData | null;
  activeDelivery: DeliveryStageItem | null;
  recentDeliveries: DeliveryStageItem[];
  onSelectDelivery: (d: DeliveryStageItem) => void;
  projectedAngles: ContentAngle[];
  projectedTopic: string;
  projectedDoc: LocalFileReadData | null;
  activeSprintId: string | null;
  activeSprintTitle: string;
  activeSprintMinutes: number;
  secondsLeft: number;
  onStartFocus: (title: string, comp: Compartment, mins: number) => Promise<void>;
  onFinishFocus: (completed: boolean) => Promise<void>;
  onCompleteItem: (id: string) => Promise<void>;
  onOpenDrawer: (comp: Compartment) => void;
  onSpeak: (text: string) => void;
  onSaveGoal: (targetBrl: number) => Promise<void>;
  onAddOpportunity: (input: {
    clientLabel: string;
    description: string;
    valueBrl: number;
  }) => Promise<void>;
  onToast: (msg: string) => void;
}

export function ProjectionStage({
  projectionKind,
  onCloseProjection,
  executive,
  activeDelivery,
  recentDeliveries,
  onSelectDelivery,
  projectedAngles,
  projectedTopic,
  projectedDoc,
  activeSprintId,
  activeSprintTitle,
  activeSprintMinutes,
  secondsLeft,
  onStartFocus,
  onFinishFocus,
  onCompleteItem,
  onOpenDrawer,
  onSpeak,
  onSaveGoal,
  onAddOpportunity,
  onToast,
}: ProjectionStageProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showOppForm, setShowOppForm] = useState(false);
  const [oppClient, setOppClient] = useState("");
  const [oppDesc, setOppDesc] = useState("");
  const [oppValue, setOppValue] = useState("");
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [goalInput, setGoalInput] = useState("");

  const copyText = async (
    key: string,
    text: string,
    label = "Conteúdo copiado."
  ) => {
    try {
      await navigator.clipboard.writeText(stripEmojis(text));
      setCopiedKey(key);
      onToast(label);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onToast("Não foi possível copiar automaticamente.");
    }
  };

  const recommendedTitle =
    executive?.oneMissionNow?.plan.missionTitle ??
    executive?.oneMissionNow?.mission?.title ??
    "Escolher uma prioridade agora";
  const recommendedComp: Compartment =
    executive?.oneMissionNow?.mission?.compartment ?? "secretaria";

  const openValueBrl = executive?.moneyOnTheTable?.totalOpenValueBrl ?? 0;
  const openCount = executive?.moneyOnTheTable?.openCount ?? 0;
  const dueFollowups = executive?.moneyOnTheTable?.dueFollowups ?? [];
  const goalBrl = executive?.financialPulse?.goalBrl ?? null;
  const wonBrl = executive?.financialPulse?.wonBrl ?? 0;
  const remainingGoal = executive?.financialPulse?.remainingToGoalBrl ?? null;
  const goalPct =
    goalBrl && goalBrl > 0
      ? Math.min(100, Math.round((wonBrl / goalBrl) * 100))
      : 0;

  const totalSprintSecs = Math.max(1, (activeSprintMinutes || 25) * 60);
  const sprintPct = activeSprintId
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(((totalSprintSecs - secondsLeft) / totalSprintSecs) * 100)
        )
      )
    : 0;
  const dialProgress = activeSprintId
    ? Math.max(0.05, Math.min(1, secondsLeft / totalSprintSecs))
    : 0.78;
  const ringR = 45.5;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - dialProgress);

  return (
    <section className="theater-projection artificer-subview-stage">
      {/* 1. CONTENT BLUEPRINT — 3 ARTIFICER SCRIPT CARDS */}
      {projectionKind === "content" && (
        <div className="proj-surface">
          <ArtificerFrame className="artificer-banner-panel">
            <div className="proj-head">
              <div className="proj-head-text">
                <span className="artificer-eyebrow-tag">
                  <Sparkles size={11} /> FORJA DE ROTEIROS · 3 FORMATOS
                </span>
                <h1 className="proj-title">
                  {stripEmojis(projectedTopic || "Roteiros prontos")}
                </h1>
              </div>
              <div className="proj-actions">
                <button
                  type="button"
                  className="act-btn cyan"
                  onClick={() => {
                    const allText = projectedAngles
                      .map(
                        (a) =>
                          `${FORMAT_LABELS[a.format]}\nGancho: ${a.hook}\n${a.outline
                            .map((l) => `- ${l}`)
                            .join("\n")}\nChamada final: ${a.cta}`
                      )
                      .join("\n\n");
                    void copyText(
                      "all-angles",
                      allText,
                      "Todos os 3 roteiros copiados."
                    );
                  }}
                >
                  {copiedKey === "all-angles" ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  Copiar tudo
                </button>
                <button
                  type="button"
                  className="act-btn brass"
                  onClick={() =>
                    void onStartFocus(
                      `Gravar: ${projectedTopic || "Conteúdo"}`,
                      "presenca_digital",
                      25
                    )
                  }
                >
                  <Play size={13} /> Focar 25 min
                </button>
                <button
                  type="button"
                  className="act-btn quiet"
                  onClick={() => onOpenDrawer("presenca_digital")}
                >
                  <FolderOpen size={13} /> Presença Digital
                </button>
                <button
                  type="button"
                  className="act-close"
                  onClick={onCloseProjection}
                  title="Voltar para J.E.N. (Esc)"
                  aria-label="Fechar projeção"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          </ArtificerFrame>

          <div className="content-columns artificer-scripts-grid">
            {projectedAngles.map((angle, idx) => {
              const key = `angle-${angle.format}`;
              const tone = idx === 0 ? "brass" : idx === 1 ? "cyan" : "emerald";
              const plain = `${FORMAT_LABELS[angle.format]}\nGancho: ${angle.hook}\n${angle.outline
                .map((l) => `- ${l}`)
                .join("\n")}\nChamada final: ${angle.cta}`;
              return (
                <ArtificerFrame
                  key={angle.format}
                  className={`artificer-script-card tone-${tone}`}
                >
                  <div className="artificer-head">
                    <h2>{FORMAT_LABELS[angle.format]}</h2>
                    <button
                      type="button"
                      className="act-btn quiet sm"
                      onClick={() =>
                        void copyText(
                          key,
                          plain,
                          `${FORMAT_LABELS[angle.format]} copiado.`
                        )
                      }
                    >
                      {copiedKey === key ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedKey === key ? "Copiado" : "Copiar"}</span>
                    </button>
                  </div>

                  <div className="script-card-scroll">
                    <div className="script-hook-box">
                      <span className="script-sub-tag">GANCHO</span>
                      <p className="editorial-hook">{angle.hook}</p>
                    </div>

                    <div className="script-outline-wrap">
                      <span className="script-sub-tag">ESTRUTURA</span>
                      <ul className="editorial-list">
                        {angle.outline.map((step, sIdx) => (
                          <li key={sIdx}>{step}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="script-cta-box">
                      <span className="script-sub-tag">CHAMADA FINAL</span>
                      <p className="editorial-cta">{angle.cta}</p>
                    </div>
                  </div>
                </ArtificerFrame>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. IMMERSIVE CLOCKWORK FOCUS CHAMBER */}
      {projectionKind === "focus" && (
        <div className="proj-surface proj-centered">
          <ArtificerFrame className="artificer-focus-chamber">
            <div className="artificer-head">
              <h2>CRONÔMETRO DE FOCO · ARTIFICER</h2>
              <button
                type="button"
                className="act-close"
                onClick={onCloseProjection}
                title="Voltar para J.E.N. (Esc)"
                aria-label="Fechar cronômetro"
              >
                <X size={16} />
              </button>
            </div>

            <div className="focus-chamber-body">
              <div className="focus-chamber-dial">
                <img
                  src="/artificer/focus-gears.png"
                  alt=""
                  className="focus-gears-plate"
                  draggable={false}
                />
                <svg
                  className="focus-dial-svg"
                  viewBox="0 0 200 200"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient
                      id="focusChamberArc"
                      x1="0%"
                      y1="0%"
                      x2="100%"
                      y2="100%"
                    >
                      <stop offset="0%" stopColor="#a8f7ff" />
                      <stop offset="55%" stopColor="#38d9f5" />
                      <stop offset="100%" stopColor="#1ca8c9" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="100"
                    cy="100"
                    r={ringR}
                    fill="none"
                    stroke="rgba(56, 217, 245, 0.16)"
                    strokeWidth="3.2"
                  />
                  <circle
                    cx="100"
                    cy="100"
                    r={ringR}
                    fill="none"
                    stroke="url(#focusChamberArc)"
                    strokeWidth="3.6"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90 100 100)"
                    className="focus-cyan-arc"
                  />
                  <text
                    x="100"
                    y="102"
                    textAnchor="middle"
                    fill="#eef7ff"
                    fontSize="24"
                    fontWeight="500"
                    letterSpacing="1"
                    fontFamily="'Instrument Sans', sans-serif"
                    className="focus-svg-digits"
                  >
                    {activeSprintId ? formatTimer(secondsLeft) : "25:00"}
                  </text>
                  <text
                    x="100"
                    y="116"
                    textAnchor="middle"
                    fill="#8db3cc"
                    fontSize="5.8"
                    fontWeight="500"
                    letterSpacing="0.55"
                    fontFamily="'JetBrains Mono', monospace"
                  >
                    {activeSprintId
                      ? `FOCUS · ${sprintPct}%`
                      : "FOCUS TIMER · READY"}
                  </text>
                </svg>
              </div>

              <div className="focus-chamber-info">
                <span className="artificer-eyebrow-tag">
                  {activeSprintId ? "MISSÃO EM ANDAMENTO" : "PRÓXIMA MISSÃO SUGERIDA"}
                </span>
                <h1 className="focus-theater-title">
                  {stripEmojis(activeSprintId ? activeSprintTitle : recommendedTitle)}
                </h1>

                <div className="focus-microstep-card">
                  <span className="script-sub-tag">PRIMEIRO PASSO DE 5 MINUTOS</span>
                  <p className="focus-theater-note">
                    {executive?.oneMissionNow?.plan.fiveMinuteStep ??
                      "Comece pequeno agora e feche este bloco antes de abrir qualquer outra coisa."}
                  </p>
                </div>

                {activeSprintId ? (
                  <div className="proj-actions">
                    <button
                      type="button"
                      className="act-btn cyan"
                      onClick={() => void onFinishFocus(true)}
                    >
                      <CheckCircle2 size={15} /> Concluir missão
                    </button>
                    <button
                      type="button"
                      className="act-btn crimson"
                      onClick={() => void onFinishFocus(false)}
                    >
                      <Pause size={14} /> Pausar bloco
                    </button>
                  </div>
                ) : (
                  <div className="proj-actions">
                    <button
                      type="button"
                      className="act-btn brass"
                      onClick={() =>
                        void onStartFocus(recommendedTitle, recommendedComp, 25)
                      }
                    >
                      <Play size={14} /> Iniciar 25 min
                    </button>
                    <button
                      type="button"
                      className="act-btn cyan"
                      onClick={() =>
                        void onStartFocus(recommendedTitle, recommendedComp, 15)
                      }
                    >
                      15 min rápido
                    </button>
                    <button
                      type="button"
                      className="act-btn quiet"
                      onClick={() =>
                        void onStartFocus(recommendedTitle, recommendedComp, 45)
                      }
                    >
                      45 min profundo
                    </button>
                  </div>
                )}
              </div>
            </div>
          </ArtificerFrame>
        </div>
      )}

      {/* 3. FINANCIAL RADAR & TREASURY */}
      {projectionKind === "finance" && (
        <div className="proj-surface">
          <ArtificerFrame className="artificer-banner-panel">
            <div className="proj-head">
              <div className="proj-head-text">
                <span className="artificer-eyebrow-tag">
                  RADAR FINANCEIRO &amp; PROPOSTAS
                </span>
                <h1 className="proj-title">Dinheiro na mesa e meta do mês</h1>
              </div>
              <div className="proj-actions">
                <button
                  type="button"
                  className="act-btn brass"
                  onClick={() => {
                    setShowOppForm((v) => !v);
                    setShowGoalForm(false);
                  }}
                >
                  <Plus size={13} /> Nova proposta
                </button>
                <button
                  type="button"
                  className="act-btn quiet"
                  onClick={() => {
                    setShowGoalForm((v) => !v);
                    setShowOppForm(false);
                  }}
                >
                  <Target size={13} /> Definir meta
                </button>
                <button
                  type="button"
                  className="act-close"
                  onClick={onCloseProjection}
                  title="Voltar para J.E.N. (Esc)"
                  aria-label="Fechar radar financeiro"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="finance-strip artificer-kpi-grid">
              <div className="finance-stat artificer-kpi-plate">
                <span>EM ABERTO ({openCount})</span>
                <strong className="tone-cyan">{formatBrl(openValueBrl)}</strong>
              </div>
              <div className="finance-stat artificer-kpi-plate">
                <span>FECHADO NO MÊS</span>
                <strong className="tone-emerald">{formatBrl(wonBrl)}</strong>
              </div>
              <div className="finance-stat artificer-kpi-plate">
                <span>META MENSAL</span>
                <strong className="tone-brass">
                  {goalBrl ? formatBrl(goalBrl) : "Não definida"}
                </strong>
              </div>
              <div className="finance-stat artificer-kpi-plate">
                <span>FALTA PARA META</span>
                <strong className="tone-amber">
                  {remainingGoal !== null ? formatBrl(remainingGoal) : "--"}
                </strong>
              </div>
            </div>

            {goalBrl && goalBrl > 0 && (
              <div className="finance-progress-block">
                <div className="artificer-beam-track">
                  <div
                    className="artificer-beam-fill"
                    style={{ width: `${goalPct}%` }}
                  />
                </div>
                <span className="finance-pct-badge">{goalPct}% DA META</span>
              </div>
            )}

            {showGoalForm && (
              <form
                className="artificer-inline-form"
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
                  className="artificer-input"
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  placeholder="Meta mensal em R$ (ex: 10000)"
                />
                <button type="submit" className="act-btn cyan">
                  Salvar meta
                </button>
              </form>
            )}

            {showOppForm && (
              <form
                className="artificer-inline-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const val = Number.parseFloat(oppValue.replace(",", "."));
                  if (!oppClient.trim() || !Number.isFinite(val) || val <= 0)
                    return;
                  await onAddOpportunity({
                    clientLabel: oppClient.trim(),
                    description: oppDesc.trim() || "Proposta de projeto",
                    valueBrl: val,
                  });
                  setOppClient("");
                  setOppDesc("");
                  setOppValue("");
                  setShowOppForm(false);
                }}
              >
                <input
                  className="artificer-input"
                  value={oppClient}
                  onChange={(e) => setOppClient(e.target.value)}
                  placeholder="Cliente ou projeto"
                />
                <input
                  className="artificer-input"
                  value={oppDesc}
                  onChange={(e) => setOppDesc(e.target.value)}
                  placeholder="Serviço"
                />
                <input
                  className="artificer-input"
                  style={{ maxWidth: 150 }}
                  value={oppValue}
                  onChange={(e) => setOppValue(e.target.value)}
                  placeholder="Valor R$"
                />
                <button type="submit" className="act-btn brass">
                  Guardar
                </button>
              </form>
            )}
          </ArtificerFrame>

          <ArtificerFrame className="artificer-list-panel">
            <div className="artificer-head">
              <h2>ACOMPANHAMENTOS PENDENTES</h2>
              <span className="artificer-head-count">{dueFollowups.length}</span>
            </div>

            <div className="finance-followups">
              {dueFollowups.length === 0 ? (
                <div className="artificer-empty-state">
                  <Target size={22} className="empty-brass-icon" />
                  <p>Nenhuma proposta atrasada agora.</p>
                  <span>
                    Diga à J.E.N. quando enviar um novo orçamento ou clique em{" "}
                    <strong>Nova proposta</strong> acima.
                  </span>
                </div>
              ) : (
                dueFollowups.map((f) => (
                  <div className="artificer-entry-card followup-card" key={f.opportunity.id}>
                    <div className="followup-main">
                      <strong>{f.opportunity.clientLabel}</strong>
                      <p className="muted-caption">
                        <span className="tone-brass">{formatBrl(f.opportunity.valueBrl)}</span> ·{" "}
                        {f.reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="act-btn cyan sm"
                      onClick={() =>
                        void copyText(
                          `fu-${f.opportunity.id}`,
                          f.draftMessage,
                          "Mensagem de acompanhamento copiada."
                        )
                      }
                    >
                      <Copy size={12} /> Copiar mensagem
                    </button>
                  </div>
                ))
              )}
            </div>
          </ArtificerFrame>
        </div>
      )}

      {/* 4. LOCAL DOCUMENT PROJECTION */}
      {projectionKind === "document" && projectedDoc && (
        <div className="proj-surface">
          <ArtificerFrame className="artificer-codex-single">
            <div className="proj-head">
              <div className="proj-head-text">
                <span className="artificer-eyebrow-tag emerald">
                  <Lock size={11} /> LEITURA 100% LOCAL · {projectedDoc.pageCount} PÁGINA(S) ·{" "}
                  {COMPARTMENT_META[projectedDoc.savedCompartment].label.toUpperCase()}
                </span>
                <h1 className="proj-title">{projectedDoc.fileName}</h1>
              </div>
              <div className="proj-actions">
                <button
                  type="button"
                  className="act-btn cyan"
                  onClick={() =>
                    void copyText(
                      "doc-copy",
                      projectedDoc.highlights.join("\n"),
                      "Resumo copiado."
                    )
                  }
                >
                  <Copy size={13} /> Copiar pontos
                </button>
                <button
                  type="button"
                  className="act-btn quiet"
                  onClick={() => onOpenDrawer(projectedDoc.savedCompartment)}
                >
                  <FolderOpen size={13} /> Abrir gaveta
                </button>
                <button
                  type="button"
                  className="act-close"
                  onClick={onCloseProjection}
                  title="Voltar para J.E.N. (Esc)"
                  aria-label="Fechar documento"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="codex-reading-chamber">
              <ul className="doc-clean-list">
                {projectedDoc.highlights.length === 0 ? (
                  <li className="muted-caption">
                    Documento sem texto selecionável.
                  </li>
                ) : (
                  projectedDoc.highlights.map((h, i) => (
                    <li key={i} className="doc-highlight-card">
                      <span className="doc-idx">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span>{h}</span>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </ArtificerFrame>
        </div>
      )}

      {/* 5. DELIVERABLES CODEX STAGE (ENTREGÁVEIS DA J.E.N.) */}
      {projectionKind === "delivery" && activeDelivery && (
        <div
          className={`deliverables-codex-layout ${
            recentDeliveries.length > 1 ? "has-archive" : ""
          }`}
        >
          {/* Main Deliverable Reading Artifact */}
          <ArtificerFrame className="deliverable-main-codex">
            <div className="deliverable-codex-head">
              <div className="deliverable-title-cluster">
                {activeDelivery.compartment === "veterinaria" ? (
                  <EmeraldVaultLock offline />
                ) : (
                  <span className="deliverable-crest" aria-hidden="true">
                    <ScrollText size={19} />
                  </span>
                )}
                <div className="proj-head-text">
                  <div className="deliverable-meta-strip">
                    <span
                      className={`artificer-area-badge ${
                        activeDelivery.compartment === "veterinaria"
                          ? "emerald"
                          : "brass"
                      }`}
                    >
                      {activeDelivery.compartment === "veterinaria" && (
                        <Lock size={10} />
                      )}
                      {activeDelivery.compartment
                        ? COMPARTMENT_META[activeDelivery.compartment].label
                        : activeDelivery.sourceLabel}
                    </span>
                    {activeDelivery.vaultItemStatus === "done" && (
                      <span className="artificer-area-badge cyan">
                        <Check size={10} /> Concluído
                      </span>
                    )}
                    {activeDelivery.timestamp && (
                      <span className="deliverable-timestamp">
                        {formatFriendlyDate(activeDelivery.timestamp)}
                      </span>
                    )}
                  </div>
                  <h1 className="proj-title">
                    {stripEmojis(activeDelivery.title)}
                  </h1>
                </div>
              </div>

              <button
                type="button"
                className="act-close"
                onClick={onCloseProjection}
                title="Voltar para J.E.N. (Esc)"
                aria-label="Fechar entregável"
              >
                <X size={16} />
              </button>
            </div>

            {/* Dedicated Sculpted Brass Action Toolbar */}
            <div className="deliverable-toolbar">
              <button
                type="button"
                className="act-btn cyan"
                onClick={() =>
                  void copyText(
                    activeDelivery.id,
                    `${activeDelivery.title}\n\n${activeDelivery.body}`
                  )
                }
              >
                {copiedKey === activeDelivery.id ? (
                  <Check size={13} />
                ) : (
                  <Copy size={13} />
                )}
                <span>
                  {copiedKey === activeDelivery.id ? "Copiado" : "Copiar texto"}
                </span>
              </button>

              <button
                type="button"
                className="act-btn quiet"
                onClick={() => onSpeak(activeDelivery.body)}
              >
                <Volume2 size={13} />
                <span>Ouvir</span>
              </button>

              <button
                type="button"
                className="act-btn brass"
                onClick={() =>
                  void onStartFocus(
                    stripEmojis(activeDelivery.title),
                    activeDelivery.compartment ?? "secretaria",
                    25
                  )
                }
              >
                <Play size={13} />
                <span>Focar 25 min</span>
              </button>

              {activeDelivery.vaultItemId &&
                activeDelivery.vaultItemStatus !== "done" && (
                  <button
                    type="button"
                    className="act-btn emerald"
                    onClick={() =>
                      void onCompleteItem(activeDelivery.vaultItemId!)
                    }
                  >
                    <CheckCircle2 size={13} />
                    <span>Concluir</span>
                  </button>
                )}

              {activeDelivery.compartment && (
                <button
                  type="button"
                  className="act-btn quiet"
                  onClick={() => onOpenDrawer(activeDelivery.compartment!)}
                >
                  <FolderOpen size={13} />
                  <span>Abrir Gaveta</span>
                </button>
              )}
            </div>

            {/* Illuminated Recessed Reading Chamber */}
            <div className="codex-reading-chamber">
              <div className="delivery-reading-flow">
                <RichText text={activeDelivery.body} />
              </div>
            </div>
          </ArtificerFrame>

          {/* Side Deliverables Archive Rail */}
          {recentDeliveries.length > 1 && (
            <ArtificerFrame className="deliverable-archive-rail">
              <div className="artificer-head">
                <h2>ENTREGÁVEIS RECENTES</h2>
                <span className="artificer-head-count">
                  {recentDeliveries.length}
                </span>
              </div>

              <div className="deliverable-archive-list">
                {recentDeliveries.map((d) => {
                  const isActive = d.id === activeDelivery.id;
                  const areaLabel = d.compartment
                    ? COMPARTMENT_META[d.compartment].shortLabel
                    : d.sourceLabel;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`deliverable-archive-card ${
                        isActive ? "is-active" : ""
                      }`}
                      onClick={() => onSelectDelivery(d)}
                    >
                      <span className="archive-card-icon" aria-hidden="true">
                        <FileText size={14} />
                      </span>
                      <div className="archive-card-body">
                        <strong>{stripEmojis(d.title)}</strong>
                        <span>
                          {areaLabel}
                          {d.timestamp
                            ? ` · ${formatFriendlyDate(d.timestamp)}`
                            : ""}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </ArtificerFrame>
          )}
        </div>
      )}
    </section>
  );
}
