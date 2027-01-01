import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type { Compartment, EgressChannel, GatewayResult } from "../types.js";
import type { JenOrchestrator } from "./orchestrator.js";

export const MAX_TEAM_STEPS = 6;

export interface TeamTaskStep {
  readonly specialistName: string;
  readonly role: string;
  readonly domain?: string | undefined;
  readonly instructions?: string | undefined;
  readonly qualityRules?: readonly string[] | undefined;
  readonly triggers?: readonly string[] | undefined;
  readonly staleAfterDays?: number | undefined;
  readonly forceRefresh?: boolean | undefined;
  readonly taskPrompt: string;
  readonly deliverableFilename?: string | undefined;
}

export interface TeamProjectRequest {
  readonly projectName: string;
  readonly objective: string;
  readonly compartment?: Compartment | undefined;
  readonly channel: EgressChannel;
  readonly autoRefreshOutdated?: boolean | undefined;
  readonly saveToDisk?: boolean | undefined;
  readonly saveToVault?: boolean | undefined;
  readonly includeManualPostingChecklist?: boolean | undefined;
  readonly steps: readonly TeamTaskStep[];
  readonly onProgress?: ((event: {
    readonly stepIndex: number;
    readonly totalSteps: number;
    readonly specialistName: string;
    readonly lifecycle: "created" | "reused" | "refreshed";
    readonly phase: "starting" | "completed";
  }) => void) | undefined;
}

export interface TeamStepResult {
  readonly stepNumber: number;
  readonly specialistId: string;
  readonly specialistName: string;
  readonly domain: string;
  readonly version: number;
  readonly lifecycle: "created" | "reused" | "refreshed";
  readonly output: string;
  readonly deliverablePath?: string | undefined;
  readonly modelUsed?: string | undefined;
  readonly engineUsed?: string | undefined;
}

export interface TeamProjectResult {
  readonly projectName: string;
  readonly objective: string;
  readonly compartment: Compartment;
  readonly manualPostingOnly: true;
  readonly projectFolderPath?: string | undefined;
  readonly finalPackagePath?: string | undefined;
  readonly vaultItemId?: string | undefined;
  readonly steps: readonly TeamStepResult[];
  readonly summary: string;
}

export interface TeamJobStepState {
  readonly stepNumber: number;
  readonly specialistName: string;
  readonly role: string;
  readonly domain: string;
  readonly status: "pending" | "running" | "done" | "error";
  readonly lifecycle?: "created" | "reused" | "refreshed" | undefined;
  readonly version?: number | undefined;
  readonly deliverablePath?: string | undefined;
  readonly outputPreview?: string | undefined;
  readonly modelUsed?: string | undefined;
  readonly engineUsed?: string | undefined;
}

export interface TeamJobSnapshot {
  readonly id: string;
  readonly projectName: string;
  readonly objective: string;
  readonly compartment: Compartment;
  readonly manualPostingOnly: true;
  readonly status: "running" | "completed" | "failed";
  readonly startedAt: string;
  readonly finishedAt?: string | undefined;
  readonly currentStepIndex: number;
  readonly totalSteps: number;
  readonly steps: readonly TeamJobStepState[];
  readonly projectFolderPath?: string | undefined;
  readonly finalPackagePath?: string | undefined;
  readonly vaultItemId?: string | undefined;
  readonly summary?: string | undefined;
  readonly error?: string | undefined;
}

export type TeamJobListener = (job: TeamJobSnapshot) => void;

function sanitizeSegment(raw: string, fallback: string): string {
  const clean = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "_");
  return clean.length > 0 ? clean.slice(0, 60) : fallback;
}

function sanitizeFilename(raw: string | undefined, index: number, specialistName: string): string {
  const base = sanitizeSegment(
    (raw ?? "").replace(/\.md$/i, "") || specialistName,
    `etapa_${index + 1}`
  ).toLowerCase();
  const prefix = String(index + 1).padStart(2, "0");
  return `${prefix}_${base}.md`;
}

function inferDefaultStaleDays(domain: string | undefined): number {
  const d = (domain ?? "").toLowerCase();
  if (/(?:instagram|social|reels|tiktok|conteudo|marketing|trafego|ads|copy)/.test(d)) {
    return 14;
  }
  return 30;
}

export class TeamProjectRunner {
  private readonly gateway: PrivacyGateway;
  private readonly orchestrator: JenOrchestrator;
  private readonly projectsRoot: string;
  private readonly jobs: TeamJobSnapshot[] = [];
  private jobListener: TeamJobListener | null = null;

  public constructor(
    gateway: PrivacyGateway,
    orchestrator: JenOrchestrator,
    projectsRoot: string
  ) {
    this.gateway = gateway;
    this.orchestrator = orchestrator;
    this.projectsRoot = resolve(projectsRoot);
  }

  public setJobListener(listener: TeamJobListener | null): void {
    this.jobListener = listener;
  }

  public listJobs(): readonly TeamJobSnapshot[] {
    return this.jobs.slice();
  }

  public getJob(id: string): TeamJobSnapshot | null {
    return this.jobs.find((j) => j.id === id) ?? null;
  }

  private upsertJob(snapshot: TeamJobSnapshot): TeamJobSnapshot {
    const idx = this.jobs.findIndex((j) => j.id === snapshot.id);
    if (idx >= 0) {
      this.jobs[idx] = snapshot;
    } else {
      this.jobs.unshift(snapshot);
      if (this.jobs.length > 12) {
        this.jobs.length = 12;
      }
    }
    this.jobListener?.(snapshot);
    return snapshot;
  }

  private validateRequest(
    request: TeamProjectRequest
  ): GatewayResult<never> | null {
    const projectName = request.projectName.trim();
    const objective = request.objective.trim();
    const compartment: Compartment = request.compartment ?? "presenca_digital";

    if (!projectName || !objective) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: "Informe o nome do projeto e o objetivo para acionar a equipe de subagentes.",
        redactionCount: 0,
      };
    }

    if (request.steps.length === 0) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: "Defina pelo menos 1 subagente/etapa para executar o projeto.",
        redactionCount: 0,
      };
    }

    if (request.steps.length > MAX_TEAM_STEPS) {
      return {
        ok: false,
        decision: "ALLOW_LOCAL",
        message: `Cada execução de equipe aceita no máximo ${MAX_TEAM_STEPS} subagentes para manter qualidade e velocidade.`,
        redactionCount: 0,
      };
    }

    if (compartment === "veterinaria" && request.channel === "cloud_mcp") {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message:
          "Projetos da gaveta Veterinária só podem rodar equipe de subagentes no modo 100% offline.",
        redactionCount: 0,
      };
    }

    return null;
  }

  private createInitialJob(request: TeamProjectRequest): TeamJobSnapshot {
    const compartment: Compartment = request.compartment ?? "presenca_digital";
    return {
      id: `job-${randomUUID().slice(0, 8)}`,
      projectName: request.projectName.trim(),
      objective: request.objective.trim(),
      compartment,
      manualPostingOnly: true,
      status: "running",
      startedAt: new Date().toISOString(),
      currentStepIndex: 0,
      totalSteps: request.steps.length,
      steps: request.steps.map((s, idx) => ({
        stepNumber: idx + 1,
        specialistName: s.specialistName.trim() || `Especialista ${idx + 1}`,
        role: s.role.trim() || "Especialista sob demanda",
        domain: s.domain?.trim() || "custom",
        status: "pending",
      })),
    };
  }

  public startProjectJob(
    request: TeamProjectRequest
  ): GatewayResult<TeamJobSnapshot> {
    const invalid = this.validateRequest(request);
    if (invalid) return invalid;

    const initial = this.upsertJob(this.createInitialJob(request));
    void this.runProjectInternal(request, initial.id);

    return {
      ok: true,
      decision:
        request.channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: `Equipe "${initial.projectName}" iniciada em segundo plano (${initial.totalSteps} subagente(s)).`,
      redactionCount: 0,
      data: initial,
    };
  }

  public async runProject(
    request: TeamProjectRequest
  ): Promise<GatewayResult<TeamProjectResult>> {
    const invalid = this.validateRequest(request);
    if (invalid) return invalid;

    const initial = this.upsertJob(this.createInitialJob(request));
    return await this.runProjectInternal(request, initial.id);
  }

  private async runProjectInternal(
    request: TeamProjectRequest,
    jobId: string
  ): Promise<GatewayResult<TeamProjectResult>> {
    const projectName = request.projectName.trim();
    const objective = request.objective.trim();
    const compartment: Compartment = request.compartment ?? "presenca_digital";

    const updateJobStep = (
      stepIndex: number,
      patch: Partial<TeamJobStepState>
    ): void => {
      const cur = this.getJob(jobId);
      if (!cur) return;
      const nextSteps = cur.steps.map((st, idx) =>
        idx === stepIndex ? { ...st, ...patch } : st
      );
      this.upsertJob({
        ...cur,
        currentStepIndex: stepIndex,
        steps: nextSteps,
      });
    };

    const failJob = (errorMsg: string, stepIndex?: number): void => {
      const cur = this.getJob(jobId);
      if (!cur) return;
      const nextSteps =
        stepIndex !== undefined
          ? cur.steps.map((st, idx) =>
              idx === stepIndex ? { ...st, status: "error" as const } : st
            )
          : cur.steps;
      this.upsertJob({
        ...cur,
        status: "failed",
        finishedAt: new Date().toISOString(),
        steps: nextSteps,
        error: errorMsg,
      });
    };

    const saveToDisk = request.saveToDisk !== false;
    const saveToVault = request.saveToVault !== false;
    const includeChecklist =
      request.includeManualPostingChecklist ??
      (compartment === "presenca_digital" ||
        /(?:instagram|campanha|post|reels|carrossel|redes?\s+sociais)/i.test(
          `${projectName} ${objective}`
        ));

    let projectFolderPath: string | undefined;
    let briefingDir: string | undefined;
    let entregasDir: string | undefined;

    if (saveToDisk) {
      const folderName = sanitizeSegment(projectName, "Projeto_Equipe");
      projectFolderPath = join(this.projectsRoot, compartment, folderName);
      briefingDir = join(projectFolderPath, "01_Briefing");
      const refsDir = join(projectFolderPath, "02_Referencias");
      entregasDir = join(projectFolderPath, "03_Entregas");
      mkdirSync(briefingDir, { recursive: true });
      mkdirSync(refsDir, { recursive: true });
      mkdirSync(entregasDir, { recursive: true });

      const briefingMd = [
        `# Projeto: ${projectName}`,
        "",
        `- **Área / Gaveta:** ${compartment}`,
        `- **Objetivo:** ${objective}`,
        `- **Modo de publicação:** 100% manual pelo usuário (a J.E.N. apenas cria, revisa e organiza os entregáveis)`,
        `- **Gerado em:** ${new Date().toLocaleString("pt-BR")}`,
        "",
        "## Equipe de Subagentes Planejada",
        ...request.steps.map(
          (s, idx) => `${idx + 1}. **${s.specialistName}** (${s.domain ?? "custom"}) — ${s.role}`
        ),
        "",
      ].join("\n");
      writeFileSync(join(briefingDir, "00_BRIEFING.md"), briefingMd, "utf8");
    }

    const stepResults: TeamStepResult[] = [];
    const handoffParts: string[] = [
      `Projeto: ${projectName}`,
      `Objetivo principal: ${objective}`,
      "Regra inviolável: Publicação 100% manual pelo usuário (não postar automaticamente).",
    ];

    for (let i = 0; i < request.steps.length; i++) {
      const step = request.steps[i]!;
      const domain = step.domain?.trim() || "custom";
      const instructions =
        step.instructions?.trim() ||
        `Atue como ${step.role}. Entregue material estruturado, direto e pronto para uso prático no projeto "${projectName}".`;

      const ensured = this.orchestrator.specialists.ensureSpecialist(
        {
          name: step.specialistName.trim(),
          role: step.role.trim(),
          domain,
          compartmentScope: compartment,
          privacyMode: compartment === "veterinaria" ? "offline_only" : "hybrid_safe",
          instructions,
          qualityRules:
            step.qualityRules && step.qualityRules.length > 0
              ? step.qualityRules
              : [
                  "Português brasileiro claro, natural e sem clichês genéricos de IA.",
                  "Entregar pronto para revisão e uso/publicação manual pelo usuário.",
                ],
          allowedTools: ["vault_list_items", "vault_capture_item", "producer_spark_angles"],
          triggers: step.triggers ?? [step.specialistName.trim(), domain],
          staleAfterDays: step.staleAfterDays ?? inferDefaultStaleDays(domain),
          forceRefresh: step.forceRefresh,
          autoRefreshOutdated: request.autoRefreshOutdated ?? true,
        },
        request.channel
      );

      if (!ensured.ok || !ensured.data) {
        const msg = `Falha ao preparar o subagente "${step.specialistName}": ${ensured.message}`;
        failJob(msg, i);
        return {
          ok: false,
          decision: ensured.decision,
          message: msg,
          redactionCount: ensured.redactionCount,
        };
      }

      const { specialist, lifecycle } = ensured.data;
      updateJobStep(i, {
        specialistName: specialist.name,
        domain: specialist.domain,
        version: specialist.version,
        lifecycle,
        status: "running",
      });
      request.onProgress?.({
        stepIndex: i,
        totalSteps: request.steps.length,
        specialistName: specialist.name,
        lifecycle,
        phase: "starting",
      });

      const runRes = await this.orchestrator.specialists.runSpecialist(specialist.id, {
        prompt: step.taskPrompt,
        contextBrief: handoffParts.join("\n\n---\n\n"),
        channel: request.channel,
      });

      if (!runRes.ok || !runRes.data) {
        const msg = `Falha na execução do subagente "${specialist.name}": ${runRes.message}`;
        failJob(msg, i);
        return {
          ok: false,
          decision: runRes.decision,
          message: msg,
          redactionCount: runRes.redactionCount,
        };
      }

      const output = runRes.data.output;
      let deliverablePath: string | undefined;
      if (entregasDir) {
        const fileName = sanitizeFilename(step.deliverableFilename, i, specialist.name);
        deliverablePath = join(entregasDir, fileName);
        const fileContent = [
          `# Etapa ${i + 1}: ${specialist.name}`,
          "",
          `- **Projeto:** ${projectName}`,
          `- **Domínio:** ${specialist.domain} (v${specialist.version} · ${lifecycle})`,
          `- **Papel:** ${specialist.role}`,
          ...(runRes.data.modelUsed ? [`- **Motor:** ${runRes.data.modelUsed}`] : []),
          "",
          "---",
          "",
          output,
          "",
        ].join("\n");
        writeFileSync(deliverablePath, fileContent, "utf8");
      }

      stepResults.push({
        stepNumber: i + 1,
        specialistId: specialist.id,
        specialistName: specialist.name,
        domain: specialist.domain,
        version: specialist.version,
        lifecycle,
        output,
        ...(deliverablePath ? { deliverablePath } : {}),
        ...(runRes.data.modelUsed ? { modelUsed: runRes.data.modelUsed } : {}),
        ...(runRes.data.engineUsed ? { engineUsed: runRes.data.engineUsed } : {}),
      });

      // Keep handoff context informative without unbounded token growth
      const trimmedHandoff =
        output.length > 2200 ? `${output.slice(0, 2200)}\n...(resumido)` : output;
      handoffParts.push(
        `### Entrega da Etapa ${i + 1} — ${specialist.name} (${specialist.role}):\n${trimmedHandoff}`
      );

      updateJobStep(i, {
        status: "done",
        ...(deliverablePath ? { deliverablePath } : {}),
        outputPreview: output.slice(0, 1200),
        ...(runRes.data.modelUsed ? { modelUsed: runRes.data.modelUsed } : {}),
        ...(runRes.data.engineUsed ? { engineUsed: runRes.data.engineUsed } : {}),
      });
      request.onProgress?.({
        stepIndex: i,
        totalSteps: request.steps.length,
        specialistName: specialist.name,
        lifecycle,
        phase: "completed",
      });
    }

    const checklistLines = includeChecklist
      ? [
          "## Checklist de Revisão e Publicação Manual",
          "- [ ] Revisar tom de voz, promessas e alinhamento com sua marca",
          "- [ ] Confirmar que nenhum dado sensível/privado foi exposto",
          "- [ ] Separar/finalizar artes ou gravações de vídeo conforme o roteiro",
          "- [ ] Revisar legendas, CTA e hashtags finais",
          "- [ ] Publicar manualmente no canal escolhido no melhor horário",
          "",
        ]
      : [
          "## Próximos Passos (Revisão Manual)",
          "- [ ] Revisar cada entregável em `03_Entregas/`",
          "- [ ] Aprovar ou pedir ajustes a um subagente específico na J.E.N.",
          "",
        ];

    const finalPackageContent = [
      `# Pacote Final — ${projectName}`,
      "",
      `- **Objetivo:** ${objective}`,
      `- **Gaveta:** ${compartment}`,
      `- **Publicação:** 100% manual pelo usuário`,
      `- **Subagentes acionados:** ${stepResults.length}`,
      "",
      "## Equipe Utilizada",
      ...stepResults.map(
        (s) =>
          `- **${s.specialistName}** (domínio \`${s.domain}\`, v${s.version}, ${s.lifecycle})${s.deliverablePath ? ` → \`${s.deliverablePath}\`` : ""}`
      ),
      "",
      ...checklistLines,
      "---",
      "",
      ...stepResults.flatMap((s) => [
        `## ${s.stepNumber}. ${s.specialistName}`,
        "",
        s.output,
        "",
        "---",
        "",
      ]),
    ].join("\n");

    let finalPackagePath: string | undefined;
    if (entregasDir) {
      finalPackagePath = join(entregasDir, "00_PACOTE_FINAL_E_CHECKLIST.md");
      writeFileSync(finalPackagePath, finalPackageContent, "utf8");
    }

    let vaultItemId: string | undefined;
    if (saveToVault) {
      const saved = this.gateway.captureItem(
        {
          compartment,
          kind: compartment === "presenca_digital" ? "content_draft" : "project",
          status: "active",
          priority: "high",
          title: `Equipe: ${projectName}`,
          content: finalPackageContent.slice(0, 12000),
          tags: [
            "equipe-subagentes",
            "publicacao-manual",
            ...Array.from(new Set(stepResults.map((s) => s.domain))).slice(0, 4),
          ],
        },
        request.channel
      );
      if (saved.ok && saved.data) {
        vaultItemId = saved.data.id;
      }
    }

    const createdCount = stepResults.filter((s) => s.lifecycle === "created").length;
    const refreshedCount = stepResults.filter((s) => s.lifecycle === "refreshed").length;
    const reusedCount = stepResults.filter((s) => s.lifecycle === "reused").length;

    const summary = [
      `Equipe concluída para "${projectName}" (${stepResults.length} subagente(s): ${createdCount} criado(s), ${reusedCount} reutilizado(s), ${refreshedCount} atualizado(s)).`,
      finalPackagePath
        ? `Pacote salvo em: ${finalPackagePath}`
        : "Entregas consolidadas no cofre da J.E.N.",
      "Publicação mantida 100% manual para sua revisão antes de postar.",
    ].join(" ");

    const finishedCur = this.getJob(jobId);
    if (finishedCur) {
      this.upsertJob({
        ...finishedCur,
        status: "completed",
        finishedAt: new Date().toISOString(),
        currentStepIndex: Math.max(0, stepResults.length - 1),
        ...(projectFolderPath ? { projectFolderPath } : {}),
        ...(finalPackagePath ? { finalPackagePath } : {}),
        ...(vaultItemId ? { vaultItemId } : {}),
        summary,
      });
    }

    return {
      ok: true,
      decision:
        request.channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: summary,
      redactionCount: 0,
      data: {
        projectName,
        objective,
        compartment,
        manualPostingOnly: true,
        ...(projectFolderPath ? { projectFolderPath } : {}),
        ...(finalPackagePath ? { finalPackagePath } : {}),
        ...(vaultItemId ? { vaultItemId } : {}),
        steps: stepResults,
        summary,
      },
    };
  }
}
