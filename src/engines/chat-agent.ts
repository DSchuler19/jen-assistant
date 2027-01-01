import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import { JenHybridBrain } from "./ai-brain.js";
import { JenOrchestrator } from "./orchestrator.js";
import { PcActionsEngine } from "./pc-actions.js";
import type { LocalPdfReader } from "./pdf-reader.js";
import { WorkspaceManager } from "./workspace-manager.js";
import type { ActionGate } from "./action-gate.js";
import type { BrowserAgent } from "./browser-agent.js";
import type { DesktopAgent } from "./desktop-agent.js";
import type { RoutineRecorder } from "./routine-recorder.js";

export interface ChatActionResult {
  readonly reply: string;
  readonly delegatedTo: readonly string[];
  readonly actionsTaken: readonly string[];
  readonly toolsUsed: readonly string[];
  readonly usedLocalLlm: boolean;
}

function sanitizeFolderName(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "_");
  return clean.length > 0 ? clean.slice(0, 60) : "Novo_Projeto";
}

async function tryLocalOllamaReply(
  userMessage: string,
  contextSummary: string
): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const tagsRes = await fetch("http://127.0.0.1:11434/api/tags", {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!tagsRes.ok) {
      return null;
    }
    const tagsJson = (await tagsRes.json()) as {
      models?: Array<{ name?: string }>;
    };
    const modelName = tagsJson.models?.[0]?.name;
    if (!modelName) {
      return null;
    }

    const genRes = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelName,
        stream: false,
        prompt: [
          "Você é a Jen, assistente pessoal privada (secretária e gerente de produção) de um profissional de Design, Veterinária e Presença Digital.",
          "Responda em português brasileiro claro, curto, natural e sem jargões técnicos.",
          `Contexto atual do cofre local: ${contextSummary}`,
          `Pedido do usuário: ${userMessage}`,
        ].join("\n\n"),
      }),
    });
    if (!genRes.ok) {
      return null;
    }
    const genJson = (await genRes.json()) as { response?: string };
    return genJson.response?.trim() || null;
  } catch {
    return null;
  }
}

function parseSpokenMinutes(lower: string): number {
  const digitMatch = lower.match(/(\d{1,3})\s*(?:min|minuto|minutos)/);
  if (digitMatch?.[1]) {
    return Math.max(1, Math.min(120, Number.parseInt(digitMatch[1], 10)));
  }
  const wordMap: ReadonlyArray<readonly [RegExp, number]> = [
    [/\bvinte\s+e\s+cinco\s+min/i, 25],
    [/\bquarenta\s+e\s+cinco\s+min/i, 45],
    [/\bsessenta\s+min/i, 60],
    [/\btrinta\s+min/i, 30],
    [/\bvinte\s+min/i, 20],
    [/\bquinze\s+min/i, 15],
    [/\bdez\s+min/i, 10],
    [/\bcinco\s+min/i, 5],
    [/\btr[êe]s\s+min/i, 3],
    [/\bdois\s+min/i, 2],
    [/\bum\s+min/i, 1],
  ];
  for (const [pattern, val] of wordMap) {
    if (pattern.test(lower)) return val;
  }
  return 25;
}

function extractMissionTitle(raw: string): string {
  const named = raw.match(
    /(?:chamad[ao]|dizendo|intitulad[ao]|nomead[ao]|sobre|:)\s*["“”']?(.+?)["“”']?[.!?]*$/i
  );
  if (named?.[1] && named[1].trim().length >= 2) {
    return named[1].trim();
  }
  const cleaned = raw
    .replace(/^jen[,:\s-]*/i, "")
    .replace(
      /^(?:por favor,?\s*)?(?:come[çc][aeo]|come[çc]ar|inici[aeo]|iniciar|cri[aeo]|criar|abre|abrir|liga|ligar|fa[çc][ao])\s+(?:uma\s+|um\s+|a\s+|o\s+)?(?:nova\s+|novo\s+)?(?:miss[ãa]o|bloco\s+de\s+foco|foco|cron[ôo]metro)\s*/i,
      ""
    )
    .replace(
      /\b(?:agora|por\s+favor|de\s+\d+\s*minutos?|por\s+\d+\s*minutos?|de\s+(?:um|dois|tr[êe]s|cinco|dez|quinze|vinte(?:\s+e\s+cinco)?|trinta|quarenta\s+e\s+cinco|sessenta)\s*minutos?|por\s+(?:um|dois|tr[êe]s|cinco|dez|quinze|vinte(?:\s+e\s+cinco)?|trinta)\s*minutos?)\b/gi,
      ""
    )
    .replace(/^[\s,:-]+|[\s,:.!?-]+$/g, "")
    .trim();

  return cleaned.length >= 2 ? cleaned : raw.trim();
}

export class JenChatAgent {
  private readonly orchestrator: JenOrchestrator;
  private readonly projectsRoot: string;
  private readonly pcActions: PcActionsEngine;
  private readonly workspaceManager: WorkspaceManager | null;
  private readonly hybridBrain: JenHybridBrain | null;

  public constructor(
    orchestrator: JenOrchestrator,
    projectsRoot: string,
    gateway?: PrivacyGateway,
    options: {
      readonly pcActions?: PcActionsEngine | undefined;
      readonly workspaceManager?: WorkspaceManager | undefined;
      readonly pdfReader?: LocalPdfReader | undefined;
      readonly actionGate?: ActionGate | undefined;
      readonly browserAgent?: BrowserAgent | undefined;
      readonly desktopAgent?: DesktopAgent | undefined;
      readonly routineRecorder?: RoutineRecorder | undefined;
    } = {}
  ) {
    this.orchestrator = orchestrator;
    this.projectsRoot = projectsRoot;
    this.pcActions = options.pcActions ?? new PcActionsEngine(projectsRoot);
    this.workspaceManager =
      options.workspaceManager ??
      (gateway ? new WorkspaceManager(this.pcActions, gateway) : null);
    this.hybridBrain = gateway
      ? new JenHybridBrain(gateway, orchestrator, projectsRoot, {
          pcActions: this.pcActions,
          workspaceManager: this.workspaceManager ?? undefined,
          pdfReader: options.pdfReader,
          actionGate: options.actionGate,
          browserAgent: options.browserAgent,
          desktopAgent: options.desktopAgent,
          routineRecorder: options.routineRecorder,
        })
      : null;
  }

  public getHybridBrain(): JenHybridBrain | null {
    return this.hybridBrain;
  }

  public async handleMessage(rawMessage: string): Promise<ChatActionResult> {
    const text = rawMessage.trim();
    const lower = text.toLowerCase();

    // Cérebro Híbrido Real (Gemini Top de Linha + Ollama Offline na GPU) com Tool Calling!
    if (this.hybridBrain) {
      const brainRes = await this.hybridBrain.respond(text);
      if (brainRes) {
        return {
          reply: brainRes.privacyNote
            ? `${brainRes.reply}\n\n_(${brainRes.privacyNote})_`
            : brainRes.reply,
          delegatedTo: brainRes.delegatedTo,
          actionsTaken: brainRes.actionsTaken,
          toolsUsed: brainRes.toolsUsed,
          usedLocalLlm: brainRes.engineUsed === "ollama_offline",
        };
      }
    }

    // 0. Pausar, parar ou concluir missão ativa
    if (
      /(?:paus[ae]|par[ae]|encerr[ae]|cancel[ae]|finaliz[ae]|conclu[ií])\s*(?:a\s+|essa\s+|o\s+)?(?:miss[ãa]o|cron[ôo]metro|foco|bloco)/i.test(
        lower
      )
    ) {
      const active = this.orchestrator.runExecutiveReport("local_offline").data
        ?.activeSprint;
      if (!active) {
        return {
          reply: "Não há nenhuma missão rodando no cronômetro agora.",
          delegatedTo: ["Coach Anti-Procrastinação"],
          actionsTaken: ["Nenhuma missão ativa encontrada"],
          toolsUsed: [],
          usedLocalLlm: false,
        };
      }
      const completed = /(?:conclu[ií]|finaliz[ae]|termin[ae])/i.test(lower);
      const startedMs = Date.parse(active.startedAt);
      const elapsedMins = Number.isNaN(startedMs)
        ? 1
        : Math.max(1, Math.round((Date.now() - startedMs) / 60000));
      this.orchestrator.focus.finishSprint(
        {
          id: active.id,
          completed,
          minutesCompleted: completed ? active.minutesPlanned : elapsedMins,
        },
        "local_offline"
      );
      return {
        reply: completed
          ? `Missão "${active.missionTitle}" marcada como concluída! Parabéns pelo foco.`
          : `Pronto, pausei a missão "${active.missionTitle}" e zerei o cronômetro na hora.`,
        delegatedTo: ["Coach Anti-Procrastinação"],
        actionsTaken: [
          `${completed ? "Missão concluída" : "Missão pausada"}: ${active.missionTitle}`,
        ],
        toolsUsed: ["pause_or_complete_mission"],
        usedLocalLlm: false,
      };
    }

    // 1. Iniciar missão / bloco de foco (ex: "comece uma missão de 5 minutos chamada Pokémon")
    const missionMatch =
      /(?:miss[ãa]o|bloco\s+de\s+foco|cron[ôo]metro|\bfoco\b)/i.test(lower) ||
      (/(?:come[çc][aeo]|come[çc]ar|inici[aeo]|iniciar)/i.test(lower) &&
        /(?:min|minuto|chamad[ao])/i.test(lower));
    if (missionMatch) {
      const minutes = parseSpokenMinutes(lower);
      const missionTitle = extractMissionTitle(text);
      const saved = this.orchestrator.secretary.smartCapture(
        missionTitle,
        "local_offline"
      );
      const compartment = saved.data?.inferredCompartment ?? "secretaria";
      const sprint = this.orchestrator.focus.startSprint(
        {
          compartment,
          missionTitle,
          minutesPlanned: minutes,
          itemId: saved.data?.item.id ?? null,
        },
        "local_offline"
      );

      return {
        reply: `Missão ativada! Criei "${missionTitle}" na gaveta ${compartment} e liguei o cronômetro de ${minutes} minuto(s) agora. O anel da Jen ficou dourado — foco total nesse bloco!`,
        delegatedTo: ["Secretária de Rotina", "Coach Anti-Procrastinação"],
        actionsTaken: [
          `Tarefa salva: ${missionTitle}`,
          `Bloco de foco iniciado (${minutes} min) — ID ${sprint.data?.id ?? "ok"}`,
        ],
        toolsUsed: ["start_focus_mission"],
        usedLocalLlm: false,
      };
    }

    // 2. Criar pasta real de projeto no PC (ação real sandboxed dentro de C:\Users\davis\Jen\projetos)
    if (
      /(?:cri[ae]|mont[ae]|abre|estrutur[ae]).*(?:pasta|projeto\s+de\s+design|novo\s+projeto)/i.test(
        lower
      )
    ) {
      const nameMatch =
        text.match(/["“”'‘’]([^"“”'‘’]+)["“”'‘’]/) ??
        text.match(/(?:projeto|pasta)\s+(?:de\s+design\s+)?(?:chamado|para|do|da|de)?\s*(.+)$/i);
      const projectName = nameMatch?.[1]?.trim() || "Novo Projeto Design";
      const folderName = sanitizeFolderName(projectName);
      const folderPath = join(this.projectsRoot, "design", folderName);

      mkdirSync(join(folderPath, "01_Briefing"), { recursive: true });
      mkdirSync(join(folderPath, "02_Referencias"), { recursive: true });
      mkdirSync(join(folderPath, "03_Entregas"), { recursive: true });
      writeFileSync(
        join(folderPath, "README.md"),
        `# Projeto: ${projectName}\n\nCriado pela J.E.N. em ${new Date().toLocaleDateString("pt-BR")}.\n\n- 01_Briefing/\n- 02_Referencias/\n- 03_Entregas/\n`,
        "utf8"
      );

      this.orchestrator.producer.startProjectBlueprint(
        {
          compartment: "design",
          title: projectName,
          objective: `Entregar o projeto ${projectName} com clareza e prazo.`,
          mvpScope: "Briefing aprovado + primeira direção visual.",
          firstThreeSteps: [
            "Colocar briefing e referências nas pastas 01 e 02",
            "Montar rascunho inicial em 25 minutos",
            "Validar direção com o cliente",
          ],
        },
        "local_offline"
      );

      return {
        reply: `Pronto! Criei a estrutura real do projeto "${projectName}" no seu computador em ${folderPath} (com as subpastas 01_Briefing, 02_Referencias e 03_Entregas) e já coloquei o projeto ativo na sua esteira de Design.`,
        delegatedTo: ["Produtor de Projetos e Conteúdo"],
        actionsTaken: [
          `Pasta criada no PC: ${folderPath}`,
          `Projeto registrado na esteira de Design`,
        ],
        toolsUsed: ["create_design_project_folder"],
        usedLocalLlm: false,
      };
    }

    // 2b. Confirmar organização de arquivos de um projeto no PC
    if (/(?:confirm[ae]|pode)\s+organizar/i.test(lower)) {
      const nameMatch = text.match(/organizar\s+(?:a\s+pasta\s+)?(?:do\s+projeto\s+)?["“”']?(.+?)["“”']?[.!?]*$/i);
      const query = nameMatch?.[1]?.trim() ?? "";
      const result = this.pcActions.executeOrganizeProject(query);
      if (!result.project) {
        return {
          reply: "Não encontrei essa pasta de projeto para organizar. Me peça 'quais pastas eu tenho no PC' para ver a lista.",
          delegatedTo: ["Produtor de Projetos e Conteúdo"],
          actionsTaken: ["Nenhuma pasta correspondente encontrada"],
          toolsUsed: ["confirm_organize_folder"],
          usedLocalLlm: false,
        };
      }
      if (result.movedCount === 0) {
        return {
          reply: `A pasta "${result.project.name}" já está toda organizada — não havia nenhum arquivo solto para mover.`,
          delegatedTo: ["Produtor de Projetos e Conteúdo"],
          actionsTaken: [`Pasta já organizada: ${result.project.name}`],
          toolsUsed: ["confirm_organize_folder"],
          usedLocalLlm: false,
        };
      }
      return {
        reply: `Feito! Organizei ${result.movedCount} arquivo(s) da pasta "${result.project.name}" sem apagar nada:\n${result.details.join("\n")}`,
        delegatedTo: ["Produtor de Projetos e Conteúdo"],
        actionsTaken: [`${result.movedCount} arquivo(s) organizados em ${result.project.name}`],
        toolsUsed: ["confirm_organize_folder"],
        usedLocalLlm: false,
      };
    }

    // 2c. Prévia de organização de arquivos (sempre pede confirmação antes de mover)
    if (/(?:organiz[ae]|arrum[ae]).*(?:pasta|arquivos|projeto)/i.test(lower)) {
      const nameMatch = text.match(/(?:projeto|pasta)\s+(?:de\s+design\s+)?(?:do|da|de)?\s*["“”']?(.+?)["“”']?[.!?]*$/i);
      const query = nameMatch?.[1]?.trim() ?? "";
      const plan = this.pcActions.planOrganizeProject(query);
      if (!plan.project) {
        return {
          reply: "Não encontrei nenhuma pasta de projeto ainda. Você pode criar uma dizendo: 'cria a pasta do projeto de design Identidade Clínica'.",
          delegatedTo: ["Produtor de Projetos e Conteúdo"],
          actionsTaken: ["Consulta de pastas locais"],
          toolsUsed: ["plan_organize_folder"],
          usedLocalLlm: false,
        };
      }
      if (plan.moves.length === 0) {
        return {
          reply: `A pasta "${plan.project.name}" já está limpinha — nenhum arquivo solto fora de 01_Briefing, 02_Referencias e 03_Entregas.`,
          delegatedTo: ["Produtor de Projetos e Conteúdo"],
          actionsTaken: [`Verificação de organização: ${plan.project.name}`],
          toolsUsed: ["plan_organize_folder"],
          usedLocalLlm: false,
        };
      }
      const preview = plan.moves
        .map((m) => `• ${m.fileName} → ${m.toSubfolder}/`)
        .join("\n");
      return {
        reply: `Encontrei ${plan.moves.length} arquivo(s) solto(s) em "${plan.project.name}". Por segurança, veja o plano antes de eu mover:\n${preview}\n\nSe aprovar, diga: "confirma organizar ${plan.project.name}".`,
        delegatedTo: ["Produtor de Projetos e Conteúdo"],
        actionsTaken: [`Prévia segura gerada (${plan.moves.length} arquivo(s))`],
        toolsUsed: ["plan_organize_folder"],
        usedLocalLlm: false,
      };
    }

    // 2c-1. Abrir projeto no Antigravity
    if (/(?:abr[ae]|carreg[ae]).*(?:no\s+antigravity|no\s+antigravidade)/i.test(lower) && this.workspaceManager) {
      const projMatch = text.match(/(?:projeto|pasta|workspace)\s+(?:do|da|de)?\s*["“”']?(.+?)["“”']?\s+(?:no\s+antigravity|no\s+antigravidade)/i);
      const target = projMatch?.[1]?.trim() || text.replace(/^jen[,:\s-]*/i, "").replace(/(?:abr[ae]|no\s+antigravity|no\s+antigravidade)/gi, "").trim();
      if (target) {
        const opened = this.workspaceManager.openWorkspace(target, "antigravity");
        return {
          reply: `Abri o projeto "${opened.workspace.name}" em ${opened.openedWith} (${opened.path}).`,
          delegatedTo: ["Gestor de Projetos & Antigravity"],
          actionsTaken: [`Projeto aberto em ${opened.openedWith}: ${opened.workspace.name}`],
          toolsUsed: ["open_project_in_antigravity"],
          usedLocalLlm: false,
        };
      }
    }

    // 2c-2. Abrir arquivo local no programa padrão do Windows
    if (/(?:abr[ae]|execut[ae]).*\b(?:arquivo|pdf|documento|planilha|imagem|foto)\b/i.test(lower)) {
      const fileMatch =
        text.match(/["“”']([^"“”']+)["“”']/) ??
        text.match(/(?:arquivo|pdf|documento|planilha|imagem|foto)\s+(?:chamad[ao]\s+|de\s+|do\s+|da\s+)?(.+?)[.!?]*$/i);
      const query = fileMatch?.[1]?.trim();
      if (query) {
        try {
          const opened = this.pcActions.openFileOnPc(query);
          return {
            reply: `Abri o arquivo "${opened.fileName}" no aplicativo padrão do Windows (${opened.openedPath}).`,
            delegatedTo: ["Ações Locais no PC"],
            actionsTaken: [`Arquivo aberto: ${opened.openedPath}`],
            toolsUsed: ["open_file_on_pc"],
            usedLocalLlm: false,
          };
        } catch (err) {
          return {
            reply: err instanceof Error ? err.message : String(err),
            delegatedTo: ["Ações Locais no PC"],
            actionsTaken: ["Falha segura ao abrir arquivo"],
            toolsUsed: ["open_file_on_pc"],
            usedLocalLlm: false,
          };
        }
      }
    }

    // 2d. Abrir pasta real no Explorador de Arquivos do Windows
    if (/(?:abr[ae]|mostr[ae]).*(?:pasta|projetos|explorador)/i.test(lower)) {
      const nameMatch = text.match(/(?:projeto|pasta)\s+(?:de\s+design\s+)?(?:do|da|de|chamado|chamada)?\s*["“”']?(.+?)["“”']?[.!?]*$/i);
      const query =
        nameMatch?.[1] && !/^(?:meus\s+projetos|projetos)$/i.test(nameMatch[1].trim())
          ? nameMatch[1].trim()
          : undefined;
      const opened = this.pcActions.openInExplorer(query);
      return {
        reply: opened.matchedProject
          ? `Abri a pasta do projeto "${opened.matchedProject}" direto no Explorador de Arquivos do Windows!`
          : `Abri sua pasta principal de projetos da Jen no Explorador de Arquivos (${opened.openedPath}).`,
        delegatedTo: ["Secretária de Rotina", "Produtor de Projetos e Conteúdo"],
        actionsTaken: [`Pasta aberta no Windows: ${opened.openedPath}`],
        toolsUsed: ["open_folder_on_pc"],
        usedLocalLlm: false,
      };
    }

    // 2e. Listar pastas reais criadas no computador
    if (/(?:quais|list[ae]|ver|mostr[ae]).*(?:pastas|projetos\s+no\s+pc|meus\s+projetos)/i.test(lower)) {
      const list = this.pcActions.listProjects();
      if (list.length === 0) {
        return {
          reply: "Você ainda não criou nenhuma pasta de projeto comigo. Diga 'cria a pasta do projeto de design Nome do Cliente' que eu monto tudo na hora!",
          delegatedTo: ["Produtor de Projetos e Conteúdo"],
          actionsTaken: ["Listagem de pastas locais"],
          toolsUsed: ["list_project_folders"],
          usedLocalLlm: false,
        };
      }
      const lines = list.map(
        (p) =>
          `• ${p.name} (${p.area})${p.looseFileCount > 0 ? ` — ${p.looseFileCount} arquivo(s) solto(s)` : " — organizada"}`
      );
      return {
        reply: `Encontrei ${list.length} pasta(s) de projeto no seu computador:\n${lines.join("\n")}\n\nVocê pode dizer "abre a pasta <nome>" ou "organiza a pasta <nome>".`,
        delegatedTo: ["Produtor de Projetos e Conteúdo"],
        actionsTaken: [`${list.length} pasta(s) listada(s)`],
        toolsUsed: ["list_project_folders"],
        usedLocalLlm: false,
      };
    }

    // 2f. Procurar onde fica uma pasta ou arquivo no computador (somente leitura, 100% local)
    if (
      /(?:onde\s+(?:fica|est[áa]|est[ãa]o|coloquei|salvei)|procur[ae]|ach[ae]|encontr[ae]|localiz[ae]).*(?:pasta|arquivo|pdf|documento|foto|imagem)/i.test(
        lower
      ) ||
      /(?:pasta|arquivo)\s+(?:chamad[ao]|com\s+nome|de|do|da)?\s+.+\s+no\s+(?:meu\s+)?(?:pc|computador)/i.test(
        lower
      )
    ) {
      const onlyFolders = /\bpasta\b/i.test(lower) && !/\barquivo|pdf|documento\b/i.test(lower);
      const targetMatch =
        text.match(/["“”']([^"“”']+)["“”']/) ??
        text.match(
          /(?:pasta|arquivo|pdf|documento)\s+(?:chamad[ao]\s+|com\s+nome\s+|de\s+|do\s+|da\s+)?([a-zA-ZÀ-ÿ0-9 _-]{2,50}?)(?:\s+no\s+(?:meu\s+)?(?:pc|computador|windows)|\s+aqui|[?!.]*$)/i
        );
      const rawQuery = targetMatch?.[1]
        ?.replace(/\b(?:no\s+meu\s+computador|no\s+computador|no\s+pc|aqui|uma|um|a|o)\b/gi, "")
        .trim();

      if (!rawQuery || rawQuery.length < 2) {
        return {
          reply:
            'Qual o nome exato da pasta ou arquivo que você quer que eu procure no seu PC? (Ex.: "onde fica a pasta Valheim no meu computador?")',
          delegatedTo: ["Secretária de Rotina (Busca Local)"],
          actionsTaken: ["Aguardando nome da pasta/arquivo"],
          toolsUsed: [],
          usedLocalLlm: false,
        };
      }

      const found = this.pcActions.searchOnPc(rawQuery, onlyFolders, 6);
      if (found.length === 0) {
        return {
          reply: `Procurei por "${rawQuery}" na sua Área de Trabalho, Documentos, Downloads, Imagens e nos projetos da Jen, mas não encontrei nada com esse nome (não busco fora dessas pastas por segurança). Quer tentar outro pedaço do nome?`,
          delegatedTo: ["Secretária de Rotina (Busca Local)"],
          actionsTaken: [`Busca local sem resultados: "${rawQuery}"`],
          toolsUsed: ["search_pc"],
          usedLocalLlm: false,
        };
      }

      const lines = found.map(
        (m) => `• [${m.isDirectory ? "Pasta" : "Arquivo"}] ${m.name} -> ${m.fullPath}`
      );
      return {
        reply: `Encontrei ${found.length} resultado(s) no seu computador para "${rawQuery}":\n${lines.join("\n")}`,
        delegatedTo: ["Secretária de Rotina (Busca Local)"],
        actionsTaken: [`Busca local concluída (${found.length} resultado(s))`],
        toolsUsed: ["search_pc"],
        usedLocalLlm: false,
      };
    }

    // 3. Registrar proposta / dinheiro na mesa
    if (/(?:proposta|or[çc]amento|cliente.*r\$|r\$\s*\d+)/i.test(lower)) {
      const valueMatch = lower.match(/r?\$?\s*(\d+(?:[.,]\d+)?)/);
      const value = valueMatch?.[1]
        ? Number.parseFloat(valueMatch[1].replace(",", "."))
        : 0;
      if (value > 0) {
        this.orchestrator.revenue.trackOpportunity(
          {
            compartment: "design",
            clientLabel: "Cliente / Proposta (via chat)",
            description: text,
            valueBrl: value,
            estimatedHours: 10,
            stage: "proposal_sent",
          },
          "local_offline"
        );
        return {
          reply: `Anotado no Radar de Dinheiro na Mesa! Registrei essa proposta de R$ ${value.toFixed(2).replace(".", ",")} no seu cofre criptografado para eu te lembrar de fazer acompanhamento antes de esfriar.`,
          delegatedTo: ["Analista de Retorno Financeiro"],
          actionsTaken: [`Proposta salva: R$ ${value.toFixed(2)}`],
          toolsUsed: ["track_revenue_opportunity"],
          usedLocalLlm: false,
        };
      }
    }

    // 4. Criar pautas / ideias de conteúdo
    if (/(?:pauta|conte[úu]do|reels|carrossel|post\s+sobre|ideias?\s+de\s+v[íi]deo)/i.test(lower)) {
      const formatNames: Record<string, string> = {
        reels_curto: "Reels Curto",
        carrossel_educativo: "Carrossel Educativo",
        bastidor_rapido: "Bastidor Rápido",
      };
      const sparked = this.orchestrator.producer.sparkContentAngles(
        text,
        "local_offline",
        { saveAsDraft: true }
      );
      const formattedAngles = (sparked.data?.angles ?? [])
        .map((a, idx) => {
          const label = formatNames[a.format] ?? a.format;
          const steps = a.outline.map((line) => `• ${line}`).join("\n");
          return `${idx + 1}. ${label}\nGancho: ${a.hook}\n${steps}\nChamada final: ${a.cta}`;
        })
        .join("\n\n");

      return {
        reply: `Pronto! Criei 3 formatos sobre "${sparked.data?.topicSanitized ?? text}" e já salvei na gaveta Presença Digital:\n\n${formattedAngles}`,
        delegatedTo: ["Produtor de Projetos e Conteúdo"],
        actionsTaken: ["3 formatos prontos e salvos em Presença Digital"],
        toolsUsed: ["spark_content_ideas"],
        usedLocalLlm: false,
      };
    }

    // 5. Resumo do dia / relatório executivo da equipe
    if (/(?:resumo|briefing|prioridade|como\s+est[áa]|relat[óo]rio|dinheiro\s+na\s+mesa|equipe)/i.test(lower)) {
      const exec = this.orchestrator.runExecutiveReport("local_offline");
      const d = exec.data;
      const summary = [
        d?.headline ?? "Tudo sob controle.",
        d?.moneyOnTheTable?.summary ?? "",
        d?.financialPulse?.actionAdvice ?? "",
        d?.consistency?.coachingNudge ?? "",
      ]
        .filter(Boolean)
        .join(" ");

      return {
        reply: `Reuni os 4 mini-assistentes agora: ${summary}`,
        delegatedTo: d?.delegatedTo ?? [],
        actionsTaken: ["Relatório executivo consolidado"],
        toolsUsed: ["get_executive_summary"],
        usedLocalLlm: false,
      };
    }

    // 6. Destravar procrastinação
    if (/(?:destrav|procrastin|travei|pregui[çc]a|enrolando|n[ãa]o\s+consigo\s+come[çc]ar)/i.test(lower)) {
      const plan = this.orchestrator.focus.unblockInFiveMinutes(
        text,
        "local_offline"
      );
      return {
        reply: `Vamos vencer essa trava em 5 minutos: ${plan.data?.fiveMinuteStep} — Lembrete: ${plan.data?.antiPerfectionismRule}`,
        delegatedTo: ["Coach Anti-Procrastinação"],
        actionsTaken: ["Micro-passo de 5 minutos gerado"],
        toolsUsed: ["unblock_focus"],
        usedLocalLlm: false,
      };
    }

    // 7. Se houver Ollama local rodando no PC, conversa livre 100% offline com contexto do cofre!
    const execCtx = this.orchestrator.runExecutiveReport("local_offline");
    const ollamaReply = await tryLocalOllamaReply(
      text,
      execCtx.data?.headline ?? "Cofre ativo"
    );
    if (ollamaReply) {
      return {
        reply: ollamaReply,
        delegatedTo: ["Jen Core (IA Local Offline)"],
        actionsTaken: ["Resposta gerada 100% offline via Ollama"],
        toolsUsed: [],
        usedLocalLlm: true,
      };
    }

    // 8. Fallback claro (só salva na gaveta se parecer anotação; nunca joga perguntas soltas na secretária!)
    const looksLikeQuestion =
      /[?]$/.test(text) ||
      /^(?:o\s+que|onde|como|qual|quais|quem|quando|por\s+que|me\s+explica|me\s+diz|voc[êe]\s+sabe)/i.test(
        lower
      );
    if (looksLikeQuestion) {
      return {
        reply:
          "Para eu conversar livremente e responder qualquer pergunta sua como um super assistente, conecte o cérebro híbrido na aba Escudo de Privacidade (chave do Google Gemini ou Ollama offline rodando no PC).",
        delegatedTo: ["Jen Core"],
        actionsTaken: ["Cérebro de IA aguardando ativação"],
        toolsUsed: [],
        usedLocalLlm: false,
      };
    }

    const captured = this.orchestrator.secretary.smartCapture(
      text,
      "local_offline"
    );
    return {
      reply: `Anotei isso de forma criptografada na gaveta "${captured.data?.inferredCompartment ?? "secretaria"}".`,
      delegatedTo: ["Secretária de Rotina"],
      actionsTaken: [
        `Salvo na gaveta ${captured.data?.inferredCompartment ?? "secretaria"}`,
      ],
      toolsUsed: [],
      usedLocalLlm: false,
    };
  }
}
