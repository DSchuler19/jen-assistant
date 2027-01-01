import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  FolderOpen,
  Lock,
  Play,
  RotateCcw,
  ScrollText,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  Compartment,
  ContentAngle,
  DrawerFilter,
  ExecutiveReportData,
  StatusOverview,
  VaultItem,
} from "../types";
import {
  COMPARTMENT_META,
  STATUS_LABELS,
  formatFriendlyDate,
  stripEmojis,
} from "../utils/humanize";
import { ArtificerFrame } from "./ArtificerOrnament";
import { RichText } from "./RichText";

interface ProjectsDrawersViewProps {
  selectedDrawer: DrawerFilter;
  onSelectDrawer: (d: DrawerFilter) => void;
  drawerSearch: string;
  onSearchChange: (v: string) => void;
  drawerItems: VaultItem[];
  drawerLoading: boolean;
  allItems: VaultItem[];
  status: StatusOverview | null;
  executive: ExecutiveReportData | null;
  sparkTopic: string;
  setSparkTopic: (v: string) => void;
  sparkedAngles: ContentAngle[];
  onSparkContent: (topic: string) => Promise<void>;
  onCompleteItem: (id: string, done: boolean) => Promise<void>;
  onEditItem: (id: string, title: string, content: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onStartFocus: (title: string, compartment: Compartment) => Promise<void>;
  onOpenInStage: (item: VaultItem) => void;
  onToast: (msg: string) => void;
}

const DRAWER_ORDER: DrawerFilter[] = [
  "all",
  "design",
  "presenca_digital",
  "secretaria",
  "veterinaria",
];

export function ProjectsDrawersView({
  selectedDrawer,
  onSelectDrawer,
  drawerSearch,
  onSearchChange,
  drawerItems,
  drawerLoading,
  allItems,
  status,
  executive,
  sparkTopic,
  setSparkTopic,
  onSparkContent,
  onCompleteItem,
  onEditItem,
  onDeleteItem,
  onStartFocus,
  onOpenInStage,
  onToast,
}: ProjectsDrawersViewProps) {
  const [statusFilter, setStatusFilter] = useState<"open" | "done" | "all">(
    "open"
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [sparkBusy, setSparkBusy] = useState(false);

  const countByDrawer = (d: DrawerFilter): number => {
    if (d === "all") {
      return (status?.compartments ?? []).reduce(
        (acc, c) => acc + c.counts.active + c.counts.inbox,
        0
      );
    }
    const found = status?.compartments.find((c) => c.id === d);
    return found ? found.counts.active + found.counts.inbox : 0;
  };

  const filteredItems = drawerItems.filter((item) => {
    if (statusFilter === "open") {
      return item.status !== "done" && item.status !== "archived";
    }
    if (statusFilter === "done") {
      return item.status === "done";
    }
    return item.status !== "archived";
  });

  const activeProductionItems =
    executive?.productionBoard?.columns?.em_producao ??
    allItems.filter((i) => i.status === "active");
  const stalledProjects = executive?.stalledProjects ?? [];

  const copyText = async (text: string, msg = "Copiado.") => {
    try {
      await navigator.clipboard.writeText(stripEmojis(text));
      onToast(msg);
    } catch {
      onToast("Não foi possível copiar.");
    }
  };

  return (
    <div className="artificer-split-layout">
      {/* LEFT MAIN VAULT & DELIVERABLES ARCHIVE */}
      <ArtificerFrame className="artificer-vault-archive-panel">
        <div className="artificer-head">
          <h2>COFRES &amp; ENTREGÁVEIS SALVOS</h2>
          <span className="artificer-head-count">
            {filteredItems.length} item(ns)
          </span>
        </div>

        <div className="drawer-nav-bar">
          <div className="artificer-vault-tabs" role="tablist">
            {DRAWER_ORDER.map((d) => {
              const isAll = d === "all";
              const meta = isAll ? null : COMPARTMENT_META[d];
              const count = countByDrawer(d);
              const isActive = selectedDrawer === d;
              return (
                <button
                  key={d}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`artificer-vault-tab ${isActive ? "active" : ""} ${
                    d === "veterinaria" ? "is-vet" : ""
                  }`}
                  onClick={() => onSelectDrawer(d)}
                >
                  {d === "veterinaria" && <Lock size={12} />}
                  <span>{isAll ? "Todas" : meta!.label}</span>
                  <span className="vault-tab-badge">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="drawer-controls-row">
            <div className="artificer-search-box">
              <Search size={14} className="search-brass-icon" />
              <input
                className="artificer-search-input"
                value={drawerSearch}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={
                  selectedDrawer === "all"
                    ? "Buscar entregáveis e tarefas em todos os cofres..."
                    : `Buscar em ${COMPARTMENT_META[selectedDrawer].label}...`
                }
              />
              {drawerSearch && (
                <button
                  type="button"
                  className="quiet-icon-btn"
                  onClick={() => onSearchChange("")}
                  aria-label="Limpar busca"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="artificer-filter-pills">
              {(
                [
                  ["open", "Abertos"],
                  ["done", "Concluídos"],
                  ["all", "Todos"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`filter-pill-btn ${
                    statusFilter === key ? "active" : ""
                  }`}
                  onClick={() => setStatusFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="artificer-scroll-stack">
          {drawerLoading ? (
            <p className="muted-caption">Abrindo cofre...</p>
          ) : filteredItems.length === 0 ? (
            <div className="artificer-empty-state">
              <FolderOpen size={24} className="empty-brass-icon" />
              <p>
                {drawerSearch
                  ? `Nada encontrado para "${drawerSearch}".`
                  : "Nenhum entregável ou tarefa neste cofre."}
              </p>
              <span>
                Fale com a J.E.N. no Núcleo ou crie roteiros na barra ao lado.
              </span>
            </div>
          ) : (
            filteredItems.map((item) => {
              const meta = COMPARTMENT_META[item.compartment];
              const isExpanded = !!expandedIds[item.id];
              const isLong =
                item.content.length > 180 || item.content.includes("\n");
              const isEditing = editingId === item.id;

              return (
                <article
                  key={item.id}
                  className={`artificer-deliverable-card ${
                    item.status === "done" ? "is-done" : ""
                  }`}
                >
                  {isEditing ? (
                    <form
                      className="edit-stack"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!editTitle.trim()) return;
                        await onEditItem(
                          item.id,
                          editTitle.trim(),
                          editContent.trim()
                        );
                        setEditingId(null);
                      }}
                    >
                      <input
                        className="artificer-input"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                      />
                      <textarea
                        className="artificer-textarea"
                        rows={4}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                      />
                      <div className="proj-actions">
                        <button type="submit" className="act-btn cyan sm">
                          <Check size={13} /> Salvar
                        </button>
                        <button
                          type="button"
                          className="act-btn quiet sm"
                          onClick={() => setEditingId(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="row-item-top">
                        <div className="row-item-main">
                          <div className="deliverable-card-badges">
                            <span
                              className={`artificer-area-badge ${
                                meta.offlineLocked ? "emerald" : "brass"
                              }`}
                            >
                              {meta.offlineLocked && <Lock size={10} />}
                              {meta.shortLabel}
                            </span>
                            <span className="artificer-status-tag">
                              {STATUS_LABELS[item.status]}
                            </span>
                            <span className="deliverable-timestamp">
                              {formatFriendlyDate(item.updatedAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="deliverable-title-link"
                            onClick={() => onOpenInStage(item)}
                            title="Abrir no palco de entregáveis"
                          >
                            {stripEmojis(item.title)}
                          </button>
                        </div>

                        <div className="row-item-actions">
                          <button
                            type="button"
                            className="brass-icon-action"
                            title="Abrir no Palco de Entregáveis"
                            onClick={() => onOpenInStage(item)}
                          >
                            <ExternalLink size={14} />
                          </button>
                          <button
                            type="button"
                            className="brass-icon-action"
                            title="Copiar conteúdo"
                            onClick={() =>
                              void copyText(
                                `${item.title}\n\n${item.content}`,
                                "Entregável copiado."
                              )
                            }
                          >
                            <Copy size={14} />
                          </button>
                          <button
                            type="button"
                            className="brass-icon-action"
                            title="Editar"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditTitle(stripEmojis(item.title));
                              setEditContent(stripEmojis(item.content));
                              setExpandedIds((p) => ({
                                ...p,
                                [item.id]: true,
                              }));
                            }}
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            className="brass-icon-action cyan"
                            title={
                              item.status !== "done" ? "Concluir" : "Reabrir"
                            }
                            onClick={() =>
                              void onCompleteItem(
                                item.id,
                                item.status !== "done"
                              )
                            }
                          >
                            {item.status !== "done" ? (
                              <CheckCircle2 size={14} />
                            ) : (
                              <RotateCcw size={14} />
                            )}
                          </button>
                          <button
                            type="button"
                            className="brass-icon-action danger"
                            title="Apagar"
                            onClick={() => void onDeleteItem(item.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {item.content && item.content !== item.title && (
                        <div
                          className={`row-item-body deliverable-preview-box ${
                            isExpanded || !isLong ? "expanded" : "clamped"
                          }`}
                        >
                          <RichText text={item.content} compact />
                        </div>
                      )}

                      <div className="row-item-foot">
                        <button
                          type="button"
                          className="text-act brass"
                          onClick={() => onOpenInStage(item)}
                        >
                          <ScrollText size={12} /> Abrir entregável
                        </button>

                        {isLong && (
                          <button
                            type="button"
                            className="text-act"
                            onClick={() =>
                              setExpandedIds((p) => ({
                                ...p,
                                [item.id]: !p[item.id],
                              }))
                            }
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp size={13} /> Recolher
                              </>
                            ) : (
                              <>
                                <ChevronDown size={13} /> Expandir aqui
                              </>
                            )}
                          </button>
                        )}

                        {item.status !== "done" && (
                          <button
                            type="button"
                            className="text-act cyan"
                            onClick={() =>
                              void onStartFocus(
                                stripEmojis(item.title),
                                item.compartment
                              )
                            }
                          >
                            <Play size={11} /> Focar 25 min
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })
          )}
        </div>
      </ArtificerFrame>

      {/* RIGHT SIDEBAR — SCRIPT FORGE + ACTIVE PRODUCTION */}
      <aside className="artificer-side-stack">
        <ArtificerFrame className="artificer-side-panel">
          <div className="artificer-head">
            <h2>FORJAR ROTEIROS</h2>
            <Sparkles size={14} className="head-brass-glyph" />
          </div>

          <form
            className="side-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!sparkTopic.trim() || sparkBusy) return;
              setSparkBusy(true);
              try {
                await onSparkContent(sparkTopic.trim());
              } finally {
                setSparkBusy(false);
              }
            }}
          >
            <input
              className="artificer-input"
              value={sparkTopic}
              onChange={(e) => setSparkTopic(e.target.value)}
              placeholder="Sobre o que você quer gravar?"
            />
            <button
              type="submit"
              className="act-btn brass full"
              disabled={sparkBusy}
            >
              <Sparkles size={13} />
              <span>{sparkBusy ? "Projetando..." : "Projetar 3 formatos"}</span>
            </button>
          </form>
        </ArtificerFrame>

        <ArtificerFrame className="artificer-side-panel production-panel">
          <div className="artificer-head">
            <h2>EM PRODUÇÃO</h2>
            <span className="artificer-head-count">
              {activeProductionItems.length}
            </span>
          </div>

          {executive?.productionBoard?.advice && (
            <p className="production-advice-note">
              {executive.productionBoard.advice}
            </p>
          )}

          <div className="artificer-scroll-stack compact">
            {activeProductionItems.length === 0 ? (
              <p className="muted-caption">Nenhum projeto em andamento.</p>
            ) : (
              activeProductionItems.slice(0, 8).map((item) => (
                <div className="artificer-mini-card" key={item.id}>
                  <button
                    type="button"
                    className="side-mini-btn"
                    onClick={() => onOpenInStage(item)}
                  >
                    <span>{stripEmojis(item.title)}</span>
                    <small>{COMPARTMENT_META[item.compartment].shortLabel}</small>
                  </button>
                  <button
                    type="button"
                    className="brass-icon-action cyan"
                    title="Concluir"
                    onClick={() => void onCompleteItem(item.id, true)}
                  >
                    <CheckCircle2 size={13} />
                  </button>
                  <button
                    type="button"
                    className="brass-icon-action danger"
                    title="Apagar"
                    onClick={() => void onDeleteItem(item.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}

            {stalledProjects.length > 0 && (
              <div className="side-stalled">
                <h3 className="stalled-heading">
                  <AlertTriangle size={12} /> PARADOS ({stalledProjects.length})
                </h3>
                {stalledProjects.map((s) => (
                  <div className="artificer-mini-card is-stalled" key={s.item.id}>
                    <button
                      type="button"
                      className="side-mini-btn"
                      onClick={() => onOpenInStage(s.item)}
                    >
                      <span>{stripEmojis(s.item.title)}</span>
                      <small>{s.daysIdle} dia(s) sem avanço</small>
                    </button>
                    <button
                      type="button"
                      className="brass-icon-action cyan"
                      title="Retomar em foco"
                      onClick={() =>
                        void onStartFocus(
                          stripEmojis(s.item.title),
                          s.item.compartment
                        )
                      }
                    >
                      <Play size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </ArtificerFrame>
      </aside>
    </div>
  );
}
