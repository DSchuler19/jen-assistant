import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { join } from "node:path";
import { z } from "zod";
import { JenOrchestrator } from "../engines/orchestrator.js";
import { PcActionsEngine, type WorkModeId } from "../engines/pc-actions.js";
import { LocalPdfReader } from "../engines/pdf-reader.js";
import { WorkspaceManager } from "../engines/workspace-manager.js";
import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import {
  COMPARTMENTS,
  ITEM_KINDS,
  ITEM_STATUSES,
  OPPORTUNITY_STAGES,
  PRIORITIES,
} from "../types.js";

const compartmentSchema = z.enum(COMPARTMENTS);
const kindSchema = z.enum(ITEM_KINDS);
const statusSchema = z.enum(ITEM_STATUSES);
const prioritySchema = z.enum(PRIORITIES);
const opportunityStageSchema = z.enum(OPPORTUNITY_STAGES);
const workModeSchema = z.enum(["design", "dev", "conteudo", "foco"]);
const workspaceTargetSchema = z.enum(["antigravity", "antigravity_ide", "vscode", "explorer"]);

export interface JenMcpServerOptions {
  readonly projectsRoot?: string;
  readonly projectRoot?: string;
  readonly pcActions?: PcActionsEngine;
  readonly workspaceManager?: WorkspaceManager;
  readonly pdfReader?: LocalPdfReader;
}

function asTextResult(payload: unknown): {
  content: Array<{ type: "text"; text: string }>;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

export function createJenMcpServer(
  gateway: PrivacyGateway,
  options: JenMcpServerOptions = {}
): McpServer {
  const server = new McpServer({ name: "jen-assistant", version: "1.2.0" });
  const orchestrator = new JenOrchestrator(gateway);
  const { secretary, producer, focus, revenue, specialists } = orchestrator;
  const resolvedProjectsRoot =
    options.projectsRoot ??
    process.env["JEN_PROJECTS_ROOT"] ??
    join(process.cwd(), "projetos");
  const pcActions = options.pcActions ?? new PcActionsEngine(resolvedProjectsRoot);
  const workspaceManager =
    options.workspaceManager ?? new WorkspaceManager(pcActions, gateway);
  const pdfReader =
    options.pdfReader ??
    (options.projectRoot ? new LocalPdfReader(options.projectRoot) : undefined);

  // --- Core Jen Tools (Gavetas, Foco, Conteúdo, Financeiro, Privacidade) ---
  server.registerTool("jen_status", { description: "Status das 4 gavetas", inputSchema: {} }, async () =>
    asTextResult(gateway.getStatusOverview())
  );
  server.registerTool(
    "jen_smart_capture",
    {
      description: "Captura inteligente na gaveta certa",
      inputSchema: { text: z.string().min(2), compartment: compartmentSchema.optional() },
    },
    async (args) => asTextResult(secretary.smartCapture(args.text, "cloud_mcp", { compartment: args.compartment }))
  );
  server.registerTool(
    "jen_list",
    {
      description: "Lista itens de uma gaveta (Veterinária bloqueada na nuvem)",
      inputSchema: {
        compartment: compartmentSchema,
        status: statusSchema.optional(),
        kind: kindSchema.optional(),
        query: z.string().optional(),
      },
    },
    async (args) => asTextResult(gateway.listItems(args.compartment, "cloud_mcp", args))
  );
  server.registerTool(
    "jen_executive_report",
    { description: "Relatório consolidado dos 4 mini-assistentes", inputSchema: {} },
    async () => asTextResult(orchestrator.runExecutiveReport("cloud_mcp"))
  );
  server.registerTool(
    "jen_focus_start",
    {
      description: "Inicia bloco de foco",
      inputSchema: {
        compartment: compartmentSchema,
        missionTitle: z.string().min(2),
        minutesPlanned: z.number().int().min(1).max(120).optional(),
      },
    },
    async (args) => asTextResult(focus.startSprint(args, "cloud_mcp"))
  );
  server.registerTool(
    "jen_spark_content",
    {
      description: "Gera 3 formatos de conteúdo para Presença Digital",
      inputSchema: { topic: z.string().min(3), saveAsDraft: z.boolean().optional() },
    },
    async (args) => asTextResult(producer.sparkContentAngles(args.topic, "cloud_mcp", { saveAsDraft: args.saveAsDraft }))
  );
  server.registerTool(
    "jen_track_opportunity",
    {
      description: "Registra proposta no Radar de Dinheiro na Mesa",
      inputSchema: {
        compartment: compartmentSchema,
        clientLabel: z.string().min(2),
        description: z.string().min(3),
        valueBrl: z.number().nonnegative(),
        stage: opportunityStageSchema.optional(),
        priority: prioritySchema.optional(),
      },
    },
    async (args) =>
      asTextResult(
        revenue.trackOpportunity(
          {
            compartment: args.compartment,
            clientLabel: args.clientLabel,
            description: args.description,
            valueBrl: args.valueBrl,
            stage: args.stage,
          },
          "cloud_mcp"
        )
      )
  );
  server.registerTool("jen_money_on_table", { description: "Radar de propostas abertas", inputSchema: {} }, async () =>
    asTextResult(revenue.getMoneyOnTheTable("cloud_mcp"))
  );
  server.registerTool(
    "jen_protect_term",
    { description: "Protege um nome contra vazamento", inputSchema: { term: z.string().min(2) } },
    async (args) => asTextResult(gateway.addProtectedTerm(args.term, "cloud_mcp"))
  );
  server.registerTool("jen_audit_log", { description: "Registro local de auditoria", inputSchema: {} }, async () =>
    asTextResult(gateway.getAuditLog(30))
  );

  // --- Gestão Multi-Projetos / Workspaces do Antigravity ---
  server.registerTool(
    "jen_list_workspaces",
    {
      description:
        "Lista todos os projetos/workspaces gerenciados pela Jen (D:\\Jobs\\Jobs, gavetas da Jen e projetos cadastrados) e as pastas raízes autorizadas.",
      inputSchema: {
        area: z.string().optional(),
        query: z.string().optional(),
        includeJenDrawers: z.boolean().optional(),
      },
    },
    async (args) =>
      asTextResult({
        ok: true,
        allowedRoots: pcActions.getAllowedRoots(),
        workspaces: workspaceManager.listWorkspaces({
          area: args.area,
          query: args.query,
          includeJenDrawers: args.includeJenDrawers,
        }),
      })
  );

  server.registerTool(
    "jen_inspect_workspace",
    {
      description:
        "Faz raio-X de qualquer projeto (stack, Git, README, arquivos principais e tarefas ligadas na Jen). Bloqueia projetos clínicos/veterinários na nuvem.",
      inputSchema: {
        project: z.string().min(1),
      },
    },
    async (args) => asTextResult(workspaceManager.inspectWorkspace(args.project, "cloud_mcp"))
  );

  server.registerTool(
    "jen_register_workspace",
    {
      description:
        "Cadastra ou atualiza um projeto/workspace externo na gestão centralizada da Jen com área, notas, tags e próximos passos.",
      inputSchema: {
        path: z.string().min(2),
        name: z.string().optional(),
        area: z.string().optional(),
        notes: z.string().optional(),
        tags: z.array(z.string()).optional(),
        nextActions: z.array(z.string()).optional(),
      },
    },
    async (args) => {
      try {
        const ws = workspaceManager.registerWorkspace(args);
        return asTextResult({ ok: true, workspace: ws });
      } catch (err) {
        return asTextResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  server.registerTool(
    "jen_sync_project_update",
    {
      description:
        "Sincroniza progresso, decisão ou próximo passo de qualquer projeto do Antigravity para o catálogo e gaveta correspondente da Jen (bloqueia veterinária na nuvem).",
      inputSchema: {
        project: z.string().min(1),
        summary: z.string().min(3),
        nextAction: z.string().optional(),
        compartment: compartmentSchema.optional(),
        kind: kindSchema.optional(),
      },
    },
    async (args) => asTextResult(workspaceManager.syncProjectUpdate(args, "cloud_mcp"))
  );

  server.registerTool(
    "jen_open_workspace",
    {
      description: "Abre um projeto gerenciado no Antigravity IDE, Antigravity App, VS Code ou Explorador.",
      inputSchema: {
        project: z.string().min(1),
        target: workspaceTargetSchema.optional(),
      },
    },
    async (args) => {
      try {
        const out = workspaceManager.openWorkspace(args.project, args.target ?? "antigravity");
        return asTextResult({ ok: true, ...out });
      } catch (err) {
        return asTextResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  // --- Subagentes Especialistas da Jen ---
  server.registerTool(
    "jen_list_specialists",
    {
      description: "Lista todos os subagentes especialistas cadastrados na Jen com versão e validade.",
      inputSchema: {},
    },
    async () => asTextResult(specialists.listSpecialists("cloud_mcp"))
  );

  server.registerTool(
    "jen_create_or_update_specialist",
    {
      description: "Cria ou atualiza um subagente especialista sob demanda na Jen.",
      inputSchema: {
        name: z.string().min(2),
        role: z.string().min(2),
        domain: z.string().optional(),
        compartmentScope: z.enum(["presenca_digital", "design", "secretaria", "veterinaria", "multi"]).optional(),
        instructions: z.string().min(5),
        qualityRules: z.array(z.string()).optional(),
        staleAfterDays: z.number().int().min(1).max(365).optional(),
        forceRefresh: z.boolean().optional(),
        revisionNotes: z.string().optional(),
      },
    },
    async (args) =>
      asTextResult(
        specialists.ensureSpecialist(
          {
            ...args,
            domain: args.domain ?? "custom",
            compartmentScope: args.compartmentScope ?? "presenca_digital",
            autoRefreshOutdated: true,
          },
          "cloud_mcp"
        )
      )
  );

  // --- Ações Locais Seguras no Computador (Arquivos, Pastas, Apps) ---
  server.registerTool(
    "jen_pc_roots",
    {
      description: "Lista as pastas raízes autorizadas no PC ou autoriza uma nova pasta (bloqueia discos inteiros e pastas do Windows).",
      inputSchema: {
        authorizePath: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (args.authorizePath?.trim()) {
          return asTextResult({ ok: true, ...pcActions.authorizeRoot(args.authorizePath) });
        }
        return asTextResult({ ok: true, roots: pcActions.getAllowedRoots() });
      } catch (err) {
        return asTextResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  server.registerTool(
    "jen_search_pc",
    {
      description: "Busca arquivos ou pastas nas raízes autorizadas do PC (incluindo D:\\Jobs, Desktop, Documentos, Downloads e projetos da Jen).",
      inputSchema: {
        query: z.string().min(2),
        onlyFolders: z.boolean().optional(),
        maxResults: z.number().int().min(1).max(25).optional(),
      },
    },
    async (args) =>
      asTextResult({
        ok: true,
        matches: pcActions.searchOnPc(args.query, args.onlyFolders === true, args.maxResults ?? 10),
      })
  );

  server.registerTool(
    "jen_list_directory",
    {
      description: "Lista arquivos e subpastas dentro de uma pasta autorizada do computador.",
      inputSchema: {
        pathOrName: z.string().optional(),
        maxEntries: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) => {
      try {
        return asTextResult({
          ok: true,
          ...pcActions.listDirectory(args.pathOrName, args.maxEntries ?? 60),
        });
      } catch (err) {
        return asTextResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  server.registerTool(
    "jen_read_local_file",
    {
      description:
        "Lê conteúdo de um arquivo local (.md, .txt, .json, .csv, .pdf, código) em pastas autorizadas. Bloqueia segredos e arquivos clínicos/veterinários (BLOCK_OFFLINE_ONLY).",
      inputSchema: {
        pathOrName: z.string().min(1),
        maxChars: z.number().int().min(500).max(24000).optional(),
      },
    },
    async (args) =>
      asTextResult(
        await pcActions.readLocalFile(args.pathOrName, {
          maxChars: args.maxChars ?? 8000,
          pdfReader,
          channel: "cloud_mcp",
        })
      )
  );

  server.registerTool(
    "jen_open_on_pc",
    {
      description:
        "Abre uma pasta no Explorador, um arquivo seguro no aplicativo padrão do Windows, um aplicativo permitido ou um modo de trabalho (design, dev, conteudo, foco).",
      inputSchema: {
        action: z.enum(["folder", "file", "app", "work_mode"]),
        target: z.string().optional(),
        appName: z.string().optional(),
        workMode: workModeSchema.optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === "folder") {
          return asTextResult({ ok: true, ...pcActions.openInExplorer(args.target) });
        }
        if (args.action === "file") {
          if (!args.target?.trim()) {
            return asTextResult({ ok: false, message: "Informe target (caminho ou nome do arquivo)." });
          }
          return asTextResult({ ok: true, ...pcActions.openFileOnPc(args.target) });
        }
        if (args.action === "work_mode") {
          const mode: WorkModeId = args.workMode ?? "dev";
          return asTextResult({ ok: true, ...pcActions.activateWorkMode(mode, args.target) });
        }
        if (!args.appName?.trim()) {
          return asTextResult({
            ok: true,
            availableApps: pcActions.listAllowedApps().filter((a) => a.installed),
          });
        }
        return asTextResult({ ok: true, ...pcActions.launchApp(args.appName, args.target) });
      } catch (err) {
        return asTextResult({ ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  return server;
}

export async function startJenMcpStdioServer(
  gateway: PrivacyGateway,
  options: JenMcpServerOptions = {}
): Promise<void> {
  const server = createJenMcpServer(gateway, options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
