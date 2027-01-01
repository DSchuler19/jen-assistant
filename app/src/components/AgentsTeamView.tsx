import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderOpen,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  Compartment,
  SpecialistAgentData,
  TeamJobSnapshotData,
} from "../types";
import { COMPARTMENT_META, formatFriendlyDate, stripEmojis } from "../utils/humanize";
import { ArtificerFrame } from "./ArtificerOrnament";
import { RichText } from "./RichText";

interface AgentsTeamViewProps {
  specialists: SpecialistAgentData[];
  teamJobs: TeamJobSnapshotData[];
  airGap: boolean;
  onCreateSpecialist: (input: {
    name: string;
    role: string;
    domain: string;
    compartmentScope: Compartment | "multi";
    instructions: string;
    qualityRules: string[];
    staleAfterDays: number;
  }) => Promise<void>;
  onUpdateSpecialist: (
    id: string,
    input: {
      role?: string;
      domain?: string;
      instructions?: string;
      qualityRules?: string[];
      staleAfterDays?: number;
      revisionNotes?: string;
    }
  ) => Promise<void>;
  onDeleteSpecialist: (id: string) => Promise<void>;
  onRunSpecialist: (id: string, prompt: string) => Promise<string | null>;
  onLaunchTeam: (input: {
    projectName: string;
    objective: string;
    compartment: Compartment;
    steps: Array<{
      specialistName: string;
      role: string;
      domain: string;
      staleAfterDays: number;
      taskPrompt: string;
    }>;
  }) => Promise<void>;
  onOpenFolder: (pathOrName?: string) => Promise<void>;
  onOpenDrawer: (comp: Compartment) => void;
  onOpenDeliverable?: (input: {
    title: string;
    body: string;
    compartment?: Compartment;
    sourceLabel: string;
  }) => void;
  onToast: (msg: string) => void;
}

type TeamPresetId = "instagram_campaign" | "design_launch" | "custom_single";

interface DraftTeamStep {
  specialistName: string;
  role: string;
  domain: string;
  staleAfterDays: number;
  taskPrompt: string;
}

function buildPresetSteps(preset: TeamPresetId, topic: string): DraftTeamStep[] {
  const cleanTopic = topic.trim() || "o tema definido no objetivo";
  if (preset === "instagram_campaign") {
    return [
      {
        specialistName: "Estrategista de Instagram",
        role: "Definir pilares editoriais, ângulos e calendário semanal de postagem manual",
        domain: "instagram",
        staleAfterDays: 14,
        taskPrompt: `Monte uma estratégia enxuta e calendário semanal (3 a 5 posts) sobre: ${cleanTopic}.`,
      },
      {
        specialistName: "Copywriter de Carrossel e Legendas",
        role: "Escrever carrossel slide a slide e legendas sem clichê de IA",
        domain: "copy",
        staleAfterDays: 14,
        taskPrompt: `Com base na estratégia anterior, escreva 1 carrossel completo slide a slide + legendas prontas para publicação manual sobre: ${cleanTopic}.`,
      },
      {
        specialistName: "Roteirista de Reels e Direção Visual",
        role: "Criar roteiro curto com gancho forte, falas naturais e direção de gravação/arte",
        domain: "video",
        staleAfterDays: 14,
        taskPrompt: `Alinhado à estratégia e à copy anteriores, crie 1 roteiro de Reels de 30-45s com gancho inicial, cenas e orientações visuais práticas.`,
      },
    ];
  }
  if (preset === "design_launch") {
    return [
      {
        specialistName: "Diretor Criativo de Design",
        role: "Estruturar conceito visual, paleta, tipografia e direção estética",
        domain: "design",
        staleAfterDays: 30,
        taskPrompt: `Estruture a direção criativa e checklist de referências para: ${cleanTopic}.`,
      },
      {
        specialistName: "Copywriter de Apresentação",
        role: "Redigir narrativa de portfólio, proposta e legenda de bastidores",
        domain: "copy",
        staleAfterDays: 14,
        taskPrompt: `Crie a narrativa de apresentação do projeto e 2 textos curtos de divulgação manual.`,
      },
    ];
  }
  return [
    {
      specialistName: "Especialista Sob Demanda",
      role: "Executar análise e entrega estruturada no domínio do projeto",
      domain: "custom",
      staleAfterDays: 30,
      taskPrompt: `Execute a entrega principal completa para: ${cleanTopic}.`,
    },
  ];
}

const LIFECYCLE_LABELS: Record<string, string> = {
  created: "criado agora",
  reused: "reutilizado",
  refreshed: "atualizado",
};

export function AgentsTeamView({
  specialists,
  teamJobs,
  airGap,
  onCreateSpecialist,
  onUpdateSpecialist,
  onDeleteSpecialist,
  onRunSpecialist,
  onLaunchTeam,
  onOpenFolder,
  onOpenDrawer,
  onOpenDeliverable,
  onToast,
}: AgentsTeamViewProps) {
  const [showNewAgent, setShowNewAgent] = useState(false);
  const [showNewTeam, setShowNewTeam] = useState(false);
  const [busy, setBusy] = useState(false);

  // Create specialist form state
  const [agentName, setAgentName] = useState("");
  const [agentDomain, setAgentDomain] = useState("copy");
  const [agentRole, setAgentRole] = useState("");
  const [agentScope, setAgentScope] = useState<Compartment | "multi">("presenca_digital");
  const [agentStaleDays, setAgentStaleDays] = useState("14");
  const [agentInstructions, setAgentInstructions] = useState("");
  const [agentRules, setAgentRules] = useState(
    "Zero clichê de IA; Português brasileiro natural; Publicação 100% manual"
  );

  // Launch team form state
  const [teamPreset, setTeamPreset] = useState<TeamPresetId>("instagram_campaign");
  const [teamProjectName, setTeamProjectName] = useState("");
  const [teamObjective, setTeamObjective] = useState("");
  const [teamCompartment, setTeamCompartment] = useState<Compartment>("presenca_digital");
  const [customDomain, setCustomDomain] = useState("arquitetura");
  const [customAgentName, setCustomAgentName] = useState("Consultor Especialista");

  // Inline specialist edit / run states
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editInstructions, setEditInstructions] = useState("");
  const [editRules, setEditRules] = useState("");
  const [editStaleDays, setEditStaleDays] = useState("30");
  const [editNotes, setEditNotes] = useState("");

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testPrompt, setTestPrompt] = useState("");
  const [testOutputs, setTestOutputs] = useState<Record<string, string>>({});
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const customAgents = specialists.filter((s) => !s.builtin);
  const builtinAgents = specialists.filter((s) => s.builtin);
  const outdatedCount = customAgents.filter((s) => s.isOutdated).length;
  const runningJobsCount = teamJobs.filter((j) => j.status === "running").length;

  const copyContent = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(stripEmojis(text));
      setCopiedKey(key);
      onToast("Conteúdo copiado para a área de transferência.");
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onToast("Não foi possível copiar automaticamente.");
    }
  };

  const toggleStepExpand = (key: string) => {
    setExpandedSteps((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmitNewAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim() || !agentRole.trim() || !agentInstructions.trim()) {
      onToast("Preencha nome, papel e instruções do subagente.");
      return;
    }
    setBusy(true);
    try {
      await onCreateSpecialist({
        name: agentName.trim(),
        role: agentRole.trim(),
        domain: agentDomain.trim() || "custom",
        compartmentScope: agentScope,
        instructions: agentInstructions.trim(),
        qualityRules: agentRules
          .split(";")
          .map((r) => r.trim())
          .filter(Boolean),
        staleAfterDays: Math.max(1, Number.parseInt(agentStaleDays, 10) || 30),
      });
      setAgentName("");
      setAgentRole("");
      setAgentInstructions("");
      setShowNewAgent(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLaunchTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamProjectName.trim() || !teamObjective.trim()) {
      onToast("Informe o nome do projeto/campanha e o objetivo.");
      return;
    }
    const steps =
      teamPreset === "custom_single"
        ? [
            {
              specialistName: customAgentName.trim() || "Especialista Sob Demanda",
              role: `Especialista em ${customDomain.trim() || "custom"}`,
              domain: customDomain.trim() || "custom",
              staleAfterDays: 30,
              taskPrompt: teamObjective.trim(),
            },
          ]
        : buildPresetSteps(teamPreset, teamObjective.trim());

    setBusy(true);
    try {
      await onLaunchTeam({
        projectName: teamProjectName.trim(),
        objective: teamObjective.trim(),
        compartment: teamCompartment,
        steps,
      });
      setTeamProjectName("");
      setTeamObjective("");
      setShowNewTeam(false);
    } finally {
      setBusy(false);
    }
  };

  const startEditAgent = (agent: SpecialistAgentData) => {
    setEditingId(agent.id);
    setEditInstructions(agent.instructions);
    setEditRules(agent.qualityRules.join("; "));
    setEditStaleDays(String(agent.staleAfterDays));
    setEditNotes("");
    setTestingId(null);
  };

  const saveEditAgent = async (agent: SpecialistAgentData) => {
    setBusy(true);
    try {
      await onUpdateSpecialist(agent.id, {
        instructions: editInstructions.trim() || agent.instructions,
        qualityRules: editRules
          .split(";")
          .map((r) => r.trim())
          .filter(Boolean),
        staleAfterDays: Math.max(1, Number.parseInt(editStaleDays, 10) || 30),
        revisionNotes:
          editNotes.trim() || `Atualização manual para v${agent.version + 1}`,
      });
      setEditingId(null);
    } finally {
      setBusy(false);
    }
  };

  const quickRegenerate = async (agent: SpecialistAgentData) => {
    setBusy(true);
    try {
      await onUpdateSpecialist(agent.id, {
        revisionNotes: `Regenerado em ${new Date().toLocaleDateString("pt-BR")}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const executeSingleTest = async (agent: SpecialistAgentData) => {
    if (!testPrompt.trim()) return;
    setBusy(true);
    try {
      const output = await onRunSpecialist(agent.id, testPrompt.trim());
      if (output) {
        setTestOutputs((prev) => ({ ...prev, [agent.id]: output }));
      }
      setTestPrompt("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="agents-layout artificer-agents-layout">
      <ArtificerFrame className="artificer-banner-panel agents-top-panel">
        <div className="agents-top-head">
          <div className="proj-head-text">
            <span className="artificer-eyebrow-tag">
              <Bot size={11} /> FORJA DE ESPECIALISTAS &amp; EQUIPES
            </span>
            <h1 className="proj-title">Fábrica de Subagentes e Equipes</h1>
            <p className="muted-caption agents-subtitle">
              A J.E.N. cria e atualiza especialistas sob demanda para qualquer área.
              Campanhas e projetos rodam em segundo plano e salvam o pacote pronto para{" "}
              <strong>publicação 100% manual</strong>.
            </p>
          </div>

          <div className="agents-top-actions">
            <div className="agents-status-pills">
              <span className="agents-pill cyan">
                <Bot size={13} />
                {specialists.length} subagente(s)
              </span>
              {runningJobsCount > 0 && (
                <span className="agents-pill running">
                  <Sparkles size={13} />
                  {runningJobsCount} equipe(s) rodando
                </span>
              )}
              {outdatedCount > 0 && (
                <span className="agents-pill amber">
                  <AlertTriangle size={13} />
                  {outdatedCount} para revisar
                </span>
              )}
              {airGap && (
                <span className="agents-pill emerald">
                  <Lock size={13} />
                  100% Offline
                </span>
              )}
            </div>

            <div className="agents-btn-row">
              <button
                type="button"
                className="agents-action-btn primary"
                onClick={() => {
                  setShowNewTeam((v) => !v);
                  setShowNewAgent(false);
                }}
              >
                <Users size={14} />
                <span>Nova Equipe</span>
              </button>
              <button
                type="button"
                className="agents-action-btn"
                onClick={() => {
                  setShowNewAgent((v) => !v);
                  setShowNewTeam(false);
                }}
              >
                <Plus size={14} />
                <span>Novo Subagente</span>
              </button>
            </div>
          </div>
        </div>

        {showNewTeam && (
          <form className="agents-collapsible-form" onSubmit={(e) => void handleSubmitLaunchTeam(e)}>
            <div className="agents-form-head">
              <h3>Lançar Equipe de Subagentes em Segundo Plano</h3>
              <button
                type="button"
                className="quiet-icon-btn"
                onClick={() => setShowNewTeam(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="agents-form-grid">
              <input
                className="line-input"
                placeholder="Nome da campanha ou projeto"
                value={teamProjectName}
                onChange={(e) => setTeamProjectName(e.target.value)}
                required
              />
              <select
                className="line-input"
                value={teamPreset}
                onChange={(e) => setTeamPreset(e.target.value as TeamPresetId)}
              >
                <option value="instagram_campaign">
                  Campanha Instagram (Estrategista → Copy → Reels)
                </option>
                <option value="design_launch">
                  Lançamento Design (Diretor Criativo → Copy)
                </option>
                <option value="custom_single">
                  Domínio Livre (1 Subagente Sob Demanda)
                </option>
              </select>
              <select
                className="line-input"
                value={teamCompartment}
                onChange={(e) => setTeamCompartment(e.target.value as Compartment)}
              >
                <option value="presenca_digital">Gaveta: Presença Digital</option>
                <option value="design">Gaveta: Design</option>
                <option value="secretaria">Gaveta: Secretária</option>
                <option value="veterinaria">Gaveta: Veterinária (100% Offline)</option>
              </select>
            </div>

            {teamPreset === "custom_single" && (
              <div className="agents-form-grid two">
                <input
                  className="line-input"
                  placeholder="Nome do subagente (ex: Consultor de Arquitetura)"
                  value={customAgentName}
                  onChange={(e) => setCustomAgentName(e.target.value)}
                />
                <input
                  className="line-input"
                  placeholder="Domínio aberto (ex: arquitetura, juridico, vendas)"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                />
              </div>
            )}

            <textarea
              className="agents-textarea"
              rows={2}
              placeholder="Objetivo e briefing rápido (ex: 3 posts de autoridade sobre identidade visual para clínicas, tom direto e humano)..."
              value={teamObjective}
              onChange={(e) => setTeamObjective(e.target.value)}
              required
            />

            <div className="agents-form-footer">
              <span className="muted-caption">
                Publicação 100% manual — salva em <code>projetos/{teamCompartment}/</code> + Gavetas.
              </span>
              <button
                type="submit"
                className="agents-action-btn primary"
                disabled={busy}
              >
                <Play size={13} />
                <span>{busy ? "Iniciando..." : "Iniciar Equipe Agora"}</span>
              </button>
            </div>
          </form>
        )}

        {showNewAgent && (
          <form className="agents-collapsible-form" onSubmit={(e) => void handleSubmitNewAgent(e)}>
            <div className="agents-form-head">
              <h3>Criar Novo Subagente Especialista (Domínio Aberto)</h3>
              <button
                type="button"
                className="quiet-icon-btn"
                onClick={() => setShowNewAgent(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="agents-form-grid">
              <input
                className="line-input"
                placeholder="Nome (ex: Copywriter de Carrossel)"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                required
              />
              <input
                className="line-input"
                placeholder="Domínio livre (ex: copy, instagram, arquitetura)"
                value={agentDomain}
                onChange={(e) => setAgentDomain(e.target.value)}
              />
              <select
                className="line-input"
                value={agentScope}
                onChange={(e) => setAgentScope(e.target.value as Compartment | "multi")}
              >
                <option value="presenca_digital">Gaveta: Presença Digital</option>
                <option value="design">Gaveta: Design</option>
                <option value="secretaria">Gaveta: Secretária</option>
                <option value="veterinaria">Gaveta: Veterinária (100% Offline)</option>
                <option value="multi">Escopo: Multi-gavetas</option>
              </select>
            </div>

            <div className="agents-form-grid two">
              <input
                className="line-input"
                placeholder="Papel principal do subagente"
                value={agentRole}
                onChange={(e) => setAgentRole(e.target.value)}
                required
              />
              <input
                className="line-input"
                type="number"
                min={1}
                max={365}
                placeholder="Prazo de revisão em dias (ex: 14)"
                value={agentStaleDays}
                onChange={(e) => setAgentStaleDays(e.target.value)}
              />
            </div>

            <textarea
              className="agents-textarea"
              rows={2}
              placeholder="Instruções de atuação deste subagente..."
              value={agentInstructions}
              onChange={(e) => setAgentInstructions(e.target.value)}
              required
            />

            <input
              className="line-input"
              placeholder="Regras de qualidade separadas por ponto e vírgula (;)"
              value={agentRules}
              onChange={(e) => setAgentRules(e.target.value)}
            />

            <div className="agents-form-footer">
              <span className="muted-caption">
                Revisão programada a cada {agentStaleDays || "30"} dia(s) para evitar obsolescência.
              </span>
              <button
                type="submit"
                className="agents-action-btn primary"
                disabled={busy}
              >
                <Plus size={13} />
                <span>{busy ? "Salvando..." : "Criar Subagente"}</span>
              </button>
            </div>
          </form>
        )}
      </ArtificerFrame>

      <div className="agents-columns">
        {/* LEFT COLUMN: LIVE TEAM PIPELINES */}
        <ArtificerFrame className="agents-col artificer-agents-col">
          <div className="artificer-head">
            <h2>EXECUÇÕES &amp; ENTREGAS DA EQUIPE</h2>
            <span className="artificer-head-count">{teamJobs.length}</span>
          </div>

          {teamJobs.length === 0 ? (
            <div className="agents-empty-card">
              <Users size={22} className="agents-empty-icon" />
              <p>Nenhuma equipe rodada nesta sessão ainda.</p>
              <span className="muted-caption">
                Peça por voz no Núcleo — ex.: &ldquo;Jen, monta uma equipe para criar uma
                campanha no Instagram&rdquo; — ou clique em <strong>Nova Equipe</strong> acima.
              </span>
            </div>
          ) : (
            <div className="agents-scroll-list">
              {teamJobs.map((job) => {
                const doneCount = job.steps.filter((s) => s.status === "done").length;
                const progressPct =
                  job.totalSteps > 0
                    ? Math.round((doneCount / job.totalSteps) * 100)
                    : 0;

                return (
                  <article
                    key={job.id}
                    className={`agents-job-card status-${job.status}`}
                  >
                    <div className="agents-job-head">
                      <div>
                        <h3 className="agents-job-title">{job.projectName}</h3>
                        <p className="agents-job-obj">{job.objective}</p>
                      </div>
                      <span className={`agents-status-badge ${job.status}`}>
                        {job.status === "running"
                          ? `Rodando ${Math.min(doneCount + 1, job.totalSteps)}/${job.totalSteps}`
                          : job.status === "completed"
                            ? "Concluído"
                            : "Falhou"}
                      </span>
                    </div>

                    <div className="agents-job-meta">
                      <span className="agents-tag">
                        {COMPARTMENT_META[job.compartment]?.label ?? job.compartment}
                      </span>
                      <span className="agents-tag manual">Publicação Manual</span>
                      <span className="agents-time">
                        {formatFriendlyDate(job.startedAt)}
                      </span>
                    </div>

                    <div className="agents-progress-track">
                      <div
                        className={`agents-progress-fill ${job.status}`}
                        style={{ width: `${Math.max(progressPct, job.status === "running" ? 12 : 0)}%` }}
                      />
                    </div>

                    <ol className="agents-steps-list">
                      {job.steps.map((step) => {
                        const expandKey = `${job.id}-${step.stepNumber}`;
                        const isOpen = Boolean(expandedSteps[expandKey]);
                        return (
                          <li
                            key={expandKey}
                            className={`agents-step-row state-${step.status}`}
                          >
                            <div className="agents-step-main">
                              <span className={`agents-step-dot ${step.status}`} />
                              <div className="agents-step-info">
                                <span className="agents-step-name">
                                  {step.stepNumber}. {step.specialistName}
                                </span>
                                <span className="agents-step-meta">
                                  {step.domain}
                                  {step.version ? ` · v${step.version}` : ""}
                                  {step.lifecycle
                                    ? ` · ${LIFECYCLE_LABELS[step.lifecycle] ?? step.lifecycle}`
                                    : ""}
                                </span>
                              </div>
                              {step.outputPreview && (
                                <button
                                  type="button"
                                  className="quiet-icon-btn"
                                  onClick={() => toggleStepExpand(expandKey)}
                                  title="Ver prévia da entrega"
                                >
                                  {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                </button>
                              )}
                            </div>

                            {isOpen && step.outputPreview && (
                              <div className="agents-step-preview">
                                <RichText text={step.outputPreview} />
                                <div className="agents-step-preview-actions">
                                  {onOpenDeliverable && (
                                    <button
                                      type="button"
                                      className="agents-mini-btn cyan"
                                      onClick={() =>
                                        onOpenDeliverable({
                                          title: `${job.projectName} · ${step.specialistName}`,
                                          body: step.outputPreview!,
                                          compartment: job.compartment,
                                          sourceLabel: step.specialistName,
                                        })
                                      }
                                    >
                                      <ExternalLink size={12} />
                                      <span>Abrir no Palco</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="agents-mini-btn"
                                    onClick={() =>
                                      void copyContent(expandKey, step.outputPreview!)
                                    }
                                  >
                                    {copiedKey === expandKey ? (
                                      <Check size={12} />
                                    ) : (
                                      <Copy size={12} />
                                    )}
                                    <span>Copiar entrega</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>

                    {job.error && (
                      <p className="agents-error-note">{job.error}</p>
                    )}

                    {job.status === "completed" && (
                      <div className="agents-job-footer">
                        {job.projectFolderPath && (
                          <button
                            type="button"
                            className="agents-mini-btn cyan"
                            onClick={() => void onOpenFolder(job.projectFolderPath)}
                          >
                            <FolderOpen size={13} />
                            <span>Abrir Pasta no PC</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="agents-mini-btn"
                          onClick={() => onOpenDrawer(job.compartment)}
                        >
                          <CheckCircle2 size={13} />
                          <span>Ver na Gaveta</span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </ArtificerFrame>

        {/* RIGHT COLUMN: SPECIALIST ROSTER & VERSIONING */}
        <ArtificerFrame className="agents-col artificer-agents-col">
          <div className="artificer-head">
            <h2>SUBAGENTES REGISTRADOS</h2>
            <span className="artificer-head-count">
              {customAgents.length} + {builtinAgents.length}
            </span>
          </div>

          <div className="agents-scroll-list">
            {[...customAgents, ...builtinAgents].map((agent) => {
              const isEditing = editingId === agent.id;
              const isTesting = testingId === agent.id;
              const lastOutput = testOutputs[agent.id];

              return (
                <article
                  key={agent.id}
                  className={`agents-card ${agent.isOutdated ? "is-outdated" : ""} ${
                    agent.builtin ? "is-builtin" : ""
                  }`}
                >
                  <div className="agents-card-head">
                    <div>
                      <div className="agents-card-title-row">
                        <h3 className="agents-card-name">{agent.name}</h3>
                        <span className="agents-ver-badge">v{agent.version}</span>
                        {agent.builtin && (
                          <span className="agents-tag subtle">Base</span>
                        )}
                      </div>
                      <p className="agents-card-role">{agent.role}</p>
                    </div>

                    <div className="agents-card-badges">
                      <span className="agents-tag domain">{agent.domain}</span>
                      {agent.privacyMode === "offline_only" && (
                        <span className="agents-tag offline">
                          <Lock size={10} />
                          Offline
                        </span>
                      )}
                      {!agent.builtin && (
                        <span
                          className={`agents-tag ${
                            agent.isOutdated ? "outdated" : "fresh"
                          }`}
                          title={`Revisão a cada ${agent.staleAfterDays} dia(s)`}
                        >
                          {agent.isOutdated
                            ? "Revisar"
                            : `Atual · ${agent.staleAfterDays}d`}
                        </span>
                      )}
                    </div>
                  </div>

                  {agent.revisionNotes && (
                    <p className="agents-revision-note">
                      Última revisão: {agent.revisionNotes}
                    </p>
                  )}

                  <div className="agents-card-actions">
                    <button
                      type="button"
                      className="agents-mini-btn cyan"
                      onClick={() => {
                        setTestingId(isTesting ? null : agent.id);
                        setEditingId(null);
                      }}
                    >
                      <Play size={12} />
                      <span>Testar</span>
                    </button>

                    {!agent.builtin && (
                      <>
                        <button
                          type="button"
                          className="agents-mini-btn"
                          onClick={() =>
                            isEditing ? setEditingId(null) : startEditAgent(agent)
                          }
                        >
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          className="agents-mini-btn"
                          disabled={busy}
                          onClick={() => void quickRegenerate(agent)}
                          title="Atualiza data de validade e incrementa versão"
                        >
                          <RefreshCw size={12} />
                          <span>Regenerar</span>
                        </button>
                        <button
                          type="button"
                          className="agents-mini-btn danger"
                          disabled={busy}
                          onClick={() => void onDeleteSpecialist(agent.id)}
                          title="Remover subagente"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}
                  </div>

                  {isEditing && (
                    <div className="agents-inline-drawer">
                      <textarea
                        className="agents-textarea"
                        rows={2}
                        value={editInstructions}
                        onChange={(e) => setEditInstructions(e.target.value)}
                        placeholder="Instruções atualizadas..."
                      />
                      <input
                        className="line-input"
                        value={editRules}
                        onChange={(e) => setEditRules(e.target.value)}
                        placeholder="Regras de qualidade (separadas por ;)"
                      />
                      <div className="agents-form-grid two">
                        <input
                          className="line-input"
                          type="number"
                          min={1}
                          max={365}
                          value={editStaleDays}
                          onChange={(e) => setEditStaleDays(e.target.value)}
                          placeholder="Validade (dias)"
                        />
                        <input
                          className="line-input"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Nota da atualização (opcional)"
                        />
                      </div>
                      <div className="agents-form-footer">
                        <button
                          type="button"
                          className="agents-mini-btn"
                          onClick={() => setEditingId(null)}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="agents-action-btn primary"
                          disabled={busy}
                          onClick={() => void saveEditAgent(agent)}
                        >
                          Salvar v{agent.version + 1}
                        </button>
                      </div>
                    </div>
                  )}

                  {isTesting && (
                    <div className="agents-inline-drawer">
                      <div className="agents-test-row">
                        <input
                          className="line-input"
                          placeholder={`Peça uma tarefa rápida para ${agent.name}...`}
                          value={testPrompt}
                          onChange={(e) => setTestPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void executeSingleTest(agent);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="agents-action-btn primary"
                          disabled={busy || !testPrompt.trim()}
                          onClick={() => void executeSingleTest(agent)}
                        >
                          {busy ? "..." : "Rodar"}
                        </button>
                      </div>
                    </div>
                  )}

                  {lastOutput && (
                    <div className="agents-step-preview">
                      <RichText text={lastOutput} />
                      <div className="agents-step-preview-actions">
                        {onOpenDeliverable && (
                          <button
                            type="button"
                            className="agents-mini-btn cyan"
                            onClick={() =>
                              onOpenDeliverable({
                                title: `Entrega · ${agent.name}`,
                                body: lastOutput,
                                compartment:
                                  agent.compartmentScope === "multi"
                                    ? "secretaria"
                                    : agent.compartmentScope,
                                sourceLabel: agent.name,
                              })
                            }
                          >
                            <ExternalLink size={12} />
                            <span>Abrir no Palco</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="agents-mini-btn"
                          onClick={() => void copyContent(`test-${agent.id}`, lastOutput)}
                        >
                          {copiedKey === `test-${agent.id}` ? (
                            <Check size={12} />
                          ) : (
                            <Copy size={12} />
                          )}
                          <span>Copiar</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </ArtificerFrame>
      </div>
    </div>
  );
}
