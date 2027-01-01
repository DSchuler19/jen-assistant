import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type { Compartment, EgressChannel, GatewayResult } from "../types.js";

export type ToolRiskLevel = "read" | "write" | "sensitive";

export type SpecialistPrivacyMode = "offline_only" | "hybrid_safe";

export type BuiltinSpecialistDomain =
  | "rotina"
  | "conteudo"
  | "copy"
  | "video"
  | "pc"
  | "financeiro"
  | "foco"
  | "custom";

/** Open domain string so Jen can spawn specialists for any area (e.g. copy, instagram, arquitetura). */
export type SpecialistDomain = BuiltinSpecialistDomain | (string & {});

export interface SpecialistToolDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly risk: ToolRiskLevel;
  readonly requiresConfirmation: boolean;
}

export interface SpecialistAgent {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly role: string;
  readonly domain: SpecialistDomain;
  readonly compartmentScope: Compartment | "multi";
  readonly privacyMode: SpecialistPrivacyMode;
  readonly instructions: string;
  readonly qualityRules: readonly string[];
  readonly allowedTools: readonly string[];
  readonly triggers: readonly string[];
  readonly builtin: boolean;
  readonly active: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  readonly staleAfterDays: number;
  readonly isOutdated: boolean;
  readonly revisionNotes?: string | undefined;
}

export interface CreateSpecialistInput {
  readonly name: string;
  readonly role: string;
  readonly domain?: SpecialistDomain | undefined;
  readonly compartmentScope: Compartment | "multi";
  readonly privacyMode?: SpecialistPrivacyMode | undefined;
  readonly instructions: string;
  readonly qualityRules?: readonly string[] | undefined;
  readonly allowedTools?: readonly string[] | undefined;
  readonly triggers?: readonly string[] | undefined;
  readonly staleAfterDays?: number | undefined;
  readonly revisionNotes?: string | undefined;
}

export interface UpdateSpecialistInput {
  readonly role?: string | undefined;
  readonly domain?: SpecialistDomain | undefined;
  readonly instructions?: string | undefined;
  readonly qualityRules?: readonly string[] | undefined;
  readonly allowedTools?: readonly string[] | undefined;
  readonly triggers?: readonly string[] | undefined;
  readonly staleAfterDays?: number | undefined;
  readonly active?: boolean | undefined;
  readonly revisionNotes?: string | undefined;
}

export interface EnsureSpecialistInput extends CreateSpecialistInput {
  readonly forceRefresh?: boolean | undefined;
  readonly autoRefreshOutdated?: boolean | undefined;
}

export interface EnsureSpecialistResult {
  readonly specialist: SpecialistAgent;
  readonly lifecycle: "created" | "reused" | "refreshed";
}

export interface SpecialistRouteMatch {
  readonly specialist: SpecialistAgent;
  readonly confidence: number;
  readonly matchedBy: "mention" | "trigger" | "domain";
  readonly matchedTerm: string;
}

export interface SpecialistRunRequest {
  readonly prompt: string;
  readonly contextBrief?: string | undefined;
  readonly channel?: EgressChannel | undefined;
  readonly confirmedTools?: readonly string[] | undefined;
  readonly requestedTool?: string | undefined;
  readonly toolArgs?: Record<string, unknown> | undefined;
  readonly useLlm?: boolean | undefined;
}

export interface SpecialistRunResult {
  readonly specialistId: string;
  readonly specialistName: string;
  readonly specialistVersion: number;
  readonly privacyMode: SpecialistPrivacyMode;
  readonly output: string;
  readonly usedTools: readonly string[];
  readonly modelUsed?: string | undefined;
  readonly engineUsed?: "gemini_hybrid" | "ollama_offline" | "deterministic" | undefined;
  readonly pendingConfirmation?: {
    readonly toolId: string;
    readonly toolName: string;
    readonly reason: string;
  } | undefined;
}

export type SpecialistLlmRunner = (input: {
  readonly specialist: SpecialistAgent;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly channel: EgressChannel;
  readonly forceOffline: boolean;
}) => Promise<{
  readonly text: string;
  readonly modelName: string;
  readonly engineUsed: "gemini_hybrid" | "ollama_offline";
} | null>;

export type ToolExecutor = (
  args: Record<string, unknown>,
  context: {
    readonly specialist: SpecialistAgent;
    readonly channel: EgressChannel;
  }
) => Promise<{ readonly ok: boolean; readonly summary: string; readonly data?: unknown }>
  | { readonly ok: boolean; readonly summary: string; readonly data?: unknown };

export const MAX_TOOLS_PER_SPECIALIST = 8;
export const DEFAULT_STALE_AFTER_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const STORAGE_PREFIX = "[ESPECIALISTA_V2]";

const BUILTIN_TOOLS: readonly SpecialistToolDefinition[] = [
  {
    id: "vault_list_items",
    name: "Consultar Cofre",
    description: "Lê itens salvos nas gavetas autorizadas sem alterar nada.",
    risk: "read",
    requiresConfirmation: false,
  },
  {
    id: "vault_capture_item",
    name: "Salvar no Cofre",
    description: "Registra entregas, notas ou tarefas na gaveta correspondente.",
    risk: "write",
    requiresConfirmation: false,
  },
  {
    id: "producer_spark_angles",
    name: "Gerar Pautas e Ângulos",
    description: "Transforma uma ideia em ângulos de conteúdo estruturados.",
    risk: "write",
    requiresConfirmation: false,
  },
  {
    id: "focus_start_sprint",
    name: "Iniciar Bloco de Foco",
    description: "Abre um bloco cronometrado de foco para uma missão.",
    risk: "write",
    requiresConfirmation: false,
  },
  {
    id: "revenue_track_opportunity",
    name: "Registrar Oportunidade",
    description: "Adiciona proposta ou oportunidade no controle financeiro.",
    risk: "write",
    requiresConfirmation: false,
  },
  {
    id: "pc_list_projects",
    name: "Listar Pastas de Projetos",
    description: "Consulta pastas de trabalho locais permitidas no computador.",
    risk: "read",
    requiresConfirmation: false,
  },
  {
    id: "pc_open_path",
    name: "Abrir Pasta ou Programa",
    description: "Abre uma pasta ou programa autorizado no Windows.",
    risk: "sensitive",
    requiresConfirmation: true,
  },
];

const BUILTIN_SPECIALISTS: readonly SpecialistAgent[] = [
  {
    id: "spec-secretaria",
    slug: "secretaria",
    name: "Secretária de Rotina",
    role: "Captura ideias soltas, organiza prioridades e monta o resumo do dia.",
    domain: "rotina",
    compartmentScope: "multi",
    privacyMode: "hybrid_safe",
    instructions:
      "Classificar entradas rapidamente, manter foco no essencial e nunca misturar a gaveta de Veterinária com nuvem.",
    qualityRules: [
      "Responder em português simples e direto.",
      "Nunca misturar itens da gaveta Veterinária com outras gavetas.",
    ],
    allowedTools: ["vault_list_items", "vault_capture_item"],
    triggers: ["resumo do dia", "organizar rotina", "capturar ideia", "secretaria"],
    builtin: true,
    active: true,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    version: 1,
    staleAfterDays: 365,
    isOutdated: false,
  },
  {
    id: "spec-produtor",
    slug: "produtor",
    name: "Produtor de Projetos e Conteúdo",
    role: "Vigia projetos parados, estrutura entregas e cria pautas de Presença Digital.",
    domain: "conteudo",
    compartmentScope: "multi",
    privacyMode: "hybrid_safe",
    instructions:
      "Detectar gargalos na esteira de produção e transformar insights em entregas prontas para publicação.",
    qualityRules: [
      "Priorizar clareza, títulos limpos e próximos passos práticos.",
    ],
    allowedTools: [
      "vault_list_items",
      "vault_capture_item",
      "producer_spark_angles",
      "pc_list_projects",
    ],
    triggers: ["pauta", "conteúdo", "conteudo", "esteira", "projeto parado"],
    builtin: true,
    active: true,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    version: 1,
    staleAfterDays: 365,
    isOutdated: false,
  },
  {
    id: "spec-foco",
    slug: "foco",
    name: "Coach Anti-Procrastinação",
    role: "Escolhe uma única missão por vez e quebra tarefas em passos de 5 minutos.",
    domain: "foco",
    compartmentScope: "multi",
    privacyMode: "hybrid_safe",
    instructions:
      "Combater perfeccionismo e paralisia propondo uma ação imediata e mensurável.",
    qualityRules: [
      "Entregar apenas 1 próximo passo concreto por vez.",
    ],
    allowedTools: ["vault_list_items", "focus_start_sprint"],
    triggers: ["travado", "procrastinando", "foco", "destravar", "5 minutos"],
    builtin: true,
    active: true,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    version: 1,
    staleAfterDays: 365,
    isOutdated: false,
  },
  {
    id: "spec-financeiro",
    slug: "financeiro",
    name: "Analista de Retorno Financeiro",
    role: "Monitora propostas abertas (dinheiro na mesa), meta mensal e valor da hora.",
    domain: "financeiro",
    compartmentScope: "multi",
    privacyMode: "hybrid_safe",
    instructions:
      "Priorizar ações que geram caixa real e proteger nomes de clientes.",
    qualityRules: [
      "Sempre destacar o valor estimado e o próximo passo de fechamento.",
    ],
    allowedTools: ["vault_list_items", "revenue_track_opportunity"],
    triggers: ["dinheiro na mesa", "proposta", "meta mensal", "caixa", "orçamento"],
    builtin: true,
    active: true,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    version: 1,
    staleAfterDays: 365,
    isOutdated: false,
  },
];

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "especialista";
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function normalizeDomain(value: string | undefined): SpecialistDomain {
  const clean = (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return clean || "custom";
}

function clampStaleDays(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_STALE_AFTER_DAYS;
  }
  return Math.max(1, Math.min(365, Math.round(value)));
}

function computeIsOutdated(
  updatedAt: string,
  staleAfterDays: number,
  now: Date = new Date()
): boolean {
  const updatedMs = Date.parse(updatedAt);
  if (Number.isNaN(updatedMs)) return false;
  const ageDays = (now.getTime() - updatedMs) / MS_PER_DAY;
  return ageDays >= staleAfterDays;
}

export function buildSpecialistSystemPrompt(specialist: SpecialistAgent): string {
  const rules =
    specialist.qualityRules.length > 0
      ? specialist.qualityRules.map((r) => `- ${r}`).join("\n")
      : "- Entregar trabalho claro, estruturado, prático e sem clichês genéricos de IA.";

  return [
    `Você é "${specialist.name}", um subagente especialista da equipe da J.E.N. (domínio: ${specialist.domain}, versão v${specialist.version}).`,
    `Papel principal: ${specialist.role}`,
    `Instruções específicas: ${specialist.instructions}`,
    `Regras de qualidade obrigatórias:\n${rules}`,
    "Diretrizes operacionais:",
    "- Responda em português brasileiro claro, profissional e pronto para uso imediato.",
    "- NUNCA tente publicar automaticamente em redes sociais (Instagram ou outras). Entregue todo o conteúdo estruturado e revisado para que o usuário publique manualmente.",
    "- Mantenha sigilo total: nunca exponha dados reais de pacientes/tutores da área Veterinária fora do modo offline.",
  ].join("\n\n");
}

interface StoredSpecialistPayload {
  readonly slug: string;
  readonly role: string;
  readonly domain: SpecialistDomain;
  readonly compartmentScope: Compartment | "multi";
  readonly privacyMode: SpecialistPrivacyMode;
  readonly instructions: string;
  readonly qualityRules: readonly string[];
  readonly allowedTools: readonly string[];
  readonly triggers: readonly string[];
  readonly active: boolean;
  readonly version?: number | undefined;
  readonly updatedAt?: string | undefined;
  readonly staleAfterDays?: number | undefined;
  readonly revisionNotes?: string | undefined;
}

export class SpecialistFactory {
  private readonly gateway: PrivacyGateway;
  private readonly toolCatalog = new Map<string, SpecialistToolDefinition>();
  private readonly toolExecutors = new Map<string, ToolExecutor>();
  private llmRunner: SpecialistLlmRunner | null = null;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
    for (const tool of BUILTIN_TOOLS) {
      this.toolCatalog.set(tool.id, tool);
    }
    this.registerDefaultExecutors();
  }

  public setLlmRunner(runner: SpecialistLlmRunner | null): void {
    this.llmRunner = runner;
  }

  private registerDefaultExecutors(): void {
    this.registerToolExecutor("vault_list_items", (args, ctx) => {
      const comp = (args["compartment"] as Compartment | undefined) ??
        (ctx.specialist.compartmentScope === "multi"
          ? "secretaria"
          : ctx.specialist.compartmentScope);
      const res = this.gateway.listItems(comp, ctx.channel, { limit: 20 });
      if (!res.ok) {
        return { ok: false, summary: res.message };
      }
      const count = res.data?.length ?? 0;
      return {
        ok: true,
        summary: `Consultei ${count} item(ns) na gaveta ${comp}.`,
        data: res.data,
      };
    });

    this.registerToolExecutor("vault_capture_item", (args, ctx) => {
      const title = typeof args["title"] === "string" && args["title"].trim()
        ? args["title"].trim()
        : `Entrega de ${ctx.specialist.name}`;
      const content = typeof args["content"] === "string"
        ? args["content"].trim()
        : "";
      const comp = (args["compartment"] as Compartment | undefined) ??
        (ctx.specialist.compartmentScope === "multi"
          ? "secretaria"
          : ctx.specialist.compartmentScope);
      const saved = this.gateway.captureItem(
        {
          compartment: comp,
          kind: "note",
          status: "active",
          priority: "medium",
          title,
          content,
          tags: ["especialista", ctx.specialist.slug],
        },
        ctx.channel
      );
      if (!saved.ok) {
        return { ok: false, summary: saved.message };
      }
      return {
        ok: true,
        summary: `Salvei "${title}" na gaveta ${comp}.`,
        data: saved.data,
      };
    });
  }

  public registerTool(
    definition: SpecialistToolDefinition,
    executor?: ToolExecutor
  ): void {
    this.toolCatalog.set(definition.id, definition);
    if (executor) {
      this.toolExecutors.set(definition.id, executor);
    }
  }

  public registerToolExecutor(toolId: string, executor: ToolExecutor): void {
    this.toolExecutors.set(toolId, executor);
  }

  public listTools(): readonly SpecialistToolDefinition[] {
    return Array.from(this.toolCatalog.values());
  }

  public listSpecialists(
    channel: EgressChannel,
    now: Date = new Date()
  ): GatewayResult<readonly SpecialistAgent[]> {
    const customSaved = this.gateway.listItems("secretaria", channel, {
      kind: "note",
      query: STORAGE_PREFIX,
      limit: 100,
    });

    if (!customSaved.ok) {
      if (customSaved.decision === "BLOCK_AIR_GAP") {
        return {
          ok: false,
          decision: "BLOCK_AIR_GAP",
          message: customSaved.message,
          redactionCount: 0,
        };
      }
      return {
        ok: true,
        decision:
          channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: `Fábrica ativa com ${BUILTIN_SPECIALISTS.length} especialistas base.`,
        redactionCount: 0,
        data: BUILTIN_SPECIALISTS,
      };
    }

    const customAgents: SpecialistAgent[] = [];
    for (const item of customSaved.data ?? []) {
      if (!item.title.startsWith(STORAGE_PREFIX)) {
        continue;
      }
      const parsed = this.parseStoredPayload(item.content);
      if (!parsed) {
        continue;
      }
      if (channel === "cloud_mcp" && parsed.privacyMode === "offline_only") {
        continue;
      }
      const updatedAt = parsed.updatedAt ?? item.updatedAt ?? item.createdAt;
      const staleAfterDays = clampStaleDays(parsed.staleAfterDays);
      const version =
        typeof parsed.version === "number" && parsed.version >= 1
          ? Math.round(parsed.version)
          : 1;
      customAgents.push({
        id: item.id,
        slug: parsed.slug,
        name: item.title.slice(STORAGE_PREFIX.length).trim(),
        role: parsed.role,
        domain: normalizeDomain(parsed.domain),
        compartmentScope: parsed.compartmentScope,
        privacyMode: parsed.privacyMode,
        instructions: parsed.instructions,
        qualityRules: parsed.qualityRules,
        allowedTools: parsed.allowedTools,
        triggers: parsed.triggers,
        builtin: false,
        active: parsed.active,
        createdAt: item.createdAt,
        updatedAt,
        version,
        staleAfterDays,
        isOutdated: computeIsOutdated(updatedAt, staleAfterDays, now),
        ...(parsed.revisionNotes ? { revisionNotes: parsed.revisionNotes } : {}),
      });
    }

    const all = [...BUILTIN_SPECIALISTS, ...customAgents];
    return {
      ok: true,
      decision: customSaved.decision,
      message: `Fábrica com ${BUILTIN_SPECIALISTS.length} especialistas base e ${customAgents.length} criado(s) por você.`,
      redactionCount: customSaved.redactionCount,
      data: all,
    };
  }

  public getSpecialist(
    idOrSlug: string,
    channel: EgressChannel
  ): GatewayResult<SpecialistAgent> {
    const listed = this.listSpecialists(channel);
    if (!listed.ok || !listed.data) {
      return {
        ok: false,
        decision: listed.decision,
        message: listed.message,
        redactionCount: listed.redactionCount,
      };
    }
    const target = normalizeText(idOrSlug);
    const found = listed.data.find(
      (agent) =>
        agent.id === idOrSlug ||
        normalizeText(agent.slug) === target ||
        normalizeText(agent.name) === target
    );
    if (!found) {
      return {
        ok: false,
        decision: listed.decision,
        message: `Especialista "${idOrSlug}" não encontrado.`,
        redactionCount: 0,
      };
    }
    return {
      ok: true,
      decision: listed.decision,
      message: `Especialista "${found.name}" carregado.`,
      redactionCount: 0,
      data: found,
    };
  }

  public createSpecialist(
    input: CreateSpecialistInput,
    channel: EgressChannel
  ): GatewayResult<SpecialistAgent> {
    const name = input.name.trim();
    const role = input.role.trim();
    const instructions = input.instructions.trim();

    if (!name || !role || !instructions) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: "Informe nome, papel e instruções para criar o especialista.",
        redactionCount: 0,
      };
    }

    const isVet = input.compartmentScope === "veterinaria";
    const privacyMode: SpecialistPrivacyMode = isVet
      ? "offline_only"
      : input.privacyMode ?? "hybrid_safe";

    if ((isVet || privacyMode === "offline_only") && channel === "cloud_mcp") {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message:
          "Especialistas ligados à gaveta Veterinária ou marcados como offline só podem ser criados e usados no modo 100% offline.",
        redactionCount: 0,
      };
    }

    const rawTools = input.allowedTools ?? ["vault_list_items", "vault_capture_item"];
    const uniqueTools = Array.from(new Set(rawTools.map((t) => t.trim()).filter(Boolean)));
    if (uniqueTools.length > MAX_TOOLS_PER_SPECIALIST) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: `Cada especialista pode ter no máximo ${MAX_TOOLS_PER_SPECIALIST} ferramentas focadas para evitar erros.`,
        redactionCount: 0,
      };
    }

    const unknownTool = uniqueTools.find((toolId) => !this.toolCatalog.has(toolId));
    if (unknownTool) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: `Ferramenta desconhecida: "${unknownTool}".`,
        redactionCount: 0,
      };
    }

    const slug = slugify(name);
    const domain = normalizeDomain(input.domain);
    const staleAfterDays = clampStaleDays(input.staleAfterDays);
    const nowIso = new Date().toISOString();
    const qualityRules = (input.qualityRules ?? [])
      .map((r) => r.trim())
      .filter(Boolean);
    const triggers = (input.triggers ?? [name, slug, domain])
      .map((t) => t.trim())
      .filter(Boolean);
    const revisionNotes = input.revisionNotes?.trim() || undefined;

    const payload: StoredSpecialistPayload = {
      slug,
      role,
      domain,
      compartmentScope: input.compartmentScope,
      privacyMode,
      instructions,
      qualityRules,
      allowedTools: uniqueTools,
      triggers,
      active: true,
      version: 1,
      updatedAt: nowIso,
      staleAfterDays,
      ...(revisionNotes ? { revisionNotes } : {}),
    };

    const saved = this.gateway.captureItem(
      {
        compartment: "secretaria",
        kind: "note",
        status: "active",
        priority: "medium",
        title: `${STORAGE_PREFIX} ${name}`,
        content: JSON.stringify(payload),
        tags: [
          "especialista-v2",
          payload.domain,
          isVet ? "veterinaria-offline" : String(input.compartmentScope),
        ],
      },
      channel
    );

    if (!saved.ok || !saved.data) {
      return {
        ok: false,
        decision: saved.decision,
        message: saved.message,
        redactionCount: saved.redactionCount,
      };
    }

    const created: SpecialistAgent = {
      id: saved.data.id,
      slug,
      name,
      role,
      domain: payload.domain,
      compartmentScope: payload.compartmentScope,
      privacyMode,
      instructions,
      qualityRules,
      allowedTools: uniqueTools,
      triggers,
      builtin: false,
      active: true,
      createdAt: saved.data.createdAt,
      updatedAt: nowIso,
      version: 1,
      staleAfterDays,
      isOutdated: false,
      ...(revisionNotes ? { revisionNotes } : {}),
    };

    return {
      ok: true,
      decision: saved.decision,
      message: `Especialista "${name}" (v1 · domínio ${domain}) criado e pronto para uso.`,
      redactionCount: saved.redactionCount,
      data: created,
    };
  }

  public updateSpecialist(
    idOrSlug: string,
    updates: UpdateSpecialistInput,
    channel: EgressChannel
  ): GatewayResult<SpecialistAgent> {
    const found = this.getSpecialist(idOrSlug, channel);
    if (!found.ok || !found.data) {
      return found;
    }

    const existing = found.data;
    if (existing.builtin) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: "Especialistas base da J.E.N. não podem ser sobrescritos; crie um novo especialista personalizado.",
        redactionCount: 0,
      };
    }

    if (
      (existing.compartmentScope === "veterinaria" || existing.privacyMode === "offline_only") &&
      channel === "cloud_mcp"
    ) {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message:
          "Especialistas ligados à gaveta Veterinária ou marcados como offline só podem ser atualizados no modo 100% offline.",
        redactionCount: 0,
      };
    }

    let nextTools = [...existing.allowedTools];
    if (updates.allowedTools !== undefined) {
      nextTools = Array.from(new Set(updates.allowedTools.map((t) => t.trim()).filter(Boolean)));
      if (nextTools.length > MAX_TOOLS_PER_SPECIALIST) {
        return {
          ok: false,
          decision: "ALLOW_LOCAL",
          message: `Cada especialista pode ter no máximo ${MAX_TOOLS_PER_SPECIALIST} ferramentas focadas para evitar erros.`,
          redactionCount: 0,
        };
      }
      const unknownTool = nextTools.find((toolId) => !this.toolCatalog.has(toolId));
      if (unknownTool) {
        return {
          ok: false,
          decision: "ALLOW_LOCAL",
          message: `Ferramenta desconhecida: "${unknownTool}".`,
          redactionCount: 0,
        };
      }
    }

    const nextRole = updates.role?.trim() || existing.role;
    const nextDomain =
      updates.domain !== undefined ? normalizeDomain(updates.domain) : existing.domain;
    const nextInstructions = updates.instructions?.trim() || existing.instructions;
    const nextQualityRules =
      updates.qualityRules !== undefined
        ? updates.qualityRules.map((r) => r.trim()).filter(Boolean)
        : existing.qualityRules;
    const nextTriggers =
      updates.triggers !== undefined
        ? updates.triggers.map((t) => t.trim()).filter(Boolean)
        : existing.triggers;
    const nextStaleAfterDays =
      updates.staleAfterDays !== undefined
        ? clampStaleDays(updates.staleAfterDays)
        : existing.staleAfterDays;
    const nextActive = updates.active !== undefined ? updates.active : existing.active;
    const nextVersion = existing.version + 1;
    const nowIso = new Date().toISOString();
    const nextRevisionNotes =
      updates.revisionNotes?.trim() ||
      existing.revisionNotes ||
      `Atualizado para v${nextVersion}`;

    const payload: StoredSpecialistPayload = {
      slug: existing.slug,
      role: nextRole,
      domain: nextDomain,
      compartmentScope: existing.compartmentScope,
      privacyMode: existing.privacyMode,
      instructions: nextInstructions,
      qualityRules: nextQualityRules,
      allowedTools: nextTools,
      triggers: nextTriggers,
      active: nextActive,
      version: nextVersion,
      updatedAt: nowIso,
      staleAfterDays: nextStaleAfterDays,
      revisionNotes: nextRevisionNotes,
    };

    const updated = this.gateway.updateItem(
      {
        id: existing.id,
        content: JSON.stringify(payload),
      },
      channel
    );
    if (!updated.ok) {
      return {
        ok: false,
        decision: updated.decision,
        message: updated.message,
        redactionCount: updated.redactionCount,
      };
    }

    const agent: SpecialistAgent = {
      ...existing,
      role: nextRole,
      domain: nextDomain,
      instructions: nextInstructions,
      qualityRules: nextQualityRules,
      allowedTools: nextTools,
      triggers: nextTriggers,
      active: nextActive,
      version: nextVersion,
      updatedAt: nowIso,
      staleAfterDays: nextStaleAfterDays,
      isOutdated: false,
      revisionNotes: nextRevisionNotes,
    };

    return {
      ok: true,
      decision: updated.decision,
      message: `Especialista "${agent.name}" atualizado para v${nextVersion}.`,
      redactionCount: updated.redactionCount,
      data: agent,
    };
  }

  public ensureSpecialist(
    input: EnsureSpecialistInput,
    channel: EgressChannel
  ): GatewayResult<EnsureSpecialistResult> {
    const existing = this.getSpecialist(input.name, channel);
    if (existing.ok && existing.data) {
      const agent = existing.data;
      if (agent.builtin) {
        return {
          ok: true,
          decision: existing.decision,
          message: `Especialista base "${agent.name}" reutilizado.`,
          redactionCount: 0,
          data: { specialist: agent, lifecycle: "reused" },
        };
      }

      const shouldRefresh =
        input.forceRefresh === true ||
        (agent.isOutdated && input.autoRefreshOutdated !== false);

      if (shouldRefresh) {
        const refreshed = this.updateSpecialist(
          agent.id,
          {
            role: input.role,
            domain: input.domain,
            instructions: input.instructions,
            qualityRules: input.qualityRules,
            allowedTools: input.allowedTools,
            triggers: input.triggers,
            staleAfterDays: input.staleAfterDays,
            revisionNotes:
              input.revisionNotes ??
              (agent.isOutdated
                ? "Regenerado automaticamente por expiração do prazo de revisão."
                : "Atualizado sob demanda pela J.E.N."),
          },
          channel
        );
        if (!refreshed.ok || !refreshed.data) {
          return {
            ok: false,
            decision: refreshed.decision,
            message: refreshed.message,
            redactionCount: refreshed.redactionCount,
          };
        }
        return {
          ok: true,
          decision: refreshed.decision,
          message: refreshed.message,
          redactionCount: refreshed.redactionCount,
          data: { specialist: refreshed.data, lifecycle: "refreshed" },
        };
      }

      return {
        ok: true,
        decision: existing.decision,
        message: `Especialista "${agent.name}" (v${agent.version}) reutilizado.`,
        redactionCount: 0,
        data: { specialist: agent, lifecycle: "reused" },
      };
    }

    const created = this.createSpecialist(input, channel);
    if (!created.ok || !created.data) {
      return {
        ok: false,
        decision: created.decision,
        message: created.message,
        redactionCount: created.redactionCount,
      };
    }

    return {
      ok: true,
      decision: created.decision,
      message: created.message,
      redactionCount: created.redactionCount,
      data: { specialist: created.data, lifecycle: "created" },
    };
  }

  public deleteSpecialist(
    id: string,
    channel: EgressChannel
  ): GatewayResult<{ readonly deletedId: string }> {
    const isBuiltin = BUILTIN_SPECIALISTS.some((agent) => agent.id === id);
    if (isBuiltin) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: "Especialistas base da J.E.N. não podem ser apagados.",
        redactionCount: 0,
      };
    }
    const deleted = this.gateway.deleteItem(id, channel);
    if (!deleted.ok) {
      return {
        ok: false,
        decision: deleted.decision,
        message: deleted.message,
        redactionCount: deleted.redactionCount,
      };
    }
    return {
      ok: true,
      decision: deleted.decision,
      message: "Especialista removido com sucesso.",
      redactionCount: deleted.redactionCount,
      data: { deletedId: id },
    };
  }

  public routeRequest(
    prompt: string,
    channel: EgressChannel
  ): GatewayResult<SpecialistRouteMatch | null> {
    const listed = this.listSpecialists(channel);
    if (!listed.ok || !listed.data) {
      return {
        ok: false,
        decision: listed.decision,
        message: listed.message,
        redactionCount: listed.redactionCount,
      };
    }

    const normalized = normalizeText(prompt);
    const activeAgents = listed.data.filter((a) => a.active);

    // Camada 1A: Menção explícita (@slug ou nome exato)
    for (const agent of activeAgents) {
      const slugNorm = normalizeText(agent.slug);
      const nameNorm = normalizeText(agent.name);
      if (
        normalized.includes(`@${slugNorm}`) ||
        normalized.includes(nameNorm)
      ) {
        return {
          ok: true,
          decision: listed.decision,
          message: `Pedido direcionado para ${agent.name}.`,
          redactionCount: 0,
          data: {
            specialist: agent,
            confidence: 0.98,
            matchedBy: "mention",
            matchedTerm: agent.name,
          },
        };
      }
    }

    // Camada 1B: Triggers configurados (priorizando especialistas criados pelo usuário)
    const prioritized = [...activeAgents].sort(
      (a, b) => Number(a.builtin) - Number(b.builtin)
    );
    for (const agent of prioritized) {
      for (const trigger of agent.triggers) {
        const triggerNorm = normalizeText(trigger);
        if (triggerNorm.length >= 3 && normalized.includes(triggerNorm)) {
          return {
            ok: true,
            decision: listed.decision,
            message: `Pedido direcionado para ${agent.name}.`,
            redactionCount: 0,
            data: {
              specialist: agent,
              confidence: 0.88,
              matchedBy: "trigger",
              matchedTerm: trigger,
            },
          };
        }
      }
    }

    return {
      ok: true,
      decision: listed.decision,
      message: "Nenhum especialista específico acionado na camada rápida.",
      redactionCount: 0,
      data: null,
    };
  }

  public async runSpecialist(
    idOrSlug: string,
    request: SpecialistRunRequest
  ): Promise<GatewayResult<SpecialistRunResult>> {
    const channel: EgressChannel = request.channel ?? "local_offline";
    const found = this.getSpecialist(idOrSlug, channel);
    if (!found.ok || !found.data) {
      return {
        ok: false,
        decision: found.decision,
        message: found.message,
        redactionCount: found.redactionCount,
      };
    }

    const specialist = found.data;
    if (specialist.privacyMode === "offline_only" && channel === "cloud_mcp") {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message: `O especialista "${specialist.name}" só pode rodar no modo 100% offline.`,
        redactionCount: 0,
      };
    }

    const usedTools: string[] = [];
    let toolSummary = "";

    if (request.requestedTool) {
      const toolId = request.requestedTool;
      if (!specialist.allowedTools.includes(toolId)) {
        return {
          ok: false,
          decision: "ALLOW_LOCAL",
          message: `O especialista "${specialist.name}" não tem permissão para usar a ferramenta "${toolId}".`,
          redactionCount: 0,
        };
      }

      const toolDef = this.toolCatalog.get(toolId);
      if (!toolDef) {
        return {
          ok: false,
          decision: "ALLOW_LOCAL",
          message: `Ferramenta "${toolId}" não está registrada na fábrica.`,
          redactionCount: 0,
        };
      }

      const confirmed = (request.confirmedTools ?? []).includes(toolId);
      if (toolDef.requiresConfirmation && !confirmed) {
        return {
          ok: true,
          decision: "ALLOW_LOCAL",
          message: `Ação sensível "${toolDef.name}" aguardando sua confirmação.`,
          redactionCount: 0,
          data: {
            specialistId: specialist.id,
            specialistName: specialist.name,
            specialistVersion: specialist.version,
            privacyMode: specialist.privacyMode,
            output: `Antes de executar "${toolDef.name}", preciso da sua confirmação de segurança.`,
            usedTools: [],
            engineUsed: "deterministic",
            pendingConfirmation: {
              toolId: toolDef.id,
              toolName: toolDef.name,
              reason: "Ferramenta classificada como sensível pela trava de segurança.",
            },
          },
        };
      }

      const executor = this.toolExecutors.get(toolId);
      if (executor) {
        const execResult = await executor(request.toolArgs ?? {}, {
          specialist,
          channel,
        });
        usedTools.push(toolId);
        toolSummary = execResult.summary;
      }
    }

    let modelUsed: string | undefined;
    let engineUsed: "gemini_hybrid" | "ollama_offline" | "deterministic" = "deterministic";
    let llmOutput: string | null = null;

    if (this.llmRunner && request.useLlm !== false) {
      const systemPrompt = buildSpecialistSystemPrompt(specialist);
      const promptParts = [
        request.contextBrief?.trim()
          ? `Contexto das etapas anteriores:\n${request.contextBrief.trim()}`
          : "",
        `Tarefa solicitada:\n${request.prompt.trim()}`,
        toolSummary ? `Resultado da ferramenta executada (${usedTools.join(", ")}):\n${toolSummary}` : "",
      ].filter(Boolean);

      try {
        const llmRes = await this.llmRunner({
          specialist,
          systemPrompt,
          userPrompt: promptParts.join("\n\n"),
          channel,
          forceOffline:
            specialist.privacyMode === "offline_only" ||
            specialist.compartmentScope === "veterinaria",
        });
        if (llmRes && llmRes.text.trim()) {
          llmOutput = llmRes.text.trim();
          modelUsed = llmRes.modelName;
          engineUsed = llmRes.engineUsed;
        }
      } catch {
        llmOutput = null;
      }
    }

    const rulesBlock =
      specialist.qualityRules.length > 0
        ? `\nRegras aplicadas: ${specialist.qualityRules.join(" | ")}`
        : "";
    const toolLine = toolSummary ? `\nAção executada: ${toolSummary}` : "";

    const output =
      llmOutput ??
      `[${specialist.name}] Pedido recebido: "${request.prompt.trim()}".${toolLine}${rulesBlock}`;

    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: `Especialista "${specialist.name}" (v${specialist.version}) concluiu o atendimento.`,
      redactionCount: 0,
      data: {
        specialistId: specialist.id,
        specialistName: specialist.name,
        specialistVersion: specialist.version,
        privacyMode: specialist.privacyMode,
        output,
        usedTools,
        ...(modelUsed ? { modelUsed } : {}),
        engineUsed,
      },
    };
  }

  private parseStoredPayload(raw: string): StoredSpecialistPayload | null {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredSpecialistPayload>;
      if (
        typeof parsed.slug !== "string" ||
        typeof parsed.role !== "string" ||
        typeof parsed.instructions !== "string"
      ) {
        return null;
      }
      return {
        slug: parsed.slug,
        role: parsed.role,
        domain: parsed.domain ?? "custom",
        compartmentScope: parsed.compartmentScope ?? "secretaria",
        privacyMode: parsed.privacyMode ?? "hybrid_safe",
        instructions: parsed.instructions,
        qualityRules: Array.isArray(parsed.qualityRules) ? parsed.qualityRules : [],
        allowedTools: Array.isArray(parsed.allowedTools) ? parsed.allowedTools : [],
        triggers: Array.isArray(parsed.triggers) ? parsed.triggers : [],
        active: parsed.active !== false,
        ...(typeof parsed.version === "number" ? { version: parsed.version } : {}),
        ...(typeof parsed.updatedAt === "string" ? { updatedAt: parsed.updatedAt } : {}),
        ...(typeof parsed.staleAfterDays === "number" ? { staleAfterDays: parsed.staleAfterDays } : {}),
        ...(typeof parsed.revisionNotes === "string" ? { revisionNotes: parsed.revisionNotes } : {}),
      };
    } catch {
      return null;
    }
  }
}
