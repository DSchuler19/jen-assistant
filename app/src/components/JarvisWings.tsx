import { Check, Settings, Trash2 } from "lucide-react";
import type {
  Compartment,
  DrawerFilter,
  ExecutiveReportData,
  StatusOverview,
  VaultItem,
} from "../types";
import {
  COMPARTMENT_META,
  formatBrl,
  formatTimer,
  stripEmojis,
} from "../utils/humanize";
import { ArtificerFrame, EmeraldVaultLock } from "./ArtificerOrnament";

interface LeftWingProps {
  status: StatusOverview | null;
  executive: ExecutiveReportData | null;
  openQueue: VaultItem[];
  activeSprintId: string | null;
  activeSprintTitle: string;
  onOpenDrawer: (comp: Compartment) => void;
  onOpenPrivacy: () => void;
  onInspectItem: (item: VaultItem) => void;
  onOpenProjects: (drawer?: DrawerFilter) => void;
}

function itemXp(priority: VaultItem["priority"]): number {
  switch (priority) {
    case "urgent":
      return 200;
    case "high":
      return 150;
    case "medium":
      return 120;
    default:
      return 100;
  }
}

function itemProgressPct(item: VaultItem): number {
  if (item.status === "done") return 100;
  if (item.status === "active") return 68;
  if (item.status === "waiting") return 46;
  return 28;
}

function formatRailSlot(item: VaultItem, fallbackIndex: number): string {
  const defaults = ["09:00", "13:30", "17:00", "19:30"];
  if (item.dueDate) {
    const parsed = new Date(item.dueDate);
    if (!Number.isNaN(parsed.getTime())) {
      const hh = String(parsed.getHours()).padStart(2, "0");
      const mm = String(parsed.getMinutes()).padStart(2, "0");
      if (hh !== "00" || mm !== "00") return `${hh}:${mm}`;
    }
  }
  const created = new Date(item.createdAt);
  if (!Number.isNaN(created.getTime())) {
    const hh = String(created.getHours()).padStart(2, "0");
    const mm = String(created.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
  return defaults[fallbackIndex % defaults.length];
}

export function JarvisLeftWing({
  status,
  executive,
  openQueue,
  activeSprintId,
  activeSprintTitle,
  onOpenDrawer,
  onOpenPrivacy,
  onInspectItem,
  onOpenProjects,
}: LeftWingProps) {
  const compartments = status?.compartments ?? [];

  // Build up to 3 rich timeline entries for TODAY RAIL from real Jen state
  const railEntries: Array<{
    id: string;
    time: string;
    title: string;
    xp: number;
    badge: string;
    tone: "gold" | "cyan";
    item?: VaultItem;
  }> = [];

  if (activeSprintId) {
    railEntries.push({
      id: `sprint-${activeSprintId}`,
      time: "AGORA",
      title: stripEmojis(activeSprintTitle || "Bloco de Foco em Curso"),
      xp: 150,
      badge: "Em Foco",
      tone: "gold",
    });
  }

  for (const item of openQueue) {
    if (railEntries.length >= 3) break;
    const compMeta = COMPARTMENT_META[item.compartment];
    railEntries.push({
      id: item.id,
      time: formatRailSlot(item, railEntries.length),
      title: stripEmojis(item.title),
      xp: itemXp(item.priority),
      badge: compMeta.shortLabel,
      tone: railEntries.length === 2 ? "cyan" : "gold",
      item,
    });
  }

  if (railEntries.length === 0 && executive?.oneMissionNow?.plan) {
    railEntries.push({
      id: "mission-now",
      time: "09:00",
      title: stripEmojis(executive.oneMissionNow.plan.missionTitle),
      xp: 150,
      badge: "Missão",
      tone: "gold",
    });
  }

  return (
    <aside className="artificer-wing left-wing">
      {/* 1. PRIVACY VAULTS PANEL */}
      <ArtificerFrame className="vaults-panel">
        <div className="artificer-head">
          <h2>PRIVACY VAULTS</h2>
          <button
            type="button"
            className="artificer-head-icon"
            onClick={onOpenPrivacy}
            title="Abrir painel de Sigilo & Privacidade"
            aria-label="Configurações de Sigilo"
          >
            <Settings size={15} strokeWidth={1.8} />
          </button>
        </div>

        <div className="vault-drawer-list">
          {(
            [
              "veterinaria",
              "design",
              "presenca_digital",
              "secretaria",
            ] as Compartment[]
          ).map((compId) => {
            const found = compartments.find((c) => c.id === compId);
            const openCount = found
              ? found.counts.active + found.counts.inbox
              : 0;
            const meta = COMPARTMENT_META[compId];
            const litDots = Math.min(4, Math.max(1, openCount > 0 ? Math.min(4, Math.ceil(openCount / 2)) : 1));

            return (
              <button
                key={compId}
                type="button"
                className="vault-drawer-card"
                onClick={() => onOpenDrawer(compId)}
              >
                <EmeraldVaultLock offline={meta.offlineLocked} />
                <div className="vault-drawer-body">
                  <div className="vault-drawer-top">
                    <strong>
                      {meta.label}
                      {meta.offlineLocked ? " · Offline" : ""}
                    </strong>
                    <span className="vault-dots" aria-hidden="true">
                      {[0, 1, 2, 3].map((dot) => (
                        <i
                          key={dot}
                          className={dot < litDots ? "is-lit" : ""}
                        />
                      ))}
                    </span>
                  </div>
                  <div className="vault-drawer-bottom">
                    <span>
                      Cofre Criptografado
                      {openCount > 0 ? ` · ${openCount}` : ""}
                    </span>
                    <span className="vault-blocks" aria-hidden="true">
                      {[0, 1, 2, 3].map((b) => (
                        <i
                          key={b}
                          className={
                            b < Math.min(4, openCount)
                              ? b === 3
                                ? "is-gold"
                                : "is-active"
                              : ""
                          }
                        />
                      ))}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </ArtificerFrame>

      {/* 2. TODAY RAIL PANEL */}
      <ArtificerFrame className="today-rail-panel">
        <div className="artificer-head">
          <h2>TODAY RAIL</h2>
          <button
            type="button"
            className="artificer-head-link"
            onClick={() => onOpenProjects("all")}
          >
            VER TUDO
          </button>
        </div>

        <div className="today-timeline">
          {railEntries.length === 0 ? (
            <p className="artificer-empty">
              Nenhum bloco pendente hoje. Diga uma missão à J.E.N.
            </p>
          ) : (
            railEntries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="timeline-row"
                onClick={() => {
                  if (entry.item) {
                    onInspectItem(entry.item);
                  } else {
                    onOpenProjects("all");
                  }
                }}
              >
                <span className="timeline-hour">{entry.time}</span>
                <span className="timeline-axis" aria-hidden="true">
                  <span className={`timeline-node ${entry.tone}`} />
                </span>
                <div className="timeline-content">
                  <strong className="timeline-title">{entry.title}</strong>
                  <div className="timeline-pills">
                    <span className="xp-pill">+{entry.xp} XP</span>
                    <span className="status-pill">{entry.badge}</span>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </ArtificerFrame>
    </aside>
  );
}

interface RightWingProps {
  openQueue: VaultItem[];
  allItems: VaultItem[];
  executive: ExecutiveReportData | null;
  activeSprintId: string | null;
  activeSprintMinutes: number;
  secondsLeft: number;
  onOpenProjects: (drawer?: DrawerFilter) => void;
  onOpenFocus: () => void;
  onOpenFinance: () => void;
  onInspectItem: (item: VaultItem) => void;
  onCompleteItem: (id: string, done: boolean) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
}

export function JarvisRightWing({
  openQueue,
  allItems,
  executive,
  activeSprintId,
  activeSprintMinutes,
  secondsLeft,
  onOpenProjects,
  onOpenFocus,
  onOpenFinance,
  onInspectItem,
  onCompleteItem,
  onDeleteItem,
}: RightWingProps) {
  // Show up to 4 quests: active/open first, supplemented by recently completed items
  const completedRecent = allItems
    .filter((i) => i.status === "done")
    .slice(0, 2);
  const questItems = [...openQueue.slice(0, 4)];
  if (questItems.length < 4) {
    for (const doneItem of completedRecent) {
      if (questItems.length >= 4) break;
      if (!questItems.some((q) => q.id === doneItem.id)) {
        questItems.push(doneItem);
      }
    }
  }

  // Focus timer progress (coordinates in 200x200 dial space, matching focus-gears.png)
  const totalSprintSecs = Math.max(1, (activeSprintMinutes || 25) * 60);
  const timerProgress = activeSprintId
    ? Math.max(0.06, Math.min(1, secondsLeft / totalSprintSecs))
    : 0.78;
  const ringR = 45.5;
  const ringC = 2 * Math.PI * ringR;
  const dashOffset = ringC * (1 - timerProgress);
  const timerDigits = activeSprintId ? formatTimer(secondsLeft) : "25:00";
  const timerSub = activeSprintId
    ? "FOCUS TIMER · ACTIVE"
    : "FOCUS TIMER · READY";

  // Financial Radar live metrics
  const openMoney = executive?.moneyOnTheTable?.totalOpenValueBrl ?? 0;
  const wonBrl = executive?.financialPulse?.wonBrl ?? 0;
  const goalBrl = executive?.financialPulse?.goalBrl ?? null;
  const displayValue = wonBrl > 0 ? wonBrl : openMoney;
  const yieldPct =
    goalBrl && goalBrl > 0
      ? Math.min(100, (wonBrl / goalBrl) * 100)
      : wonBrl + openMoney > 0
        ? (wonBrl / Math.max(1, wonBrl + openMoney)) * 100
        : 94.2;

  return (
    <aside className="artificer-wing right-wing">
      <ArtificerFrame className="taverna-unified-panel">
        {/* 1. TAVERNA QUESTS CHECKLIST */}
        <div className="artificer-head">
          <h2>TAVERNA QUESTS &amp; RADAR</h2>
          <button
            type="button"
            className="artificer-head-link"
            onClick={() => onOpenProjects("all")}
            title="Ver todas as tarefas nas Gavetas"
          >
            ({openQueue.length})
          </button>
        </div>

        <div className="taverna-quests-list">
          {questItems.length === 0 ? (
            <p className="artificer-empty">
              Sem missões abertas na fila. Crie uma por voz ou comando.
            </p>
          ) : (
            questItems.map((item) => {
              const isDone = item.status === "done";
              const xp = itemXp(item.priority);
              const pct = itemProgressPct(item);
              return (
                <div
                  key={item.id}
                  className={`quest-row ${isDone ? "is-done" : ""}`}
                >
                  <div className="quest-row-top">
                    <button
                      type="button"
                      className={`quest-check ${isDone ? "checked" : ""}`}
                      onClick={() => void onCompleteItem(item.id, !isDone)}
                      title={isDone ? "Reabrir missão" : "Concluir missão"}
                      aria-label={isDone ? "Reabrir missão" : "Concluir missão"}
                    >
                      {isDone && <Check size={11} strokeWidth={3} />}
                    </button>

                    <button
                      type="button"
                      className="quest-title-btn"
                      onClick={() => onInspectItem(item)}
                      title={stripEmojis(item.title)}
                    >
                      {stripEmojis(item.title)}
                    </button>

                    <span className="quest-xp">+{xp} XP</span>

                    <button
                      type="button"
                      className="quest-del-btn"
                      onClick={() => void onDeleteItem(item.id)}
                      title="Apagar missão"
                      aria-label="Apagar missão"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>

                  <div className="quest-bar-track" aria-hidden="true">
                    <div
                      className={`quest-bar-fill ${isDone ? "is-full" : ""}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 2. MECHANICAL CLOCKWORK FOCUS TIMER DIAL (100% proportionally contained SVG) */}
        <div className="focus-clockwork-zone">
          <button
            type="button"
            className={`focus-clockwork-btn ${activeSprintId ? "is-running" : ""}`}
            onClick={onOpenFocus}
            aria-label={`Cronômetro de foco: ${timerDigits}`}
            title="Abrir cronômetro de foco da J.E.N."
          >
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
                  id="focusArcGrad"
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
                stroke="url(#focusArcGrad)"
                strokeWidth="3.6"
                strokeLinecap="round"
                strokeDasharray={ringC}
                strokeDashoffset={dashOffset}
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
                {timerDigits}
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
                {timerSub}
              </text>
            </svg>
          </button>
        </div>

        {/* 3. FINANCIAL RADAR CHART CARD */}
        <button
          type="button"
          className="financial-radar-card"
          onClick={onOpenFinance}
          title="Abrir Radar Financeiro & Propostas"
        >
          <div className="financial-radar-head">
            <span className="radar-title">FINANCIAL RADAR</span>
            <strong className="radar-amount">
              {displayValue > 0 ? `+${formatBrl(displayValue)}` : formatBrl(0)}
            </strong>
          </div>

          <div className="financial-chart-wrap" aria-hidden="true">
            <svg className="financial-chart-svg" viewBox="0 0 240 84" preserveAspectRatio="none">
              <defs>
                <linearGradient id="finLineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#38d9f5" />
                  <stop offset="68%" stopColor="#67e8f9" />
                  <stop offset="86%" stopColor="#f0ca75" />
                  <stop offset="100%" stopColor="#ffe5a0" />
                </linearGradient>
                <linearGradient id="finAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#38d9f5" stopOpacity="0.28" />
                  <stop offset="72%" stopColor="#123a52" stopOpacity="0.1" />
                  <stop offset="100%" stopColor="#0c1724" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* Subtle drafting grid */}
              {[18, 38, 58, 76].map((y) => (
                <line
                  key={`h-${y}`}
                  x1="0"
                  y1={y}
                  x2="240"
                  y2={y}
                  stroke="rgba(197, 157, 82, 0.1)"
                  strokeWidth="0.7"
                />
              ))}
              {[34, 68, 102, 136, 170, 204].map((x) => (
                <line
                  key={`v-${x}`}
                  x1={x}
                  y1="4"
                  x2={x}
                  y2="78"
                  stroke="rgba(197, 157, 82, 0.08)"
                  strokeWidth="0.7"
                />
              ))}
              {/* Area fill */}
              <path
                d="M0 72 C20 66, 32 58, 48 63 C64 68, 76 47, 94 53 C112 59, 126 38, 146 41 C166 44, 176 28, 192 31 C208 34, 222 14, 240 8 L240 82 L0 82 Z"
                fill="url(#finAreaGrad)"
              />
              {/* Main glowing cyan-to-gold yield curve */}
              <path
                d="M0 72 C20 66, 32 58, 48 63 C64 68, 76 47, 94 53 C112 59, 126 38, 146 41 C166 44, 176 28, 192 31 C208 34, 222 14, 240 8"
                fill="none"
                stroke="url(#finLineGrad)"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              {/* Glowing gold milestone node right on the curve peak */}
              <circle cx="192" cy="31" r="6.5" fill="#f3cf7a" opacity="0.26" />
              <circle cx="192" cy="31" r="2.8" fill="#fff3ca" />
            </svg>
          </div>

          <div className="financial-radar-foot">
            <span className="radar-plus-ticks" aria-hidden="true">
              + &nbsp; + &nbsp; + &nbsp; + &nbsp; +
            </span>
            <span className="radar-yield">
              NET YIELD: <strong>{yieldPct.toFixed(1)}%</strong>
            </span>
          </div>
        </button>
      </ArtificerFrame>
    </aside>
  );
}
