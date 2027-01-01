import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type {
  Compartment,
  EgressChannel,
  GatewayResult,
  ItemKind,
  Priority,
  VaultItem,
} from "../types.js";

export interface SmartCaptureResult {
  readonly item: VaultItem;
  readonly inferredCompartment: Compartment;
  readonly inferredKind: ItemKind;
  readonly inferredPriority: Priority;
}

export interface DailyBriefing {
  readonly generatedAt: string;
  readonly channel: EgressChannel;
  readonly topPriorities: readonly VaultItem[];
  readonly inboxCount: number;
  readonly overdueItems: readonly VaultItem[];
  readonly activeProjectsCount: number;
  readonly workloadAlert: string | null;
  readonly privacyNotes: readonly string[];
}

const VET_KEYWORDS = [
  "paciente",
  "tutor",
  "prontuário",
  "prontuario",
  "clínica",
  "clinica",
  "vacina",
  "cirurgia",
  "exame",
  "veterinári",
  "veterinari",
  "crmv",
  "medicação",
  "medicacao",
  "consulta",
];

const DIGITAL_KEYWORDS = [
  "post",
  "reels",
  "reel",
  "carrossel",
  "instagram",
  "tiktok",
  "youtube",
  "roteiro",
  "pauta",
  "conteúdo",
  "conteudo",
  "story",
  "stories",
  "presença digital",
  "presenca digital",
  "vídeo",
  "video",
];

const DESIGN_KEYWORDS = [
  "logo",
  "identidade visual",
  "manual de marca",
  "branding",
  "figma",
  "briefing",
  "layout",
  "tipografia",
  "paleta",
  "design",
  "mockup",
  "arte",
  "banner",
];

const URGENT_KEYWORDS = ["urgente", "hoje", "agora", "imediat", "atrasad"];
const HIGH_KEYWORDS = ["amanhã", "amanha", "prazo", "entrega", "importante", "prioridade"];

function includesAny(text: string, words: readonly string[]): boolean {
  return words.some((word) => text.includes(word));
}

export function inferCompartment(rawText: string): Compartment {
  const lower = rawText.toLowerCase();
  const hasClinicalMarker = includesAny(lower, [
    "paciente",
    "tutor",
    "prontuário",
    "prontuario",
    "crmv",
    "medicação",
    "medicacao",
    "exame",
    "cirurgia",
  ]);
  if (hasClinicalMarker) {
    return "veterinaria";
  }
  if (includesAny(lower, DIGITAL_KEYWORDS)) {
    return "presenca_digital";
  }
  if (includesAny(lower, DESIGN_KEYWORDS)) {
    return "design";
  }
  if (includesAny(lower, VET_KEYWORDS)) {
    return "veterinaria";
  }
  return "secretaria";
}

export function inferKind(rawText: string, compartment: Compartment): ItemKind {
  const lower = rawText.toLowerCase();
  if (
    compartment === "presenca_digital" &&
    includesAny(lower, ["roteiro", "rascunho", "carrossel", "reels", "post"])
  ) {
    return "content_draft";
  }
  if (includesAny(lower, ["ideia", "sacada", "pensar em", "brainstorm"])) {
    return "idea";
  }
  if (includesAny(lower, ["projeto", "briefing", "identidade visual", "lançamento"])) {
    return "project";
  }
  if (
    includesAny(lower, [
      "lembrar",
      "enviar",
      "fazer",
      "pagar",
      "entregar",
      "revisar",
      "marcar",
      "agendar",
      "jogar",
    ])
  ) {
    return "task";
  }
  return "note";
}

export function inferPriority(rawText: string): Priority {
  const lower = rawText.toLowerCase();
  if (includesAny(lower, URGENT_KEYWORDS)) {
    return "urgent";
  }
  if (includesAny(lower, HIGH_KEYWORDS)) {
    return "high";
  }
  return "medium";
}

export function extractShortTitle(rawText: string): string {
  const cleaned = rawText.replace(/\s+/g, " ").trim();
  const firstSentence = cleaned.split(/[.!?\n]/)[0]?.trim() ?? cleaned;
  return firstSentence.length <= 72
    ? firstSentence
    : `${firstSentence.slice(0, 69).trimEnd()}...`;
}

const PRIORITY_WEIGHT: Readonly<Record<Priority, number>> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export class SecretaryEngine {
  private readonly gateway: PrivacyGateway;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
  }

  public smartCapture(
    rawText: string,
    channel: EgressChannel,
    options: {
      readonly compartment?: Compartment | undefined;
      readonly dueDate?: string | null | undefined;
      readonly tags?: readonly string[] | undefined;
    } = {}
  ): GatewayResult<SmartCaptureResult> {
    const compartment = options.compartment ?? inferCompartment(rawText);
    const kind = inferKind(rawText, compartment);
    const priority = inferPriority(rawText);
    const title = extractShortTitle(rawText);

    const saved = this.gateway.captureItem(
      {
        compartment,
        kind,
        title,
        content: rawText,
        priority,
        status: kind === "task" ? "active" : "inbox",
        dueDate: options.dueDate ?? null,
        tags: options.tags ?? [],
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

    return {
      ok: true,
      decision: saved.decision,
      message: `Capturado automaticamente na gaveta "${compartment}" como "${kind}" (prioridade ${priority}).`,
      redactionCount: saved.redactionCount,
      data: {
        item: saved.data,
        inferredCompartment: compartment,
        inferredKind: kind,
        inferredPriority: priority,
      },
    };
  }

  public generateDailyBriefing(
    channel: EgressChannel,
    now: Date = new Date()
  ): GatewayResult<DailyBriefing> {
    const compartmentsToCheck: readonly Compartment[] =
      channel === "local_offline"
        ? ["secretaria", "design", "presenca_digital", "veterinaria"]
        : ["secretaria", "design", "presenca_digital"];

    const collectedItems: VaultItem[] = [];
    const privacyNotes: string[] = [];
    let totalRedactions = 0;

    if (channel === "cloud_mcp") {
      privacyNotes.push(
        "Gaveta de Veterinária está protegida 100% offline e não entra em resumos enviados para a nuvem."
      );
    }

    for (const compartment of compartmentsToCheck) {
      const result = this.gateway.listItems(compartment, channel, { limit: 100 });
      totalRedactions += result.redactionCount;
      if (!result.ok) {
        if (result.decision === "BLOCK_AIR_GAP") {
          return {
            ok: false,
            decision: "BLOCK_AIR_GAP",
            message: result.message,
            redactionCount: 0,
          };
        }
        privacyNotes.push(`Gaveta "${compartment}" omitida: ${result.message}`);
        continue;
      }
      if (result.data) {
        collectedItems.push(...result.data);
      }
    }

    const openItems = collectedItems.filter(
      (item) => item.status !== "done" && item.status !== "archived"
    );

    const sortedPriorities = [...openItems].sort((a, b) => {
      const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (pDiff !== 0) {
        return pDiff;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    const nowIso = now.toISOString();
    const overdueItems = openItems.filter(
      (item) => item.dueDate !== null && item.dueDate < nowIso
    );
    const inboxCount = openItems.filter((item) => item.status === "inbox").length;
    const activeProjectsCount = openItems.filter(
      (item) => item.kind === "project" && item.status === "active"
    ).length;

    const workloadAlert =
      activeProjectsCount >= 5
        ? `Atenção: você tem ${activeProjectsCount} projetos ativos ao mesmo tempo.`
        : null;

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: "Resumo diário gerado com sucesso.",
      redactionCount: totalRedactions,
      data: {
        generatedAt: nowIso,
        channel,
        topPriorities: sortedPriorities.slice(0, 3),
        inboxCount,
        overdueItems,
        activeProjectsCount,
        workloadAlert,
        privacyNotes,
      },
    };
  }
}
