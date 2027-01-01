import type { ProjectionKind } from "../components/ProjectionStage";
import type { DrawerFilter } from "../types";

export type ModeId = "presence" | "projects" | "agents" | "privacy";

export interface VisualRouteDecision {
  readonly mode: ModeId;
  readonly projectionKind: ProjectionKind;
  readonly selectedDrawer?: DrawerFilter;
  readonly useParsedContentAngles?: boolean;
}

export interface VisualRouteInput {
  readonly userText: string;
  readonly replyText: string;
  readonly delegatedTo?: readonly string[];
  readonly actionsTaken?: readonly string[];
  readonly toolsUsed?: readonly string[];
  readonly hasParsedContentAngles?: boolean;
  readonly hasExistingProjectedAngles?: boolean;
}

const NAV_VERB =
  "(?:abr[ae]|abrir|mostr[ae]|mostrar|(?:lev[ae]|levar|jog[ae]|jogar)\\s+(?:para|pras?|pros?)|(?:vai|v[áa]|ir)\\s+(?:para|pras?|pros?)|(?:troc[ae]|trocar|mud[ae]|mudar)\\s+(?:de\\s+aba\\s+)?(?:para|pras?|pros?)|(?:entr[ae]|entrar|coloc[ae]|colocar)\\s+n[ao]s?|(?:pass[ae]|passar)\\s+(?:para|pras?|pros?))";

const SWITCH_ONLY_VERB =
  "(?:(?:vai|v[áa]|ir)\\s+(?:para|pras?|pros?)|(?:troc[ae]|trocar|mud[ae]|mudar)\\s+(?:de\\s+aba\\s+)?(?:para|pras?|pros?)|(?:entr[ae]|entrar|coloc[ae]|colocar)\\s+n[ao]s?|(?:lev[ae]|levar|jog[ae]|jogar)\\s+(?:para|pras?|pros?))";

const RETURN_TO_CORE_RE =
  /(?:volt[ae]|voltar|retorn[ae]|retornar|vai|v[áa]|ir|troc[ae]|trocar|mud[ae]|mudar|abr[ae]|abrir|mostr[ae]|mostrar|coloc[ae]|colocar|lev[ae]|levar|fic[ae]|fiqu[ae]|ficar)\s+(?:de\s+aba\s+)?(?:para\s+|pras?\s+|pros?\s+|ao\s+|no\s+|na\s+)?(?:o\s+|a\s+)?(?:n[úu]cleo|aba\s+(?:principal|inicial|normal|do\s+n[úu]cleo)|tela\s+(?:principal|inicial|normal|do\s+n[úu]cleo)|in[íi]cio|home|orbe|reator)\b/i;

const CLOSE_TAB_RE =
  /(?:fech[ae]|fechar|sai[ar]?|sair)\s+(?:d?ess[ae]\s+|d?est[ae]\s+|d?a\s+|d?o\s+)?(?:aba|proje[çc][ãa]o|painel|tela|gaveta|gavetas|sigilo)\b/i;

const DRAWERS_EXPLICIT_RE = new RegExp(
  `${NAV_VERB}\\s+(?:(?:a|as|o|os|minha|minhas|meu|meus)\\s+)?(?:(?:aba|tela|painel|se[çc][ãa]o)\\s+(?:de\\s+|da\\s+|das\\s+|do\\s+|dos\\s+)?)?(?:gaveta|gavetas)\\b`,
  "i"
);

const DRAWER_AREA_TAB_RE = new RegExp(
  `${NAV_VERB}\\s+(?:(?:a|as|o|os|minha|minhas|meu|meus)\\s+)?(?:aba|tela|painel|se[çc][ãa]o)\\s+(?:de\\s+|da\\s+|das\\s+|do\\s+|dos\\s+)?(?:projetos|veterin[áa]ria|design|presen[çc]a\\s+digital|secret[áa]ria)\\b`,
  "i"
);

const PROJECTS_EXPLICIT_RE = new RegExp(
  `(?:${SWITCH_ONLY_VERB}\\s+(?:(?:os|meus)\\s+)?projetos\\b|(?:abr[ae]|abrir|mostr[ae]|mostrar)\\s+(?:os|meus)\\s+projetos\\b)`,
  "i"
);

const AGENTS_EXPLICIT_RE = new RegExp(
  `${NAV_VERB}\\s+(?:(?:a|as|o|os|minha|meus)\\s+)?(?:(?:aba|tela|painel|se[çc][ãa]o|f[áa]brica)\\s+(?:de\\s+|da\\s+|dos\\s+|das\\s+)?)?(?:subagentes?|agentes|equipe(?:\\s+de\\s+subagentes)?|especialistas)\\b`,
  "i"
);

const AGENTS_TOOLS = new Set([
  "list_specialists",
  "create_or_update_specialist",
  "run_project_team",
]);

const PRIVACY_EXPLICIT_RE = new RegExp(
  `(?:${NAV_VERB}\\s+(?:(?:a|as|o|os|minha|meu)\\s+)?(?:(?:aba|tela|painel|se[çc][ãa]o)\\s+(?:de\\s+|do\\s+|da\\s+)?)?(?:privacidade|sigilo|escudo(?:\\s+de\\s+privacidade)?|c[ée]rebro|configura[çc][õo]es)\\b|(?:configur[ae]|configurar)\\s+(?:(?:a|o)\\s+)?(?:privacidade|sigilo|escudo|c[ée]rebro|chave(?:\\s+(?:do\\s+gemini|da\\s+api))?|voz\\s+da\\s+jen|modelo\\s+(?:de\\s+voz|do\\s+gemini|da\\s+jen))\\b)`,
  "i"
);

const FOCUS_EXPLICIT_RE = new RegExp(
  `(?:${NAV_VERB}\\s+(?:(?:a|o|meu|minha)\\s+)?(?:(?:aba|tela|painel|modo)\\s+(?:de\\s+|do\\s+)?)?(?:cron[ôo]metro|miss[ãa]o\\s+ativa)\\b|${NAV_VERB}\\s+(?:(?:a|o)\\s+)?(?:aba|tela|painel|modo)\\s+(?:de\\s+|do\\s+)?(?:foco|miss[ãa]o)\\b|${SWITCH_ONLY_VERB}\\s+(?:o\\s+)?foco\\b)`,
  "i"
);

const FINANCE_EXPLICIT_RE = new RegExp(
  `(?:${NAV_VERB}\\s+(?:(?:a|as|o|os|meu|minha)\\s+)?(?:(?:aba|tela|painel|radar)\\s+(?:de\\s+|do\\s+|da\\s+|das\\s+)?)?(?:financeiro|finan[çc]as|dinheiro\\s+na\\s+mesa)\\b|${NAV_VERB}\\s+(?:(?:a|as|o|os|meu|minha)\\s+)?(?:aba|tela|painel|radar)\\s+(?:de\\s+|do\\s+|da\\s+|das\\s+)?(?:propostas|or[çc]amentos|meta\\s+mensal|faturamento)\\b|${SWITCH_ONLY_VERB}\\s+(?:(?:as|os|a|o|minhas|meus)\\s+)?(?:propostas|or[çc]amentos|meta\\s+mensal|faturamento)\\b)`,
  "i"
);

const CONTENT_EXPLICIT_RE = new RegExp(
  `${NAV_VERB}\\s+(?:(?:a|as|o|os)\\s+)?(?:aba|tela|painel)\\s+(?:de\\s+|dos\\s+|das\\s+)?(?:conte[úu]do|roteiros|pautas)\\b`,
  "i"
);

const DELIVERY_EXPLICIT_RE = new RegExp(
  `${NAV_VERB}\\s+(?:(?:a|as|o|os|[úu]ltim[ao])\\s+)?(?:aba|tela|painel)\\s+(?:de\\s+|da\\s+|das\\s+|do\\s+)?(?:proje[çc][ãa]o|entrega|entregas|resultado)\\b`,
  "i"
);

const FINANCE_TOPIC_RE =
  /(?:dinheiro\s+na\s+mesa|proposta|or[çc]amento|meta\s+mensal|faturamento|caixa|financeir)/i;

const FOCUS_TOOLS = new Set([
  "start_focus_mission",
  "pause_or_complete_mission",
  "unblock_focus",
]);

function inferDrawerFromText(text: string): DrawerFilter {
  const lower = text.toLowerCase();
  if (lower.includes("veterin")) return "veterinaria";
  if (lower.includes("design")) return "design";
  if (lower.includes("presen") || lower.includes("presenca_digital")) {
    return "presenca_digital";
  }
  if (lower.includes("secret")) return "secretaria";
  return "all";
}

function inferQueriedDrawerFromActions(
  actionsTaken: readonly string[]
): DrawerFilter | null {
  for (const action of actionsTaken) {
    const match = action.match(
      /^Gaveta\s+(veterinaria|design|presenca_digital|secretaria)\s+consultada/i
    );
    if (match?.[1]) {
      return match[1].toLowerCase() as DrawerFilter;
    }
  }
  return null;
}

/**
 * Decides whether the HUD should switch tabs/projections after a conversation turn.
 *
 * Returns `null` for regular conversation so the user stays on the main Core view
 * (or whichever tab they are currently viewing). Only changes views when:
 *  1. The user explicitly asks to switch tabs / close a projection / return to Core, OR
 *  2. A concrete Jen tool was actually executed in this turn (`toolsUsed.length > 0`).
 */
export function resolveVisualRoute(
  input: VisualRouteInput
): VisualRouteDecision | null {
  const uLower = input.userText.trim().toLowerCase();
  const actionsTaken = input.actionsTaken ?? [];
  const toolsUsed = (input.toolsUsed ?? []).filter(Boolean);

  // 1. Explicit user tab-navigation commands
  if (uLower) {
    if (RETURN_TO_CORE_RE.test(uLower) || CLOSE_TAB_RE.test(uLower)) {
      return { mode: "presence", projectionKind: "none" };
    }

    const mentionsPcFolderOnly =
      /\bpasta\b/i.test(uLower) && !/\b(?:aba|gaveta|gavetas)\b/i.test(uLower);

    if (
      !mentionsPcFolderOnly &&
      (DRAWERS_EXPLICIT_RE.test(uLower) ||
        DRAWER_AREA_TAB_RE.test(uLower) ||
        PROJECTS_EXPLICIT_RE.test(uLower))
    ) {
      return {
        mode: "projects",
        projectionKind: "none",
        selectedDrawer: inferDrawerFromText(uLower),
      };
    }

    if (AGENTS_EXPLICIT_RE.test(uLower)) {
      return { mode: "agents", projectionKind: "none" };
    }

    if (PRIVACY_EXPLICIT_RE.test(uLower)) {
      return { mode: "privacy", projectionKind: "none" };
    }

    if (FOCUS_EXPLICIT_RE.test(uLower)) {
      return { mode: "presence", projectionKind: "focus" };
    }

    if (FINANCE_EXPLICIT_RE.test(uLower)) {
      return { mode: "presence", projectionKind: "finance" };
    }

    if (CONTENT_EXPLICIT_RE.test(uLower)) {
      if (input.hasParsedContentAngles || input.hasExistingProjectedAngles) {
        return {
          mode: "presence",
          projectionKind: "content",
          useParsedContentAngles: Boolean(input.hasParsedContentAngles),
        };
      }
      return {
        mode: "projects",
        projectionKind: "none",
        selectedDrawer: "presenca_digital",
      };
    }

    if (DELIVERY_EXPLICIT_RE.test(uLower)) {
      return { mode: "presence", projectionKind: "delivery" };
    }
  }

  // 2. Plain conversation without executed tools -> stay where the user is
  if (toolsUsed.length === 0) {
    return null;
  }

  // 3. Tool-driven projections (only when a real tool executed)
  if (toolsUsed.some((t) => AGENTS_TOOLS.has(t))) {
    return { mode: "agents", projectionKind: "none" };
  }

  if (toolsUsed.some((t) => FOCUS_TOOLS.has(t))) {
    return { mode: "presence", projectionKind: "focus" };
  }

  if (toolsUsed.includes("track_revenue_opportunity")) {
    return { mode: "presence", projectionKind: "finance" };
  }

  if (toolsUsed.includes("spark_content_ideas")) {
    if (input.hasParsedContentAngles) {
      return {
        mode: "presence",
        projectionKind: "content",
        useParsedContentAngles: true,
      };
    }
    return { mode: "presence", projectionKind: "delivery" };
  }

  if (toolsUsed.includes("list_drawer_items")) {
    const queriedDrawer = inferQueriedDrawerFromActions(actionsTaken);
    if (queriedDrawer) {
      return {
        mode: "projects",
        projectionKind: "none",
        selectedDrawer: queriedDrawer,
      };
    }
    return { mode: "presence", projectionKind: "delivery" };
  }

  if (toolsUsed.includes("get_executive_summary") && FINANCE_TOPIC_RE.test(uLower)) {
    return { mode: "presence", projectionKind: "finance" };
  }

  return { mode: "presence", projectionKind: "delivery" };
}
