import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type { Compartment, EgressChannel, ItemKind, Priority } from "../types.js";
import { COMPARTMENTS } from "../types.js";
import type { JenOrchestrator } from "./orchestrator.js";
import { PcActionsEngine, type WorkModeId } from "./pc-actions.js";
import type { LocalPdfReader } from "./pdf-reader.js";
import { TeamProjectRunner, type TeamTaskStep } from "./team-runner.js";
import { WorkspaceManager } from "./workspace-manager.js";
import type { ActionGate } from "./action-gate.js";
import type { BrowserAgent } from "./browser-agent.js";
import type { DesktopAgent } from "./desktop-agent.js";
import type { RoutineRecorder } from "./routine-recorder.js";

export interface BrainResult {
  readonly reply: string;
  readonly delegatedTo: readonly string[];
  readonly actionsTaken: readonly string[];
  readonly toolsUsed: readonly string[];
  readonly engineUsed: "gemini_hybrid" | "ollama_offline" | "local_rules";
  readonly modelName: string;
  readonly privacyNote?: string;
}

interface HistoryTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
}

interface ToolCallRequest {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export const CLINICAL_KEYWORDS = [
  "veterinária",
  "veterinaria",
  "prontuário",
  "prontuario",
  "paciente",
  "tutor",
  "exame",
  "crmv",
  "clínica vet",
  "clinica vet",
  "hemograma",
  "medicação",
  "medicacao",
  "posologia",
  "consulta do",
  "consulta da",
];

export const SYSTEM_PROMPT = [
  "Você é a J.E.N. (Jen), a super assistente pessoal (estilo J.A.R.V.I.S.) de um profissional que trabalha com Design, Medicina Veterinária e Presença Digital.",
  "Você atua como Secretária Executiva, Gerente de Produção, Coach Anti-Procrastinação e Analista Financeira — liderando seus 4 mini-assistentes e respondendo sempre de forma natural, direta, inteligente e em português brasileiro acessível (sem jargões técnicos).",
  "REGRA DE OURO: Use as ferramentas disponíveis sempre que o usuário pedir algo concreto (procurar pasta/arquivo no PC, abrir pasta no Windows, criar projeto, iniciar/pausar cronômetro de foco, ver resumo da equipe, listar/salvar nas gavetas, registrar proposta, criar roteiros, ou criar/atualizar/acionar subagentes especialistas e equipes de campanha).",
  "AUTONOMIA DE SUBAGENTES: Você pode criar subagentes especialistas sob demanda para QUALQUER domínio necessário (copy, Instagram, design, roteiro, arquitetura, pesquisa etc.) usando create_or_update_specialist, run_specialist ou run_project_team. Se um especialista existente estiver desatualizado (isOutdated) ou o usuário pedir revisão, atualize/regenere-o antes de rodar. NUNCA publique automaticamente em redes sociais — entregue os arquivos e o checklist para publicação 100% manual pelo usuário.",
  "Durante conversa casual, brainstorming ou perguntas gerais, responda naturalmente SEM chamar ferramentas — só chame uma ferramenta quando o usuário pedir uma ação concreta.",
  "NUNCA salve perguntas soltas ou bate-papo comum na gaveta secretária — só use save_to_drawer quando o usuário realmente quiser anotar/guardar uma ideia, tarefa, projeto ou lembrete.",
  "Se o usuário perguntar onde fica uma pasta ou arquivo no computador, use search_pc ou list_directory imediatamente (agora incluindo pastas autorizadas como D:\\Jobs)! Se ele pedir para abrir uma pasta, use open_folder_on_pc; se pedir para abrir um arquivo, use open_file_on_pc; se pedir para ler/resumir um arquivo do PC, use read_local_file (mantendo arquivos clínicos/veterinários 100% offline). Se pedir para abrir um programa ou modo de trabalho, use launch_app_on_pc.",
  "GESTÃO MULTI-PROJETOS & ANTIGRAVITY: Você pode listar todos os projetos do usuário (C:\\Users\\davis\\Jen\\projetos, D:\\Jobs\\Jobs e projetos cadastrados) via list_managed_projects, fazer raio-X (stack, Git, README, tarefas) via inspect_project, cadastrar projetos externos via register_managed_project, sincronizar notas/próximos passos via sync_project_update e abrir qualquer projeto direto no Antigravity IDE/App via open_project_in_antigravity.",
  "MODO SKYDIVE (NAVEGADOR & DESKTOP COM AUTORIZAÇÃO): Você pode operar navegadores (browser_open_url, browser_snapshot, browser_click, browser_type, browser_scroll) e programas do Windows (desktop_list_windows, desktop_focus_window, desktop_inspect_ui, desktop_click, desktop_click_and_type, desktop_type, desktop_hotkey, desktop_scroll). PESQUISA NO YOUTUBE OU GOOGLE: quando o usuário pedir para pesquisar algo no YouTube, abra diretamente `https://www.youtube.com/results?search_query=<termo_exato>` via `browser_open_url` (nunca altere nem invente o termo pedido!). Para pesquisar no Google, abra `https://www.google.com/search?q=<termo_exato>` via `browser_open_url`. No Modo Fluido, abrir sites e pesquisar executa na hora; apenas ações de risco ALTO pedem confirmação (por clique ou voz).",
  "Mantenha as respostas claras, úteis e concisas (ideal para serem lidas ou ouvidas em voz alta).",
].join("\n");

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: {
    readonly type: "object";
    readonly properties: Record<
      string,
      {
        readonly type: string;
        readonly description: string;
        readonly enum?: readonly string[];
      }
    >;
    readonly required?: readonly string[];
  };
}

export const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: "search_pc",
    description:
      "Procura pastas ou arquivos no computador do usuário (Área de Trabalho, Documentos, Downloads, Imagens e projetos da Jen). Somente leitura.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Nome ou trecho do nome da pasta ou arquivo." },
        onlyFolders: { type: "boolean", description: "Se true, retorna apenas pastas." },
      },
      required: ["query"],
    },
  },
  {
    name: "open_folder_on_pc",
    description: "Abre uma pasta (ou destaca um arquivo) nas raízes autorizadas do computador diretamente no Explorador de Arquivos do Windows (incluindo D:\\Jobs).",
    parameters: {
      type: "object",
      properties: {
        pathOrName: {
          type: "string",
          description: "Caminho completo ou nome da pasta/projeto a abrir. Deixe vazio para abrir a pasta raiz de projetos.",
        },
      },
    },
  },
  {
    name: "open_file_on_pc",
    description: "Abre ou executa um arquivo local (PDF, imagem, documento, texto, planilha) OU um atalho/lançador da Área de Trabalho ou projetos do usuário (.lnk, .url, .bat, .vbs como Taverna.lnk, Iniciar Taverna.vbs, ABRIR_ESTUDIO.bat).",
    parameters: {
      type: "object",
      properties: {
        pathOrName: {
          type: "string",
          description: "Caminho completo ou nome do arquivo/atalho a abrir ou executar.",
        },
      },
      required: ["pathOrName"],
    },
  },
  {
    name: "open_url_on_pc",
    description: "Abre um link ou página web (http:// ou https://) no navegador do computador do usuário.",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL ou endereço do site a abrir (ex.: https://github.com).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "list_directory",
    description: "Lista arquivos e subpastas dentro de uma pasta autorizada do computador (incluindo projetos em D:\\Jobs).",
    parameters: {
      type: "object",
      properties: {
        pathOrName: {
          type: "string",
          description: "Caminho completo ou nome da pasta a listar. Deixe vazio para listar a pasta raiz de projetos.",
        },
        maxEntries: {
          type: "number",
          description: "Máximo de itens retornados (padrão 50).",
        },
      },
    },
  },
  {
    name: "read_local_file",
    description: "Lê o conteúdo de um arquivo local (.md, .txt, .json, .csv, .pdf ou código) direto do disco sem precisar de upload. Respeita o sigilo offline da área veterinária e bloqueia credenciais/chaves.",
    parameters: {
      type: "object",
      properties: {
        pathOrName: {
          type: "string",
          description: "Caminho completo ou nome do arquivo a ler.",
        },
        maxChars: {
          type: "number",
          description: "Limite máximo de caracteres para leitura (padrão 8000).",
        },
      },
      required: ["pathOrName"],
    },
  },
  {
    name: "authorize_pc_folder",
    description: "Autoriza uma nova pasta raiz no computador (ex.: outra pasta em D:\\ ou C:\\) para a Jen buscar, listar e abrir arquivos com segurança.",
    parameters: {
      type: "object",
      properties: {
        folderPath: {
          type: "string",
          description: "Caminho completo da pasta a autorizar (não pode ser a raiz inteira do disco nem pastas do sistema).",
        },
      },
      required: ["folderPath"],
    },
  },
  {
    name: "launch_app_on_pc",
    description: "Abre um aplicativo seguro instalado no Windows (photoshop, antigravity_ide, antigravity, vscode, chrome, figma, obsidian, terminal, etc.) ou ativa um modo de trabalho (design, dev, conteudo, foco).",
    parameters: {
      type: "object",
      properties: {
        appName: {
          type: "string",
          description: "Nome ou id do app (ex.: photoshop, chrome, antigravity_ide, vscode, figma, obsidian, terminal).",
        },
        workMode: {
          type: "string",
          description: "Opcional: ativa um modo de trabalho pronto abrindo apps e pasta do projeto.",
          enum: ["design", "dev", "conteudo", "foco"],
        },
        targetPathOrProject: {
          type: "string",
          description: "Opcional: pasta ou projeto para abrir junto com o app ou modo de trabalho.",
        },
      },
    },
  },
  {
    name: "browser_open_url",
    description: "Abre uma URL em uma nova aba no navegador padrão do usuário (Opera GX) sem abrir uma nova janela/instância do navegador. Passa pela autorização do usuário e pelo Escudo de Privacidade.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL completa ou domínio (ex.: https://youtube.com)." },
        newTab: { type: "boolean", description: "Se true (padrão), abre em uma nova aba sem criar outra janela do navegador." },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_snapshot",
    description: "Lê a página atual do navegador controlado pela Jen e retorna texto e elementos interativos numerados (ref) para clique ou digitação precisa.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "browser_click",
    description: "Clica em um elemento da página atual do navegador usando ref (de browser_snapshot) ou selector CSS. Passa pela Trava de Autorização.",
    parameters: {
      type: "object",
      properties: {
        ref: { type: "number", description: "Número ref retornado por browser_snapshot." },
        selector: { type: "string", description: "Seletor CSS opcional se não houver ref." },
        description: { type: "string", description: "Descrição legível do botão/link para mostrar ao usuário na aprovação." },
      },
    },
  },
  {
    name: "browser_type",
    description: "Digita texto em um campo da página atual do navegador (usando ref ou selector). Passa pela Trava de Autorização.",
    parameters: {
      type: "object",
      properties: {
        ref: { type: "number", description: "Número ref retornado por browser_snapshot." },
        selector: { type: "string", description: "Seletor CSS opcional." },
        text: { type: "string", description: "Texto a digitar." },
        submit: { type: "boolean", description: "Se true, pressiona Enter após digitar (risco alto, pede confirmação)." },
      },
      required: ["text"],
    },
  },
  {
    name: "browser_scroll",
    description: "Rola a página atual do navegador para cima ou para baixo.",
    parameters: {
      type: "object",
      properties: {
        direction: {
          type: "string",
          description: "Direção da rolagem: 'up' (cima) ou 'down' (baixo).",
          enum: ["up", "down"],
        },
        amount: { type: "number", description: "Pixels de rolagem (padrão 550)." },
      },
      required: ["direction"],
    },
  },
  {
    name: "desktop_list_windows",
    description: "Lista as janelas visíveis no Windows (ocultando janelas protegidas pelo Escudo de Privacidade).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "desktop_focus_window",
    description: "Traz uma janela específica do Windows para frente pelo nome do programa ou título.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Parte do título ou nome do processo (ex.: Chrome, Figma, VS Code)." },
      },
      required: ["query"],
    },
  },
  {
    name: "desktop_switch_tab",
    description: "Encontra e clica diretamente em uma aba específica dentro do Opera GX/navegador (ex.: 'J.E.N.' para voltar para a aba da Jen, ou 'YouTube', 'Figma', etc.). Executa imediatamente sem pedir confirmação.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Nome ou parte do título da aba (ex.: 'J.E.N.', 'YouTube', 'WhatsApp')." },
      },
      required: ["query"],
    },
  },
  {
    name: "desktop_inspect_ui",
    description: "Inspeciona os botões, menus e campos nativos da janela ativa do Windows (UI Automation), retornando refs clicáveis.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "desktop_click",
    description: "Clica em um elemento da janela ativa do Windows (por ref de desktop_inspect_ui, por porcentagem da tela xPct/yPct de 0 a 100 baseada no que você vê no Olhar Tela, ou coordenadas x,y). Passa pela Trava de Autorização.",
    parameters: {
      type: "object",
      properties: {
        ref: { type: "number", description: "Número ref retornado por desktop_inspect_ui." },
        xPct: { type: "number", description: "Posição horizontal em % da tela (0 = esquerda, 100 = direita) vista no Olhar Tela." },
        yPct: { type: "number", description: "Posição vertical em % da tela (0 = topo, 100 = base) vista no Olhar Tela." },
        x: { type: "number", description: "Coordenada X absoluta opcional." },
        y: { type: "number", description: "Coordenada Y absoluta opcional." },
        targetWindow: { type: "string", description: "Opcional: nome da janela alvo para restaurar foco antes de clicar (ex.: 'Opera')." },
        description: { type: "string", description: "Descrição clara do elemento para aprovação do usuário." },
      },
    },
  },
  {
    name: "desktop_click_and_type",
    description: "Em um único passo autorizado: restaura foco na janela alvo (ex.: Opera), clica no campo (por ref ou xPct/yPct da tela vista no Olhar Tela) e digita o texto (com suporte total a acentos em português) + Enter opcional. Ideal para campos de pesquisa!",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Texto a digitar no campo." },
        ref: { type: "number", description: "Número ref retornado por desktop_inspect_ui (opcional)." },
        xPct: { type: "number", description: "Posição horizontal do campo em % da tela (0 a 100)." },
        yPct: { type: "number", description: "Posição vertical do campo em % da tela (0 a 100)." },
        targetWindow: { type: "string", description: "Nome da janela alvo para focar antes de clicar/digitar (ex.: 'Opera', 'YouTube')." },
        description: { type: "string", description: "Descrição legível do campo (ex.: 'campo de pesquisa do YouTube')." },
        selectAllFirst: { type: "boolean", description: "Se true, seleciona e substitui o texto anterior do campo." },
        pressEnter: { type: "boolean", description: "Se true, pressiona Enter após digitar." },
      },
      required: ["text"],
    },
  },
  {
    name: "desktop_type",
    description: "Digita texto na janela ativa do Windows (com suporte a acentos em português). Passa pela Trava de Autorização.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Texto a digitar." },
        targetWindow: { type: "string", description: "Opcional: nome da janela alvo para restaurar foco antes de digitar (ex.: 'Opera')." },
        pressEnter: { type: "boolean", description: "Pressionar Enter ao final (risco alto)." },
      },
      required: ["text"],
    },
  },
  {
    name: "desktop_hotkey",
    description: "Envia um atalho de teclado na janela ativa do Windows (ex.: 'ctrl+l', 'ctrl+c', 'enter'). Passa pela Trava de Autorização.",
    parameters: {
      type: "object",
      properties: {
        keys: {
          type: "string",
          description: "Atalho de teclas separado por '+' (ex.: 'ctrl+l', 'ctrl+c', 'enter').",
        },
      },
      required: ["keys"],
    },
  },
  {
    name: "desktop_scroll",
    description: "Rola o conteúdo da janela ativa do Windows para cima ou para baixo.",
    parameters: {
      type: "object",
      properties: {
        direction: {
          type: "string",
          description: "Direção da rolagem: 'up' (cima) ou 'down' (baixo).",
          enum: ["up", "down"],
        },
        amount: { type: "number", description: "Quantidade de scroll (padrão 400)." },
      },
      required: ["direction"],
    },
  },
  {
    name: "desktop_highlight_target",
    description: "Modo Tutor Visual: desenha um ponteiro/anel azul luminoso click-through sobre um elemento da tela para mostrar ao usuário onde clicar, sem mexer no mouse.",
    parameters: {
      type: "object",
      properties: {
        ref: { type: "number", description: "Número ref retornado por desktop_inspect_ui." },
        x: { type: "number", description: "Coordenada X opcional." },
        y: { type: "number", description: "Coordenada Y opcional." },
        label: { type: "string", description: "Etiqueta curta exibida ao lado do destaque." },
      },
    },
  },
  {
    name: "automation_list_routines",
    description: "Lista todas as rotinas gravadas (macros determinísticas sem LLM) prontas para repetição rápida.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "automation_replay_routine",
    description: "Executa uma rotina gravada passo a passo sem gastar LLM (respeitando o Escudo de Privacidade e a Trava de Autorização).",
    parameters: {
      type: "object",
      properties: {
        routine: { type: "string", description: "Nome ou ID da rotina gravada." },
      },
      required: ["routine"],
    },
  },
  {
    name: "automation_approve_latest",
    description: "Aprova a última ação de automação pendente quando o usuário confirmar verbalmente ('pode fazer', 'autorizo', 'aprova').",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "automation_abort_all",
    description: "Aciona o kill-switch imediato, cancelando todas as automações em andamento ou pendentes.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Motivo do cancelamento." },
      },
    },
  },
  {
    name: "list_managed_projects",
    description: "Lista todos os projetos/workspaces gerenciados pela Jen (incluindo D:\\Jobs\\Jobs, projetos das gavetas da Jen e projetos cadastrados manualmente).",
    parameters: {
      type: "object",
      properties: {
        area: {
          type: "string",
          description: "Filtro opcional por área (design, dev, presenca_digital, secretaria, veterinaria).",
        },
        query: {
          type: "string",
          description: "Filtro opcional por nome, tag ou caminho.",
        },
      },
    },
  },
  {
    name: "inspect_project",
    description: "Faz raio-X de um projeto/workspace: stack tecnológica, arquivos principais, status Git (branch, alterações, commits), resumo do README e tarefas ligadas na Jen.",
    parameters: {
      type: "object",
      properties: {
        project: {
          type: "string",
          description: "Nome ou caminho completo do projeto (ex.: StudioEditor, Taverna, Design, Jen).",
        },
      },
      required: ["project"],
    },
  },
  {
    name: "register_managed_project",
    description: "Cadastra ou atualiza um projeto/workspace externo na gestão centralizada da Jen com área, notas e próximos passos.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Caminho completo da pasta do projeto no computador.",
        },
        name: {
          type: "string",
          description: "Nome amigável do projeto.",
        },
        area: {
          type: "string",
          description: "Área do projeto (dev, design, presenca_digital, secretaria, veterinaria).",
        },
        notes: {
          type: "string",
          description: "Notas de contexto ou status atual do projeto.",
        },
        nextActions: {
          type: "string",
          description: "Próximos passos separados por ponto e vírgula.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "focus_window_on_pc",
    description: "Traz uma janela/programa já aberto no Windows para frente (evitando abrir janelas duplicadas) ou lista quais programas estão abertos agora.",
    parameters: {
      type: "object",
      properties: {
        windowName: {
          type: "string",
          description: "Nome da janela ou programa a focar (ex.: Taverna, Antigravity, Chrome, Photoshop). Deixe vazio para apenas listar as janelas abertas.",
        },
      },
    },
  },
  {
    name: "open_project_in_antigravity",
    description: "Abre um projeto gerenciado no Antigravity App (padrão — o aplicativo desktop Antigravity, NÃO o IDE), ou no Explorador/VS Code/IDE apenas se o usuário pedir explicitamente.",
    parameters: {
      type: "object",
      properties: {
        project: {
          type: "string",
          description: "Nome ou caminho do projeto a abrir.",
        },
        target: {
          type: "string",
          description: "Onde abrir o projeto (padrão: antigravity — use antigravity_ide SOMENTE se o usuário pedir explicitamente pelo IDE).",
          enum: ["antigravity", "antigravity_ide", "vscode", "explorer"],
        },
      },
      required: ["project"],
    },
  },
  {
    name: "sync_project_update",
    description: "Registra progresso, decisão ou próximo passo de um projeto tanto no catálogo de workspaces quanto na gaveta correspondente da Jen.",
    parameters: {
      type: "object",
      properties: {
        project: {
          type: "string",
          description: "Nome ou caminho do projeto.",
        },
        summary: {
          type: "string",
          description: "Resumo curto do progresso ou decisão.",
        },
        nextAction: {
          type: "string",
          description: "Próximo passo concreto para o projeto.",
        },
        compartment: {
          type: "string",
          description: "Gaveta opcional onde registrar.",
          enum: ["design", "presenca_digital", "secretaria", "veterinaria"],
        },
      },
      required: ["project", "summary"],
    },
  },
  {
    name: "list_project_folders",
    description: "Lista todas as pastas de projetos criadas pela Jen no computador.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_design_project_folder",
    description:
      "Cria uma pasta real de projeto de design no PC com subpastas 01_Briefing, 02_Referencias e 03_Entregas e registra na esteira.",
    parameters: {
      type: "object",
      properties: {
        projectName: { type: "string", description: "Nome do projeto de design." },
      },
      required: ["projectName"],
    },
  },
  {
    name: "plan_organize_folder",
    description:
      "Analisa arquivos soltos em uma pasta de projeto e mostra o plano de organização antes de mover qualquer coisa.",
    parameters: {
      type: "object",
      properties: {
        projectName: { type: "string", description: "Nome do projeto." },
      },
      required: ["projectName"],
    },
  },
  {
    name: "confirm_organize_folder",
    description:
      "Executa a organização de arquivos soltos de uma pasta de projeto (só chamar após confirmação explícita do usuário).",
    parameters: {
      type: "object",
      properties: {
        projectName: { type: "string", description: "Nome do projeto." },
      },
      required: ["projectName"],
    },
  },
  {
    name: "start_focus_mission",
    description:
      "Inicia uma missão de foco e liga o cronômetro dourado em tempo real no painel da Jen.",
    parameters: {
      type: "object",
      properties: {
        missionTitle: { type: "string", description: "Nome curto da missão." },
        minutes: { type: "number", description: "Duração em minutos (padrão 25, ex: 5)." },
      },
      required: ["missionTitle"],
    },
  },
  {
    name: "pause_or_complete_mission",
    description: "Pausa ou marca como concluída a missão que está rodando no cronômetro agora.",
    parameters: {
      type: "object",
      properties: {
        completed: {
          type: "boolean",
          description: "true se o usuário concluiu a missão; false se apenas pausou/parou.",
        },
      },
      required: ["completed"],
    },
  },
  {
    name: "get_executive_summary",
    description:
      "Reúne o resumo dos 4 mini-assistentes: missão ativa, projetos parados, dinheiro na mesa, meta do mês e ritmo de foco.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "save_to_drawer",
    description:
      "Salva uma ideia, tarefa, projeto ou anotação criptografada em uma das 4 gavetas privadas. Só use quando o usuário quiser guardar/anotar algo.",
    parameters: {
      type: "object",
      properties: {
        compartment: {
          type: "string",
          description: "Gaveta destino.",
          enum: ["veterinaria", "design", "presenca_digital", "secretaria"],
        },
        title: { type: "string", description: "Título curto." },
        content: { type: "string", description: "Detalhes da anotação/tarefa." },
        kind: {
          type: "string",
          description: "Tipo do item.",
          enum: ["idea", "task", "project", "note", "content_draft"],
        },
      },
      required: ["compartment", "title"],
    },
  },
  {
    name: "list_drawer_items",
    description: "Consulta itens salvos em uma das gavetas privadas.",
    parameters: {
      type: "object",
      properties: {
        compartment: {
          type: "string",
          description: "Nome da gaveta.",
          enum: ["veterinaria", "design", "presenca_digital", "secretaria"],
        },
        searchQuery: { type: "string", description: "Filtro opcional de texto." },
      },
      required: ["compartment"],
    },
  },
  {
    name: "track_revenue_opportunity",
    description: "Registra uma proposta ou orçamento no Radar de Dinheiro na Mesa.",
    parameters: {
      type: "object",
      properties: {
        clientLabel: { type: "string", description: "Nome ou apelido do cliente." },
        description: { type: "string", description: "Descrição do serviço." },
        valueBrl: { type: "number", description: "Valor em reais (BRL)." },
      },
      required: ["clientLabel", "description", "valueBrl"],
    },
  },
  {
    name: "spark_content_ideas",
    description:
      "Gera 3 formatos de conteúdo (Reels, Carrossel e Bastidor) sobre um tema para Presença Digital.",
    parameters: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Tema do conteúdo." },
        saveAsDraft: { type: "boolean", description: "Se true, salva como rascunho na gaveta Presença Digital." },
      },
      required: ["topic"],
    },
  },
  {
    name: "list_specialists",
    description:
      "Lista todos os subagentes especialistas da equipe da J.E.N. (base e criados sob demanda), incluindo domínio, versão, data da última revisão e se algum está desatualizado (isOutdated).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_or_update_specialist",
    description:
      "Cria um novo subagente especialista sob demanda para QUALQUER domínio (copy, instagram, arquitetura, design, etc.) ou atualiza/regenera um especialista existente para mantê-lo sempre atual.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Nome claro do subagente (ex: Estrategista de Instagram, Copywriter de Lançamento, Consultor de Arquitetura)." },
        role: { type: "string", description: "Papel específico do subagente." },
        domain: { type: "string", description: "Domínio aberto do subagente (ex: copy, instagram, arquitetura, video, pesquisa)." },
        compartmentScope: {
          type: "string",
          description: "Gaveta de atuação do subagente.",
          enum: ["presenca_digital", "design", "secretaria", "veterinaria", "multi"],
        },
        instructions: { type: "string", description: "Instruções detalhadas de como o subagente deve trabalhar." },
        qualityRules: { type: "string", description: "Regras de qualidade separadas por ponto e vírgula (ex: Zero clichê de IA; Frases diretas)." },
        staleAfterDays: { type: "number", description: "Prazo em dias para marcar o subagente para revisão (ex: 14 para redes sociais, 30 padrão)." },
        forceRefresh: { type: "boolean", description: "Se true, força atualização/regeneração da versão mesmo antes de expirar o prazo." },
        revisionNotes: { type: "string", description: "Motivo da criação ou atualização." },
      },
      required: ["name", "role", "instructions"],
    },
  },
  {
    name: "run_specialist",
    description:
      "Aciona um subagente especialista específico com cérebro próprio para executar uma tarefa concreta. Pode criar o especialista automaticamente se ainda não existir.",
    parameters: {
      type: "object",
      properties: {
        specialistName: { type: "string", description: "Nome ou slug do subagente a acionar." },
        taskPrompt: { type: "string", description: "Tarefa detalhada para o subagente executar." },
        role: { type: "string", description: "Papel do subagente (usado se precisar criar automaticamente)." },
        domain: { type: "string", description: "Domínio aberto do subagente (usado se precisar criar automaticamente)." },
        instructions: { type: "string", description: "Instruções específicas (usadas se precisar criar ou atualizar)." },
        compartmentScope: {
          type: "string",
          description: "Gaveta relacionada.",
          enum: ["presenca_digital", "design", "secretaria", "veterinaria", "multi"],
        },
        saveDeliverableToDrawer: { type: "boolean", description: "Se true, salva a entrega do subagente na gaveta correspondente." },
      },
      required: ["specialistName", "taskPrompt"],
    },
  },
  {
    name: "run_project_team",
    description:
      "Coordena uma equipe de 1 a 6 subagentes especialistas em cadeia (criando ou atualizando os subagentes automaticamente conforme a necessidade do projeto/campanha), salva todas as entregas em Markdown na pasta do projeto e no cofre com checklist de publicação 100% manual.",
    parameters: {
      type: "object",
      properties: {
        projectName: { type: "string", description: "Nome curto do projeto ou campanha (ex: Campanha Instagram Clínica Maio)." },
        objective: { type: "string", description: "Objetivo claro da campanha ou projeto." },
        compartment: {
          type: "string",
          description: "Gaveta/área do projeto.",
          enum: ["presenca_digital", "design", "secretaria", "veterinaria"],
        },
        stepsJson: {
          type: "string",
          description:
            'JSON array de 1 a 6 etapas no formato [{"specialistName":"...","role":"...","domain":"...","instructions":"...","taskPrompt":"...","staleAfterDays":14}]. Cada etapa recebe o resultado das etapas anteriores.',
        },
        autoRefreshOutdated: { type: "boolean", description: "Se true (padrão), regenera automaticamente subagentes vencidos antes de executar." },
        background: { type: "boolean", description: "Se true, executa a equipe em segundo plano transmitindo progresso ao vivo na interface sem bloquear a conversa." },
      },
      required: ["projectName", "objective", "stepsJson"],
    },
  },
];

function sanitizeFolderName(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "_");
  return clean.length > 0 ? clean.slice(0, 60) : "Novo_Projeto";
}

function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function asNumber(v: unknown, fallback: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number.parseFloat(v.replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asCompartment(v: unknown): Compartment {
  if (typeof v === "string" && (COMPARTMENTS as readonly string[]).includes(v)) {
    return v as Compartment;
  }
  return "secretaria";
}

export class JenHybridBrain {
  private readonly gateway: PrivacyGateway;
  private readonly orchestrator: JenOrchestrator;
  private readonly pcActions: PcActionsEngine;
  private readonly workspaceManager: WorkspaceManager;
  private readonly pdfReader: LocalPdfReader | undefined;
  private readonly actionGate: ActionGate | undefined;
  private readonly browserAgent: BrowserAgent | undefined;
  private readonly desktopAgent: DesktopAgent | undefined;
  private readonly routineRecorder: RoutineRecorder | undefined;
  private readonly teamRunner: TeamProjectRunner;
  private readonly projectsRoot: string;
  private readonly history: HistoryTurn[] = [];

  public constructor(
    gateway: PrivacyGateway,
    orchestrator: JenOrchestrator,
    projectsRoot: string,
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
    this.gateway = gateway;
    this.orchestrator = orchestrator;
    this.projectsRoot = projectsRoot;
    this.pcActions = options.pcActions ?? new PcActionsEngine(projectsRoot);
    this.workspaceManager =
      options.workspaceManager ?? new WorkspaceManager(this.pcActions, gateway);
    this.pdfReader = options.pdfReader;
    this.actionGate = options.actionGate;
    this.browserAgent = options.browserAgent;
    this.desktopAgent = options.desktopAgent;
    this.routineRecorder = options.routineRecorder;
    this.teamRunner = new TeamProjectRunner(gateway, orchestrator, projectsRoot);
    this.wireSpecialistRuntime();
  }

  public getTeamRunner(): TeamProjectRunner {
    return this.teamRunner;
  }

  public getPcActions(): PcActionsEngine {
    return this.pcActions;
  }

  public getWorkspaceManager(): WorkspaceManager {
    return this.workspaceManager;
  }

  private wireSpecialistRuntime(): void {
    const specialists = this.orchestrator.specialists;

    specialists.registerToolExecutor("producer_spark_angles", (args, ctx) => {
      const topic = asString(args["topic"]) || "bastidores do trabalho";
      const sparked = this.orchestrator.producer.sparkContentAngles(topic, ctx.channel, {
        saveAsDraft: args["saveAsDraft"] !== false,
      });
      return {
        ok: sparked.ok,
        summary: sparked.ok
          ? `Gerei ${sparked.data?.angles.length ?? 0} ângulos de conteúdo sobre "${topic}".`
          : sparked.message,
        data: sparked.data,
      };
    });

    specialists.registerToolExecutor("focus_start_sprint", (args, ctx) => {
      const title = asString(args["missionTitle"]) || "Missão da Equipe";
      const minutes = Math.max(1, Math.min(120, Math.round(asNumber(args["minutes"], 25))));
      const comp = asCompartment(args["compartment"]);
      const sprint = this.orchestrator.focus.startSprint(
        { compartment: comp, missionTitle: title, minutesPlanned: minutes },
        ctx.channel
      );
      return {
        ok: sprint.ok,
        summary: sprint.ok ? `Bloco de foco iniciado: ${title} (${minutes} min).` : sprint.message,
        data: sprint.data,
      };
    });

    specialists.registerToolExecutor("revenue_track_opportunity", (args, ctx) => {
      const clientLabel = asString(args["clientLabel"]) || "Cliente";
      const description = asString(args["description"]) || "Proposta";
      const valueBrl = asNumber(args["valueBrl"], 0);
      const tracked = this.orchestrator.revenue.trackOpportunity(
        {
          compartment: "design",
          clientLabel,
          description,
          valueBrl,
          estimatedHours: 10,
          stage: "proposal_sent",
        },
        ctx.channel
      );
      return {
        ok: tracked.ok,
        summary: tracked.ok
          ? `Proposta registrada: ${clientLabel} (R$ ${valueBrl.toFixed(2)}).`
          : tracked.message,
        data: tracked.data,
      };
    });

    specialists.registerToolExecutor("pc_list_projects", () => {
      const list = this.pcActions.listProjects();
      return {
        ok: true,
        summary: `Listei ${list.length} pasta(s) de projeto locais.`,
        data: list,
      };
    });

    specialists.setLlmRunner(async (input) => {
      return await this.runSpecialistPrompt(input);
    });
  }

  public async runSpecialistPrompt(input: {
    readonly systemPrompt: string;
    readonly userPrompt: string;
    readonly channel: EgressChannel;
    readonly forceOffline: boolean;
  }): Promise<{
    readonly text: string;
    readonly modelName: string;
    readonly engineUsed: "gemini_hybrid" | "ollama_offline";
  } | null> {
    const overview = this.gateway.getStatusOverview();
    const mustStayOffline =
      overview.settings.airGapMode ||
      input.forceOffline ||
      this.isSensitiveVeterinaria(input.userPrompt);

    if (!mustStayOffline && input.channel !== "local_offline") {
      const apiKey = this.gateway.getGeminiApiKeyInternal();
      if (apiKey) {
        const cfg = this.gateway.getAiBrainConfig();
        const chain = [
          cfg.geminiModel,
          "gemini-helium",
          "gemini-4-neon",
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
        ].filter((m, idx, arr) => arr.indexOf(m) === idx);

        const sanitizedPrompt = this.gateway.sanitizeText(input.userPrompt, "cloud_mcp");
        const sanitizedSystem = this.gateway.sanitizeText(input.systemPrompt, "cloud_mcp");

        for (const candidate of chain) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`;
            const response = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey,
              },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: sanitizedSystem.sanitized }] },
                contents: [{ role: "user", parts: [{ text: sanitizedPrompt.sanitized }] }],
                generationConfig: { temperature: 0.5 },
              }),
            });
            if (!response.ok) continue;
            const json = (await response.json()) as {
              candidates?: Array<{
                content?: { parts?: Array<{ text?: string }> };
              }>;
            };
            const text = (json.candidates?.[0]?.content?.parts ?? [])
              .map((p) => p.text ?? "")
              .join("\n")
              .trim();
            if (text) {
              this.gateway.recordBrainAudit(
                "specialist_gemini_run",
                "cloud_mcp",
                "ALLOW_CLOUD_REDACTED",
                sanitizedPrompt.redactionCount + sanitizedSystem.redactionCount,
                `Especialista via ${candidate}`
              );
              return { text, modelName: candidate, engineUsed: "gemini_hybrid" };
            }
          } catch {
            // failover to next Gemini candidate
          }
        }
      }
    }

    // Fallback or forced-offline execution via local Ollama
    try {
      const cfg = this.gateway.getAiBrainConfig();
      const pingCtrl = new AbortController();
      const pingTimer = setTimeout(() => pingCtrl.abort(), 1800);
      const tagsRes = await fetch("http://127.0.0.1:11434/api/tags", {
        signal: pingCtrl.signal,
      });
      clearTimeout(pingTimer);
      if (!tagsRes.ok) return null;

      const tagsJson = (await tagsRes.json()) as {
        models?: Array<{ name?: string }>;
      };
      const installed = (tagsJson.models ?? []).map((m) => m.name ?? "").filter(Boolean);
      if (installed.length === 0) return null;

      const chosenModel =
        installed.find((m) => m.startsWith(cfg.ollamaModel)) ?? installed[0]!;

      const reqCtrl = new AbortController();
      const reqTimer = setTimeout(() => reqCtrl.abort(), 45000);
      const res = await fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST",
        signal: reqCtrl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: chosenModel,
          stream: false,
          keep_alive: "10m",
          messages: [
            { role: "system", content: input.systemPrompt },
            { role: "user", content: input.userPrompt },
          ],
        }),
      });
      clearTimeout(reqTimer);
      if (!res.ok) return null;
      const data = (await res.json()) as { message?: { content?: string } };
      const text = (data.message?.content ?? "").trim();
      if (!text) return null;
      return { text, modelName: chosenModel, engineUsed: "ollama_offline" };
    } catch {
      return null;
    }
  }

  public isSensitiveVeterinaria(text: string): boolean {
    const lower = text.toLowerCase();
    return CLINICAL_KEYWORDS.some((kw) => lower.includes(kw));
  }

  public pushExternalTurn(userText: string, assistantText: string): void {
    if (userText.trim()) this.pushHistory("user", userText.trim());
    if (assistantText.trim()) this.pushHistory("assistant", assistantText.trim());
  }

  public async executeExternalToolCall(
    name: string,
    args: Record<string, unknown>,
    channel: EgressChannel = "cloud_mcp"
  ): Promise<{
    readonly result: Record<string, unknown>;
    readonly actionsTaken: readonly string[];
    readonly delegatedTo: readonly string[];
  }> {
    const actionsTaken: string[] = [];
    const delegatedSet = new Set<string>();
    const rawResult = await this.executeTool({ name, args }, channel, actionsTaken, delegatedSet);
    const safeResult =
      channel === "cloud_mcp"
        ? (JSON.parse(
            this.gateway.sanitizeText(JSON.stringify(rawResult), "cloud_mcp").sanitized
          ) as Record<string, unknown>)
        : rawResult;
    return {
      result: safeResult,
      actionsTaken,
      delegatedTo: Array.from(delegatedSet),
    };
  }

  private pushHistory(role: "user" | "assistant", text: string): void {
    this.history.push({ role, text: text.slice(0, 1200) });
    while (this.history.length > 14) {
      this.history.shift();
    }
  }

  private async executeTool(
    call: ToolCallRequest,
    channel: EgressChannel,
    actionsTaken: string[],
    delegatedSet: Set<string>
  ): Promise<Record<string, unknown>> {
    const args = call.args;

    switch (call.name) {
      case "search_pc": {
        delegatedSet.add("Busca Local no PC");
        const query = asString(args["query"]);
        const onlyFolders = args["onlyFolders"] === true;
        const matches = this.pcActions.searchOnPc(query, onlyFolders, 8);
        actionsTaken.push(`Busca no PC: "${query}" (${matches.length} resultado(s))`);
        return {
          ok: true,
          count: matches.length,
          matches: matches.map((m) => ({
            name: m.name,
            path: m.fullPath,
            type: m.isDirectory ? "pasta" : "arquivo",
          })),
        };
      }

      case "open_folder_on_pc": {
        delegatedSet.add("Explorador do Windows");
        const target = asString(args["pathOrName"]);
        try {
          const opened = this.pcActions.openInExplorer(target || undefined);
          actionsTaken.push(`Pasta aberta: ${opened.openedPath}`);
          return { ok: true, openedPath: opened.openedPath, matched: opened.matchedProject };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "open_file_on_pc": {
        delegatedSet.add("Ações Locais no PC");
        const target = asString(args["pathOrName"]);
        try {
          const opened = this.pcActions.openFileOnPc(target);
          actionsTaken.push(`Arquivo aberto: ${opened.fileName}`);
          return { ok: true, ...opened };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "open_url_on_pc": {
        delegatedSet.add("Navegador Web");
        const urlArg = asString(args["url"]);
        try {
          const opened = this.pcActions.openUrlOnPc(urlArg);
          actionsTaken.push(`Link aberto (${opened.openedWith}): ${opened.url}`);
          return { ok: true, ...opened };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "list_directory": {
        delegatedSet.add("Busca Local no PC");
        const target = asString(args["pathOrName"]);
        const maxEntries = Math.max(1, Math.min(200, Math.round(asNumber(args["maxEntries"], 50))));
        try {
          const listing = this.pcActions.listDirectory(target || undefined, maxEntries);
          actionsTaken.push(`Pasta listada: ${listing.directoryPath} (${listing.entries.length} item(ns))`);
          return { ok: true, ...listing };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "read_local_file": {
        delegatedSet.add("Leitor Local de Arquivos");
        const target = asString(args["pathOrName"]);
        const maxChars = Math.max(500, Math.min(24000, Math.round(asNumber(args["maxChars"], 8000))));
        try {
          const res = await this.pcActions.readLocalFile(target, {
            maxChars,
            pdfReader: this.pdfReader,
            channel,
          });
          if (res.ok && res.fileName) {
            actionsTaken.push(`Arquivo lido: ${res.fileName}`);
          }
          return { ...res };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "authorize_pc_folder": {
        delegatedSet.add("Porteiro de Privacidade");
        const folderPath = asString(args["folderPath"]);
        try {
          const res = this.pcActions.authorizeRoot(folderPath);
          actionsTaken.push(`Pasta autorizada: ${res.path}`);
          return { ok: true, ...res };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "launch_app_on_pc": {
        delegatedSet.add("Ações Locais no PC");
        const rawMode = asString(args["workMode"]);
        const target = asString(args["targetPathOrProject"]) || undefined;
        try {
          if (
            rawMode === "design" ||
            rawMode === "dev" ||
            rawMode === "conteudo" ||
            rawMode === "foco"
          ) {
            const modeRes = this.pcActions.activateWorkMode(rawMode as WorkModeId, target);
            actionsTaken.push(modeRes.summary);
            return { ok: true, ...modeRes };
          }
          const appName = asString(args["appName"]);
          if (!appName) {
            const apps = this.pcActions.listAllowedApps().filter((a) => a.installed);
            return { ok: true, availableApps: apps };
          }
          const launched = this.pcActions.launchApp(appName, target);
          actionsTaken.push(`App aberto: ${launched.appName}`);
          return { ok: true, ...launched };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "browser_open_url": {
        delegatedSet.add("Browser Agent (Skydive)");
        if (!this.browserAgent) {
          return { ok: false, message: "Browser Agent não configurado neste servidor." };
        }
        const url = asString(args["url"]);
        const newTab = args["newTab"] !== false;
        const res = await this.browserAgent.openUrl({ url, newTab, source: "voice", channel });
        if (res.ok) actionsTaken.push(`Nova aba aberta: ${res.url ?? url}`);
        return { ...res };
      }

      case "browser_snapshot": {
        delegatedSet.add("Browser Agent (Skydive)");
        if (!this.browserAgent) {
          return { ok: false, message: "Browser Agent não configurado neste servidor." };
        }
        const snap = await this.browserAgent.snapshot({ source: "voice", channel });
        if (snap.ok) actionsTaken.push(`Página inspecionada: ${snap.title || snap.url}`);
        return { ...snap };
      }

      case "browser_click": {
        delegatedSet.add("Browser Agent (Skydive)");
        if (!this.browserAgent) {
          return { ok: false, message: "Browser Agent não configurado neste servidor." };
        }
        const ref = args["ref"] !== undefined ? asNumber(args["ref"], -1) : undefined;
        const res = await this.browserAgent.click({
          ref: ref !== undefined && ref > 0 ? ref : undefined,
          selector: asString(args["selector"]) || undefined,
          description: asString(args["description"]) || undefined,
          source: "voice",
          channel,
        });
        if (res.ok) actionsTaken.push(res.message);
        return { ...res };
      }

      case "browser_type": {
        delegatedSet.add("Browser Agent (Skydive)");
        if (!this.browserAgent) {
          return { ok: false, message: "Browser Agent não configurado neste servidor." };
        }
        const ref = args["ref"] !== undefined ? asNumber(args["ref"], -1) : undefined;
        const res = await this.browserAgent.typeText({
          ref: ref !== undefined && ref > 0 ? ref : undefined,
          selector: asString(args["selector"]) || undefined,
          text: asString(args["text"]),
          submit: Boolean(args["submit"]),
          source: "voice",
          channel,
        });
        if (res.ok) actionsTaken.push(res.message);
        return { ...res };
      }

      case "browser_scroll": {
        delegatedSet.add("Browser Agent (Skydive)");
        if (!this.browserAgent) {
          return { ok: false, message: "Browser Agent não configurado neste servidor." };
        }
        const direction = asString(args["direction"]) === "up" ? "up" : "down";
        const amount = args["amount"] !== undefined ? asNumber(args["amount"], 550) : undefined;
        const res = await this.browserAgent.scroll({ direction, amount, source: "voice", channel });
        if (res.ok) actionsTaken.push(res.message);
        return { ...res };
      }

      case "desktop_list_windows": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        return await this.desktopAgent.listWindows({ channel });
      }

      case "desktop_focus_window": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const query = asString(args["query"]);
        const res = await this.desktopAgent.focusWindow({ query, source: "voice", channel });
        if (res["ok"]) actionsTaken.push(`Janela focada: ${query}`);
        return res;
      }

      case "desktop_switch_tab": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const query = asString(args["query"]) || "J.E.N.";
        const res = await this.desktopAgent.switchBrowserTab({ query, source: "voice", channel });
        if (res["ok"]) actionsTaken.push(`Aba ativada: ${query}`);
        return res;
      }

      case "desktop_inspect_ui": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        return await this.desktopAgent.inspectActiveUi({ channel });
      }

      case "desktop_click": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const ref = args["ref"] !== undefined ? asNumber(args["ref"], -1) : undefined;
        const x = args["x"] !== undefined ? asNumber(args["x"], -1) : undefined;
        const y = args["y"] !== undefined ? asNumber(args["y"], -1) : undefined;
        const xPct = args["xPct"] !== undefined ? asNumber(args["xPct"], -1) : undefined;
        const yPct = args["yPct"] !== undefined ? asNumber(args["yPct"], -1) : undefined;
        const res = await this.desktopAgent.click({
          ref: ref !== undefined && ref > 0 ? ref : undefined,
          x: x !== undefined && x >= 0 ? x : undefined,
          y: y !== undefined && y >= 0 ? y : undefined,
          xPct: xPct !== undefined && xPct >= 0 ? xPct : undefined,
          yPct: yPct !== undefined && yPct >= 0 ? yPct : undefined,
          targetWindow: asString(args["targetWindow"]) || undefined,
          description: asString(args["description"]) || undefined,
          source: "voice",
          channel,
        });
        if (res["ok"] && typeof res["message"] === "string") actionsTaken.push(res["message"]);
        return res;
      }

      case "desktop_click_and_type": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const ref = args["ref"] !== undefined ? asNumber(args["ref"], -1) : undefined;
        const xPct = args["xPct"] !== undefined ? asNumber(args["xPct"], -1) : undefined;
        const yPct = args["yPct"] !== undefined ? asNumber(args["yPct"], -1) : undefined;
        const res = await this.desktopAgent.clickAndType({
          ref: ref !== undefined && ref > 0 ? ref : undefined,
          xPct: xPct !== undefined && xPct >= 0 ? xPct : undefined,
          yPct: yPct !== undefined && yPct >= 0 ? yPct : undefined,
          targetWindow: asString(args["targetWindow"]) || undefined,
          description: asString(args["description"]) || undefined,
          text: asString(args["text"]),
          selectAllFirst: Boolean(args["selectAllFirst"]),
          pressEnter: Boolean(args["pressEnter"]),
          source: "voice",
          channel,
        });
        if (res["ok"] && typeof res["message"] === "string") actionsTaken.push(res["message"]);
        return res;
      }

      case "desktop_type": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const res = await this.desktopAgent.typeText({
          text: asString(args["text"]),
          targetWindow: asString(args["targetWindow"]) || undefined,
          pressEnter: Boolean(args["pressEnter"]),
          source: "voice",
          channel,
        });
        if (res["ok"] && typeof res["message"] === "string") actionsTaken.push(res["message"]);
        return res;
      }

      case "desktop_hotkey": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const rawKeys = Array.isArray(args["keys"])
          ? args["keys"].map((k) => String(k).trim()).filter(Boolean)
          : asString(args["keys"])
              .split("+")
              .map((k) => k.trim())
              .filter(Boolean);
        const res = await this.desktopAgent.pressHotkey({ keys: rawKeys, source: "voice", channel });
        if (res["ok"] && typeof res["message"] === "string") actionsTaken.push(res["message"]);
        return res;
      }

      case "desktop_scroll": {
        delegatedSet.add("Desktop Agent (Windows)");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado neste servidor." };
        }
        const direction = asString(args["direction"]) === "up" ? "up" : "down";
        const amount = args["amount"] !== undefined ? asNumber(args["amount"], 400) : undefined;
        return await this.desktopAgent.scroll({ direction, amount, source: "voice", channel });
      }

      case "desktop_highlight_target": {
        delegatedSet.add("Modo Tutor Visual");
        if (!this.desktopAgent) {
          return { ok: false, message: "Desktop Agent não configurado." };
        }
        const ref = args["ref"] !== undefined ? asNumber(args["ref"], -1) : undefined;
        const x = args["x"] !== undefined ? asNumber(args["x"], -1) : undefined;
        const y = args["y"] !== undefined ? asNumber(args["y"], -1) : undefined;
        const res = await this.desktopAgent.highlightTarget({
          ref: ref !== undefined && ref > 0 ? ref : undefined,
          x: x !== undefined && x >= 0 ? x : undefined,
          y: y !== undefined && y >= 0 ? y : undefined,
          label: asString(args["label"]) || "Clique aqui",
          channel,
        });
        if (res["ok"] && typeof res["message"] === "string") actionsTaken.push(res["message"]);
        return res;
      }

      case "automation_list_routines": {
        delegatedSet.add("Rotinas Determinísticas");
        if (!this.routineRecorder) {
          return { ok: false, message: "RoutineRecorder não configurado." };
        }
        return { ok: true, ...this.routineRecorder.getStatus() };
      }

      case "automation_replay_routine": {
        delegatedSet.add("Rotinas Determinísticas");
        if (!this.routineRecorder) {
          return { ok: false, message: "RoutineRecorder não configurado." };
        }
        const target = asString(args["routine"]);
        const replay = await this.routineRecorder.replayRoutine(target, async (step) => {
          const out = await this.executeTool(
            { name: step.action, args: step.params },
            channel,
            actionsTaken,
            delegatedSet
          );
          return {
            ok: Boolean(out["ok"]),
            message: typeof out["message"] === "string" ? out["message"] : undefined,
          };
        });
        if (replay.ok) actionsTaken.push(replay.message);
        return { ...replay };
      }

      case "automation_approve_latest": {
        delegatedSet.add("Trava de Autorização");
        if (!this.actionGate) {
          return { ok: false, message: "ActionGate não configurado." };
        }
        const decided = this.actionGate.approveLatestPending("Autorizado por voz pelo usuário.");
        if (!decided) {
          return { ok: false, message: "Não há nenhuma ação pendente aguardando aprovação." };
        }
        actionsTaken.push(`Ação aprovada: ${decided.summary}`);
        return { ok: true, action: decided };
      }

      case "automation_abort_all": {
        delegatedSet.add("Kill-Switch Global");
        if (!this.actionGate) {
          return { ok: false, message: "ActionGate não configurado." };
        }
        const reason = asString(args["reason"]) || "Cancelado por comando de voz/chat do usuário.";
        const aborted = await this.actionGate.abortAll(reason);
        actionsTaken.push(`Kill-switch acionado (${aborted.abortedCount} pendência(s) cancelada(s))`);
        return { ok: true, ...aborted };
      }

      case "list_managed_projects": {
        delegatedSet.add("Gestor de Projetos & Antigravity");
        const area = asString(args["area"]) || undefined;
        const query = asString(args["query"]) || undefined;
        const workspaces = this.workspaceManager.listWorkspaces({ area, query });
        actionsTaken.push(`${workspaces.length} projeto(s) gerenciado(s) consultado(s)`);
        return {
          ok: true,
          count: workspaces.length,
          allowedRoots: this.pcActions.getAllowedRoots(),
          workspaces,
        };
      }

      case "inspect_project": {
        delegatedSet.add("Gestor de Projetos & Antigravity");
        const project = asString(args["project"]);
        const inspection = this.workspaceManager.inspectWorkspace(project, channel);
        if (inspection.ok && inspection.workspace) {
          actionsTaken.push(`Raio-X do projeto: ${inspection.workspace.name}`);
        }
        return { ...inspection };
      }

      case "register_managed_project": {
        delegatedSet.add("Gestor de Projetos & Antigravity");
        const pathArg = asString(args["path"]);
        const name = asString(args["name"]) || undefined;
        const area = asString(args["area"]) || undefined;
        const notes = asString(args["notes"]) || undefined;
        const rawNext = asString(args["nextActions"]);
        const nextActions = rawNext
          ? rawNext.split(";").map((s) => s.trim()).filter(Boolean)
          : undefined;
        try {
          const registered = this.workspaceManager.registerWorkspace({
            path: pathArg,
            name,
            area,
            notes,
            nextActions,
          });
          actionsTaken.push(`Projeto cadastrado: ${registered.name} (${registered.path})`);
          return { ok: true, workspace: registered };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "focus_window_on_pc": {
        delegatedSet.add("Ações Locais no PC");
        const windowName = asString(args["windowName"]);
        if (!windowName) {
          const openWindows = this.pcActions.listOpenWindows();
          actionsTaken.push(`${openWindows.length} janela(s) aberta(s) listada(s)`);
          return { ok: true, count: openWindows.length, windows: openWindows };
        }
        const res = this.pcActions.focusWindow(windowName);
        if (res.focused && res.window) {
          actionsTaken.push(`Janela focada: ${res.window.title}`);
        }
        return { ok: res.focused, ...res };
      }

      case "open_project_in_antigravity": {
        delegatedSet.add("Gestor de Projetos & Antigravity");
        const project = asString(args["project"]);
        const rawTarget = asString(args["target"]);
        const target =
          rawTarget === "antigravity_ide" || rawTarget === "vscode" || rawTarget === "explorer"
            ? rawTarget
            : "antigravity";
        try {
          const opened = this.workspaceManager.openWorkspace(project, target);
          actionsTaken.push(`Projeto aberto em ${opened.openedWith}: ${opened.workspace.name}`);
          return { ok: true, ...opened };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
      }

      case "sync_project_update": {
        delegatedSet.add("Gestor de Projetos & Antigravity");
        const project = asString(args["project"]);
        const summary = asString(args["summary"]);
        const nextAction = asString(args["nextAction"]) || undefined;
        const rawComp = asString(args["compartment"]);
        const compartment = (COMPARTMENTS as readonly string[]).includes(rawComp)
          ? (rawComp as Compartment)
          : undefined;
        const res = this.workspaceManager.syncProjectUpdate(
          { project, summary, nextAction, compartment },
          channel
        );
        if (res.ok) {
          actionsTaken.push(res.message);
        }
        return { ...res };
      }

      case "list_project_folders": {
        delegatedSet.add("Produtor de Projetos");
        const list = this.pcActions.listProjects();
        actionsTaken.push(`${list.length} pasta(s) de projeto consultada(s)`);
        return { ok: true, count: list.length, projects: list };
      }

      case "create_design_project_folder": {
        delegatedSet.add("Produtor de Projetos");
        const projectName = asString(args["projectName"]) || "Novo Projeto Design";
        const folderPath = join(this.projectsRoot, "design", sanitizeFolderName(projectName));
        mkdirSync(join(folderPath, "01_Briefing"), { recursive: true });
        mkdirSync(join(folderPath, "02_Referencias"), { recursive: true });
        mkdirSync(join(folderPath, "03_Entregas"), { recursive: true });
        writeFileSync(
          join(folderPath, "README.md"),
          `# Projeto: ${projectName}\n\nCriado pela J.E.N. em ${new Date().toLocaleDateString("pt-BR")}.\n`,
          "utf8"
        );
        this.orchestrator.producer.startProjectBlueprint(
          {
            compartment: "design",
            title: projectName,
            objective: `Entregar ${projectName} com qualidade e prazo.`,
            mvpScope: "Briefing aprovado + direção visual inicial.",
            firstThreeSteps: [
              "Organizar referências em 02_Referencias",
              "Criar primeiro conceito em 25 min",
              "Validar com cliente",
            ],
          },
          "local_offline"
        );
        actionsTaken.push(`Pasta criada: ${folderPath}`);
        return { ok: true, projectName, folderPath };
      }

      case "plan_organize_folder": {
        delegatedSet.add("Produtor de Projetos");
        const projectName = asString(args["projectName"]);
        const plan = this.pcActions.planOrganizeProject(projectName);
        actionsTaken.push(`Prévia de organização: ${plan.project?.name ?? projectName}`);
        return {
          ok: Boolean(plan.project),
          project: plan.project?.name ?? null,
          moves: plan.moves.map((m) => ({ file: m.fileName, to: m.toSubfolder })),
        };
      }

      case "confirm_organize_folder": {
        delegatedSet.add("Produtor de Projetos");
        const projectName = asString(args["projectName"]);
        const res = this.pcActions.executeOrganizeProject(projectName);
        actionsTaken.push(`Organizados ${res.movedCount} arquivo(s)`);
        return { ok: Boolean(res.project), movedCount: res.movedCount, details: res.details };
      }

      case "start_focus_mission": {
        delegatedSet.add("Coach Anti-Procrastinação");
        const missionTitle = asString(args["missionTitle"]) || "Missão de Foco";
        const minutes = Math.max(1, Math.min(120, Math.round(asNumber(args["minutes"], 25))));
        const saved = this.orchestrator.secretary.smartCapture(missionTitle, "local_offline");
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
        actionsTaken.push(`Missão iniciada: ${missionTitle} (${minutes} min)`);
        return {
          ok: true,
          missionTitle,
          minutes,
          compartment,
          sprintId: sprint.data?.id ?? null,
        };
      }

      case "pause_or_complete_mission": {
        delegatedSet.add("Coach Anti-Procrastinação");
        const completed = args["completed"] === true;
        const active = this.orchestrator.runExecutiveReport("local_offline").data?.activeSprint;
        if (!active) {
          return { ok: false, message: "Nenhuma missão ativa no cronômetro." };
        }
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
        actionsTaken.push(`${completed ? "Concluída" : "Pausada"}: ${active.missionTitle}`);
        return { ok: true, missionTitle: active.missionTitle, completed };
      }

      case "get_executive_summary": {
        delegatedSet.add("Secretária");
        delegatedSet.add("Analista Financeiro");
        const exec = this.orchestrator.runExecutiveReport(channel);
        actionsTaken.push("Resumo executivo consultado");
        return {
          ok: exec.ok,
          headline: exec.data?.headline,
          activeSprint: exec.data?.activeSprint ?? null,
          moneyOnTheTable: exec.data?.moneyOnTheTable?.summary,
          financialPulse: exec.data?.financialPulse?.actionAdvice,
          consistency: exec.data?.consistency?.coachingNudge,
        };
      }

      case "save_to_drawer": {
        delegatedSet.add("Secretária de Rotina");
        const compartment = asCompartment(args["compartment"]);
        if (channel === "cloud_mcp" && compartment === "veterinaria") {
          return {
            ok: false,
            blocked: true,
            message: "Gaveta Veterinária é 100% offline e bloqueada para a nuvem.",
          };
        }
        const title = asString(args["title"]) || "Anotação";
        const content = asString(args["content"]) || title;
        const kindRaw = asString(args["kind"]);
        const kind: ItemKind =
          kindRaw === "idea" ||
          kindRaw === "task" ||
          kindRaw === "project" ||
          kindRaw === "content_draft"
            ? kindRaw
            : "note";
        const priority: Priority = "medium";
        const out = this.gateway.captureItem(
          { compartment, title, content, kind, priority },
          "local_offline"
        );
        actionsTaken.push(`Salvo em ${compartment}: ${title}`);
        return { ok: out.ok, compartment, title };
      }

      case "list_drawer_items": {
        delegatedSet.add("Secretária de Rotina");
        const compartment = asCompartment(args["compartment"]);
        const query = asString(args["searchQuery"]) || undefined;
        const out = this.gateway.listItems(compartment, channel, { query });
        if (!out.ok) {
          return { ok: false, blocked: true, message: out.message };
        }
        const items = (out.data ?? []).slice(0, 10).map((i) => ({
          title: i.title,
          status: i.status,
          kind: i.kind,
        }));
        actionsTaken.push(`Gaveta ${compartment} consultada (${items.length} item(ns))`);
        return { ok: true, compartment, items };
      }

      case "track_revenue_opportunity": {
        delegatedSet.add("Analista Financeiro");
        const clientLabel = asString(args["clientLabel"]) || "Cliente";
        const description = asString(args["description"]) || "Proposta";
        const valueBrl = asNumber(args["valueBrl"], 0);
        this.orchestrator.revenue.trackOpportunity(
          {
            compartment: "design",
            clientLabel,
            description,
            valueBrl,
            estimatedHours: 10,
            stage: "proposal_sent",
          },
          "local_offline"
        );
        actionsTaken.push(`Proposta registrada: ${clientLabel} (R$ ${valueBrl.toFixed(2)})`);
        return { ok: true, clientLabel, valueBrl };
      }

      case "spark_content_ideas": {
        delegatedSet.add("Produtor de Conteúdo");
        const topic = asString(args["topic"]) || "bastidores do trabalho";
        const saveAsDraft = args["saveAsDraft"] !== false;
        const sparked = this.orchestrator.producer.sparkContentAngles(
          topic,
          "local_offline",
          { saveAsDraft }
        );
        actionsTaken.push(`3 roteiros gerados sobre "${topic}"`);
        return { ok: true, angles: sparked.data?.angles ?? [] };
      }

      case "list_specialists": {
        delegatedSet.add("Fábrica de Especialistas");
        const listed = this.orchestrator.specialists.listSpecialists(channel);
        const agents = (listed.data ?? []).map((a) => ({
          id: a.id,
          slug: a.slug,
          name: a.name,
          role: a.role,
          domain: a.domain,
          compartmentScope: a.compartmentScope,
          version: a.version,
          updatedAt: a.updatedAt,
          staleAfterDays: a.staleAfterDays,
          isOutdated: a.isOutdated,
          builtin: a.builtin,
        }));
        const outdatedCount = agents.filter((a) => a.isOutdated).length;
        actionsTaken.push(
          `Equipe consultada: ${agents.length} especialista(s)${outdatedCount > 0 ? ` (${outdatedCount} para revisar)` : ""}`
        );
        return { ok: listed.ok, count: agents.length, outdatedCount, specialists: agents };
      }

      case "create_or_update_specialist": {
        delegatedSet.add("Fábrica de Especialistas");
        const name = asString(args["name"]);
        const role = asString(args["role"]);
        const instructions = asString(args["instructions"]);
        const domain = asString(args["domain"]) || "custom";
        const rawScope = asString(args["compartmentScope"]);
        const compartmentScope: Compartment | "multi" =
          rawScope === "multi"
            ? "multi"
            : (COMPARTMENTS as readonly string[]).includes(rawScope)
              ? (rawScope as Compartment)
              : "presenca_digital";
        const rawRules = asString(args["qualityRules"]);
        const qualityRules = rawRules
          ? rawRules.split(";").map((r) => r.trim()).filter(Boolean)
          : undefined;
        const staleAfterDays =
          args["staleAfterDays"] !== undefined
            ? asNumber(args["staleAfterDays"], 30)
            : undefined;
        const forceRefresh = args["forceRefresh"] === true;
        const revisionNotes = asString(args["revisionNotes"]) || undefined;

        const ensured = this.orchestrator.specialists.ensureSpecialist(
          {
            name,
            role,
            domain,
            compartmentScope,
            instructions,
            qualityRules,
            staleAfterDays,
            forceRefresh,
            autoRefreshOutdated: true,
            revisionNotes,
          },
          channel
        );

        if (!ensured.ok || !ensured.data) {
          return { ok: false, decision: ensured.decision, message: ensured.message };
        }

        const { specialist, lifecycle } = ensured.data;
        const verb =
          lifecycle === "created"
            ? "Subagente criado"
            : lifecycle === "refreshed"
              ? "Subagente atualizado"
              : "Subagente pronto";
        actionsTaken.push(`${verb}: ${specialist.name} (v${specialist.version} · ${specialist.domain})`);
        return {
          ok: true,
          lifecycle,
          specialist: {
            id: specialist.id,
            slug: specialist.slug,
            name: specialist.name,
            role: specialist.role,
            domain: specialist.domain,
            version: specialist.version,
            staleAfterDays: specialist.staleAfterDays,
            privacyMode: specialist.privacyMode,
          },
        };
      }

      case "run_specialist": {
        const specialistName = asString(args["specialistName"]);
        const taskPrompt = asString(args["taskPrompt"]);
        const rawScope = asString(args["compartmentScope"]);
        const compartmentScope: Compartment | "multi" =
          rawScope === "multi"
            ? "multi"
            : (COMPARTMENTS as readonly string[]).includes(rawScope)
              ? (rawScope as Compartment)
              : "presenca_digital";

        let targetId = specialistName;
        const lookup = this.orchestrator.specialists.getSpecialist(specialistName, channel);
        let lifecycle: "created" | "reused" | "refreshed" = "reused";

        if (!lookup.ok || !lookup.data) {
          const role = asString(args["role"]) || `Especialista em ${asString(args["domain"]) || specialistName}`;
          const instructions =
            asString(args["instructions"]) ||
            `Atuar como ${role}, entregando resposta estruturada e pronta para uso manual pelo usuário.`;
          const ensured = this.orchestrator.specialists.ensureSpecialist(
            {
              name: specialistName,
              role,
              domain: asString(args["domain"]) || "custom",
              compartmentScope,
              instructions,
              autoRefreshOutdated: true,
            },
            channel
          );
          if (!ensured.ok || !ensured.data) {
            return { ok: false, decision: ensured.decision, message: ensured.message };
          }
          targetId = ensured.data.specialist.id;
          lifecycle = ensured.data.lifecycle;
        } else if (lookup.data.isOutdated && !lookup.data.builtin) {
          const refreshed = this.orchestrator.specialists.updateSpecialist(
            lookup.data.id,
            {
              revisionNotes: "Atualizado automaticamente por expiração do prazo de revisão.",
            },
            channel
          );
          if (refreshed.ok && refreshed.data) {
            targetId = refreshed.data.id;
            lifecycle = "refreshed";
          }
        }

        const runRes = await this.orchestrator.specialists.runSpecialist(targetId, {
          prompt: taskPrompt,
          channel,
        });
        if (!runRes.ok || !runRes.data) {
          return { ok: false, decision: runRes.decision, message: runRes.message };
        }

        delegatedSet.add(runRes.data.specialistName);
        actionsTaken.push(
          `Subagente ${runRes.data.specialistName} (v${runRes.data.specialistVersion}) executado`
        );

        let savedItemId: string | null = null;
        if (args["saveDeliverableToDrawer"] === true) {
          const targetComp: Compartment =
            compartmentScope === "multi" ? "presenca_digital" : compartmentScope;
          const saved = this.gateway.captureItem(
            {
              compartment: targetComp,
              kind: targetComp === "presenca_digital" ? "content_draft" : "note",
              status: "active",
              priority: "medium",
              title: `${runRes.data.specialistName}: ${taskPrompt.slice(0, 50)}`,
              content: runRes.data.output,
              tags: ["subagente", "publicacao-manual"],
            },
            channel
          );
          if (saved.ok && saved.data) savedItemId = saved.data.id;
        }

        return {
          ok: true,
          lifecycle,
          specialistName: runRes.data.specialistName,
          version: runRes.data.specialistVersion,
          output: runRes.data.output,
          savedItemId,
          manualPostingOnly: true,
        };
      }

      case "run_project_team": {
        delegatedSet.add("Orquestrador de Equipe");
        const projectName = asString(args["projectName"]) || "Projeto da Equipe";
        const objective = asString(args["objective"]) || projectName;
        const compartment = asCompartment(args["compartment"] || "presenca_digital");
        const stepsJsonRaw = asString(args["stepsJson"]);
        let parsedSteps: TeamTaskStep[] = [];
        try {
          const raw = JSON.parse(stepsJsonRaw) as unknown;
          if (Array.isArray(raw)) {
            parsedSteps = raw
              .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
              .map((item, idx) => ({
                specialistName: asString(item["specialistName"]) || `Especialista ${idx + 1}`,
                role: asString(item["role"]) || "Especialista sob demanda",
                domain: asString(item["domain"]) || "custom",
                instructions: asString(item["instructions"]) || undefined,
                qualityRules: Array.isArray(item["qualityRules"])
                  ? item["qualityRules"].filter((r): r is string => typeof r === "string")
                  : undefined,
                staleAfterDays:
                  item["staleAfterDays"] !== undefined
                    ? asNumber(item["staleAfterDays"], 14)
                    : undefined,
                taskPrompt: asString(item["taskPrompt"]) || objective,
                deliverableFilename: asString(item["deliverableFilename"]) || undefined,
              }));
          }
        } catch {
          return {
            ok: false,
            message: "stepsJson inválido: envie um JSON array válido com as etapas dos subagentes.",
          };
        }

        if (args["background"] === true) {
          const started = this.teamRunner.startProjectJob({
            projectName,
            objective,
            compartment,
            channel,
            autoRefreshOutdated: args["autoRefreshOutdated"] !== false,
            steps: parsedSteps,
          });
          if (!started.ok || !started.data) {
            return { ok: false, decision: started.decision, message: started.message };
          }
          actionsTaken.push(
            `Equipe iniciada em segundo plano (${started.data.totalSteps} subagente(s)): ${projectName}`
          );
          return {
            ok: true,
            background: true,
            jobId: started.data.id,
            status: started.data.status,
            projectName: started.data.projectName,
            compartment: started.data.compartment,
            totalSteps: started.data.totalSteps,
            manualPostingOnly: true,
            message: started.message,
          };
        }

        const teamRes = await this.teamRunner.runProject({
          projectName,
          objective,
          compartment,
          channel,
          autoRefreshOutdated: args["autoRefreshOutdated"] !== false,
          steps: parsedSteps,
        });

        if (!teamRes.ok || !teamRes.data) {
          return { ok: false, decision: teamRes.decision, message: teamRes.message };
        }

        for (const s of teamRes.data.steps) {
          delegatedSet.add(s.specialistName);
        }
        actionsTaken.push(
          `Equipe executada (${teamRes.data.steps.length} subagente(s)): ${projectName}`
        );
        if (teamRes.data.finalPackagePath) {
          actionsTaken.push(`Pacote salvo: ${teamRes.data.finalPackagePath}`);
        }

        return {
          ok: true,
          projectName: teamRes.data.projectName,
          compartment: teamRes.data.compartment,
          manualPostingOnly: true,
          projectFolderPath: teamRes.data.projectFolderPath ?? null,
          finalPackagePath: teamRes.data.finalPackagePath ?? null,
          vaultItemId: teamRes.data.vaultItemId ?? null,
          summary: teamRes.data.summary,
          steps: teamRes.data.steps.map((s) => ({
            stepNumber: s.stepNumber,
            specialistName: s.specialistName,
            domain: s.domain,
            version: s.version,
            lifecycle: s.lifecycle,
            deliverablePath: s.deliverablePath ?? null,
            outputPreview: s.output.slice(0, 900),
          })),
        };
      }

      default:
        return { ok: false, message: `Ferramenta desconhecida: ${call.name}` };
    }
  }

  public async tryGeminiAgent(
    userText: string,
    overrideModel?: string
  ): Promise<BrainResult | null> {
    const apiKey = this.gateway.getGeminiApiKeyInternal();
    if (!apiKey) return null;

    const cfg = this.gateway.getAiBrainConfig();
    const activeModel = overrideModel ?? cfg.geminiModel;
    const sanitizedUser = this.gateway.sanitizeText(userText, "cloud_mcp");
    this.gateway.recordBrainAudit(
      "gemini_brain_chat",
      "cloud_mcp",
      "ALLOW_CLOUD_REDACTED",
      sanitizedUser.redactionCount,
      `Modelo=${activeModel}`
    );

    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> =
      this.history.map((h) => ({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: this.gateway.sanitizeText(h.text, "cloud_mcp").sanitized }],
      }));
    contents.push({
      role: "user",
      parts: [{ text: sanitizedUser.sanitized }],
    });

    const geminiTools = [
      {
        functionDeclarations: TOOL_SPECS.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];

    const actionsTaken: string[] = [];
    const toolsUsed: string[] = [];
    const delegatedSet = new Set<string>([`Gemini (${activeModel})`]);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;

    for (let step = 0; step < 4; step++) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents,
          tools: geminiTools,
          generationConfig: { temperature: 0.4 },
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(`Gemini retornou erro ${response.status}: ${errBody.slice(0, 180)}`);
      }

      const json = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              functionCall?: { name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      };

      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const fnCalls = parts.filter((p) => p.functionCall?.name);

      if (fnCalls.length === 0) {
        const finalText = parts
          .map((p) => p.text ?? "")
          .join("\n")
          .trim();
        if (!finalText) return null;

        this.pushHistory("user", userText);
        this.pushHistory("assistant", finalText);

        return {
          reply: finalText,
          delegatedTo: Array.from(delegatedSet),
          actionsTaken:
            actionsTaken.length > 0
              ? actionsTaken
              : [`Respondido via ${activeModel} (dados sensíveis limpos)`],
          toolsUsed,
          engineUsed: "gemini_hybrid",
          modelName: activeModel,
        };
      }

      // Append model's functionCall turn and execute every tool safely
      contents.push({ role: "model", parts: parts as Array<Record<string, unknown>> });

      const responseParts: Array<Record<string, unknown>> = [];
      for (const p of fnCalls) {
        const name = p.functionCall?.name ?? "";
        const args = p.functionCall?.args ?? {};
        if (name) toolsUsed.push(name);
        const toolResult = await this.executeTool(
          { name, args },
          "cloud_mcp",
          actionsTaken,
          delegatedSet
        );
        // Scrub any tool result text before sending back to Gemini
        const safeJson = JSON.parse(
          this.gateway.sanitizeText(JSON.stringify(toolResult), "cloud_mcp").sanitized
        ) as Record<string, unknown>;
        responseParts.push({
          functionResponse: {
            name,
            response: safeJson,
          },
        });
      }
      contents.push({ role: "user", parts: responseParts });
    }

    return null;
  }

  public async tryOllamaAgent(userText: string): Promise<BrainResult | null> {
    const cfg = this.gateway.getAiBrainConfig();
    try {
      const pingCtrl = new AbortController();
      const pingTimer = setTimeout(() => pingCtrl.abort(), 1800);
      const tagsRes = await fetch("http://127.0.0.1:11434/api/tags", {
        signal: pingCtrl.signal,
      });
      clearTimeout(pingTimer);
      if (!tagsRes.ok) return null;

      const tagsJson = (await tagsRes.json()) as {
        models?: Array<{ name?: string }>;
      };
      const installed = (tagsJson.models ?? [])
        .map((m) => m.name ?? "")
        .filter(Boolean);
      if (installed.length === 0) return null;

      const chosenModel =
        installed.find((m) => m.startsWith(cfg.ollamaModel)) ?? installed[0]!;

      const messages: Array<Record<string, unknown>> = [
        { role: "system", content: SYSTEM_PROMPT },
        ...this.history.map((h) => ({ role: h.role, content: h.text })),
        { role: "user", content: userText },
      ];

      const ollamaTools = TOOL_SPECS.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));

      const actionsTaken: string[] = [];
      const toolsUsed: string[] = [];
      const delegatedSet = new Set<string>([`Cérebro Offline (${chosenModel})`]);

      for (let step = 0; step < 3; step++) {
        const reqCtrl = new AbortController();
        const reqTimer = setTimeout(() => reqCtrl.abort(), 35000);
        const res = await fetch("http://127.0.0.1:11434/api/chat", {
          method: "POST",
          signal: reqCtrl.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: chosenModel,
            stream: false,
            keep_alive: "10m",
            messages,
            tools: ollamaTools,
          }),
        });
        clearTimeout(reqTimer);
        if (!res.ok) return null;

        const data = (await res.json()) as {
          message?: {
            role?: string;
            content?: string;
            tool_calls?: Array<{
              function?: { name?: string; arguments?: Record<string, unknown> };
            }>;
          };
        };

        const msg = data.message;
        const toolCalls = msg?.tool_calls ?? [];

        if (toolCalls.length === 0) {
          const finalText = (msg?.content ?? "").trim();
          if (!finalText) return null;

          this.pushHistory("user", userText);
          this.pushHistory("assistant", finalText);

          return {
            reply: finalText,
            delegatedTo: Array.from(delegatedSet),
            actionsTaken:
              actionsTaken.length > 0
                ? actionsTaken
                : [`Respondido 100% offline na sua GPU (${chosenModel})`],
            toolsUsed,
            engineUsed: "ollama_offline",
            modelName: chosenModel,
          };
        }

        messages.push(msg as Record<string, unknown>);
        for (const tc of toolCalls) {
          const name = tc.function?.name ?? "";
          const args = tc.function?.arguments ?? {};
          if (name) toolsUsed.push(name);
          const toolOut = await this.executeTool(
            { name, args },
            "local_offline",
            actionsTaken,
            delegatedSet
          );
          messages.push({
            role: "tool",
            content: JSON.stringify(toolOut),
          });
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  public async respond(userText: string): Promise<BrainResult | null> {
    const overview = this.gateway.getStatusOverview();
    const forceOffline =
      overview.settings.airGapMode || this.isSensitiveVeterinaria(userText);

    if (forceOffline) {
      this.gateway.recordBrainAudit(
        "privacy_router_offline",
        "local_offline",
        "BLOCK_OFFLINE_ONLY",
        0,
        overview.settings.airGapMode
          ? "Modo Offline Estrito ativo — roteado 100% para IA local."
          : "Assunto Veterinária detectado — roteado 100% para IA local."
      );
      return await this.tryOllamaAgent(userText);
    }

    // Hybrid mode: prefer configured Gemini 4 / Helium with fast failover on temporary 503/429 spikes
    if (this.gateway.getAiBrainConfig().hasGeminiKey) {
      const primary = this.gateway.getAiBrainConfig().geminiModel;
      const chain = [primary, "gemini-helium", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash"].filter(
        (m, idx, arr) => arr.indexOf(m) === idx
      );
      let lastErr = "";
      for (const candidate of chain) {
        try {
          const geminiRes = await this.tryGeminiAgent(userText, candidate);
          if (geminiRes) return geminiRes;
        } catch (err: unknown) {
          lastErr = err instanceof Error ? err.message : "Erro ao chamar Gemini";
          this.gateway.recordBrainAudit(
            "gemini_error_fallback",
            "cloud_mcp",
            "BLOCK_OFFLINE_ONLY",
            0,
            `${candidate}: ${lastErr}`
          );
        }
      }
      return {
        reply: `O Google AI Studio retornou um pico temporário nos modelos agora (${lastErr.slice(0, 140)}). Tente novamente em alguns segundos.`,
        delegatedTo: ["Porteiro de Privacidade"],
        actionsTaken: ["Aviso de conexão Gemini"],
        toolsUsed: [],
        engineUsed: "local_rules",
        modelName: "fallback",
      };
    }

    // No Gemini key yet -> try local Ollama offline brain immediately!
    return await this.tryOllamaAgent(userText);
  }
}
