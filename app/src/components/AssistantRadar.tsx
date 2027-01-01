import { Coins, FolderLock, Layers, Target, Users } from "lucide-react";
import type { AssistantRoleId, Compartment, ExecutiveReportData, StatusOverview } from "../types";

interface AssistantRadarProps {
  activeAssistant: AssistantRoleId;
  activeNote: string | null;
  executive: ExecutiveReportData | null;
  status: StatusOverview | null;
  onSelectDrawer: (compartment: Compartment) => void;
}

const COMPARTMENT_META: Record<Compartment, { label: string; badge: string; offline?: boolean }> = {
  veterinaria: { label: "Veterinária", badge: "100% Offline", offline: true },
  design: { label: "Design", badge: "Local Padrão" },
  presenca_digital: { label: "Presença Digital", badge: "Híbrido Limpo" },
  secretaria: { label: "Secretária", badge: "Rotina & Dia" },
};

export function AssistantRadar({
  activeAssistant,
  activeNote,
  executive,
  status,
  onSelectDrawer,
}: AssistantRadarProps) {
  const openValue = executive?.moneyOnTheTable?.totalOpenValueBrl ?? 0;
  const openCount = executive?.moneyOnTheTable?.openCount ?? 0;
  const stalledCount = executive?.stalledProjects?.length ?? 0;
  const streak = executive?.consistency?.streakDays ?? 0;
  const activeSprintTitle = executive?.activeSprint?.missionTitle ?? null;

  const cards: Array<{
    id: AssistantRoleId;
    name: string;
    role: string;
    detail: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "secretary",
      name: "Mini-Secretária",
      role: "Captura & Leitor Offline",
      detail:
        activeAssistant === "secretary" && activeNote
          ? activeNote
          : `${status?.protectedTermCount ?? 0} termo(s) protegido(s) no cofre`,
      icon: <Users size={14} />,
    },
    {
      id: "producer",
      name: "Mini-Produtor",
      role: "Projetos & Conteúdo",
      detail:
        activeAssistant === "producer" && activeNote
          ? activeNote
          : stalledCount > 0
            ? `${stalledCount} projeto(s) no radar`
            : "Esteira saudável e sem travas",
      icon: <Layers size={14} />,
    },
    {
      id: "coach",
      name: "Mini-Coach",
      role: "Foco & Anti-Procrastinação",
      detail:
        activeAssistant === "coach" && activeNote
          ? activeNote
          : activeSprintTitle
            ? `Em foco: ${activeSprintTitle}`
            : `Sequência de ${streak} dia(s) · pronto`,
      icon: <Target size={14} />,
    },
    {
      id: "finance",
      name: "Mini-Financeiro",
      role: "Caixa & Propostas",
      detail:
        activeAssistant === "finance" && activeNote
          ? activeNote
          : `${openCount} proposta(s) · ${openValue.toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            })}`,
      icon: <Coins size={14} />,
    },
  ];

  const countsByComp = new Map<Compartment, number>();
  for (const c of status?.compartments ?? []) {
    countsByComp.set(c.id, c.counts.active + c.counts.inbox);
  }

  return (
    <div className="cockpit-col-stack">
      <section className="hud-panel">
        <div className="panel-head">
          <span className="hud-kicker">EQUIPE AO VIVO</span>
          <span className="hud-mono cyan">4 ATIVOS</span>
        </div>

        <div className="radar-list">
          {cards.map((card) => {
            const isActive = activeAssistant === card.id;
            return (
              <div
                key={card.id}
                className={`radar-card ${isActive ? "active" : ""}`}
              >
                <div className="radar-card-top">
                  <span className="radar-name">
                    {card.icon} {card.name}
                  </span>
                  <span className={`radar-status ${isActive ? "live" : ""}`}>
                    {isActive ? "● AGINDO" : "pronto"}
                  </span>
                </div>
                <div className="radar-role">{card.role}</div>
                <div className="radar-detail">{card.detail}</div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="hud-panel">
        <div className="panel-head">
          <span className="hud-kicker">
            <FolderLock size={13} /> 4 GAVETAS ISOLADAS
          </span>
          <span className="hud-mono emerald">AES LOCAL</span>
        </div>

        <div className="drawer-mini-grid">
          {(Object.keys(COMPARTMENT_META) as Compartment[]).map((comp) => {
            const meta = COMPARTMENT_META[comp];
            const activeCount = countsByComp.get(comp) ?? 0;
            return (
              <button
                key={comp}
                type="button"
                className={`drawer-mini-card ${meta.offline ? "offline" : ""}`}
                onClick={() => onSelectDrawer(comp)}
              >
                <div className="drawer-mini-top">
                  <strong>{meta.label}</strong>
                  <span className="hud-mono">{activeCount}</span>
                </div>
                <span className="drawer-mini-badge">{meta.badge}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
