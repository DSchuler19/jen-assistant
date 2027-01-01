import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type {
  Compartment,
  EgressChannel,
  GatewayResult,
  Priority,
  VaultItem,
} from "../types.js";

export interface StalledProjectAlert {
  readonly item: VaultItem;
  readonly daysIdle: number;
  readonly suggestion: string;
}

export interface ContentAngle {
  readonly format: "reels_curto" | "carrossel_educativo" | "bastidor_rapido";
  readonly hook: string;
  readonly outline: readonly string[];
  readonly cta: string;
}

export interface ContentSparkResult {
  readonly topicSanitized: string;
  readonly angles: readonly ContentAngle[];
  readonly savedDraft?: VaultItem | undefined;
}

export interface ProductionBoard {
  readonly workloadHealth: "saudavel" | "atencao" | "sobrecarregado";
  readonly advice: string;
  readonly columns: {
    readonly ideias: readonly VaultItem[];
    readonly em_producao: readonly VaultItem[];
    readonly aguardando: readonly VaultItem[];
    readonly entregues: readonly VaultItem[];
  };
  readonly omittedCompartments: readonly string[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const FORMAT_LABELS: Record<ContentAngle["format"], string> = {
  reels_curto: "Reels Curto",
  carrossel_educativo: "Carrossel Educativo",
  bastidor_rapido: "Bastidor Rápido",
};

export function truncateAtWord(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxLen * 0.55) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\-–—]+$/, "").trim()}…`;
}

export function cleanContentTopic(raw: string): string {
  let cleaned = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^jen[,:\s-]*/i, "")
    .replace(
      /^(?:oi|ol[áa]|por\s+favor|ei)[,:\s-]*/i,
      ""
    )
    .replace(
      /^(?:eu\s+)?(?:preciso|quero|queria|gostaria|pode|poderia|consegue)\s+(?:que\s+voc[êe]\s+)?(?:fa[çc]a|fazer|fizesse|cri[ae]|criar|mont[ae]|montar|ger[ae]|gerar|me\s+ajude\s+a\s+(?:fazer|criar|montar))\s+(?:um|uma|uns|umas|o|a)?\s*/i,
      ""
    )
    .replace(
      /^(?:cri[ae]|ger[ae]|faz|fa[çc]a|mont[ae])\s+(?:pautas?|ideias?|roteiros?|conte[úu]dos?|reels|posts?)\s*(?:sobre|de|para|pra)?\s*/i,
      ""
    )
    .replace(/\b(?:pra\s+mim|para\s+mim)\b[,.\s]*/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;-]+|[\s,.;-]+$/g, "")
    .trim();

  if (!cleaned) {
    cleaned = raw.replace(/\s+/g, " ").trim();
  }
  if (!cleaned) return "Bastidores do trabalho";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export class ProducerEngine {
  private readonly gateway: PrivacyGateway;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
  }

  public detectStalledProjects(
    channel: EgressChannel,
    staleDays = 5,
    now: Date = new Date()
  ): GatewayResult<readonly StalledProjectAlert[]> {
    const compartments: readonly Compartment[] =
      channel === "local_offline"
        ? ["design", "presenca_digital", "secretaria", "veterinaria"]
        : ["design", "presenca_digital", "secretaria"];

    const alerts: StalledProjectAlert[] = [];
    let totalRedactions = 0;

    for (const compartment of compartments) {
      const listed = this.gateway.listItems(compartment, channel, { limit: 100 });
      totalRedactions += listed.redactionCount;
      if (!listed.ok) {
        if (listed.decision === "BLOCK_AIR_GAP") {
          return {
            ok: false,
            decision: "BLOCK_AIR_GAP",
            message: listed.message,
            redactionCount: 0,
          };
        }
        continue;
      }

      for (const item of listed.data ?? []) {
        if (item.status !== "active" && item.status !== "waiting") {
          continue;
        }
        const updatedMs = Date.parse(item.updatedAt);
        if (Number.isNaN(updatedMs)) {
          continue;
        }
        const daysIdle = Math.floor((now.getTime() - updatedMs) / MS_PER_DAY);
        if (daysIdle >= staleDays) {
          const suggestion =
            daysIdle >= staleDays * 2
              ? "Parado há bastante tempo: decida hoje entre 15 minutos de ação ou arquivar sem culpa."
              : "Defina um único passo pequeno hoje para devolver ritmo.";
          alerts.push({ item, daysIdle, suggestion });
        }
      }
    }

    alerts.sort((a, b) => b.daysIdle - a.daysIdle);

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message:
        alerts.length > 0
          ? `${alerts.length} item(ns) parado(s) há ${staleDays} dia(s) ou mais.`
          : `Nenhum projeto parado há ${staleDays} dia(s) ou mais.`,
      redactionCount: totalRedactions,
      data: alerts,
    };
  }

  public sparkContentAngles(
    rawTopic: string,
    channel: EgressChannel,
    options: { readonly saveAsDraft?: boolean | undefined } = {}
  ): GatewayResult<ContentSparkResult> {
    const cleaned = this.gateway.sanitizeText(rawTopic, channel);
    const topic = cleanContentTopic(cleaned.sanitized);
    const topicLower =
      topic.length > 1 ? topic.charAt(0).toLowerCase() + topic.slice(1) : topic;

    const angles: readonly ContentAngle[] = [
      {
        format: "reels_curto",
        hook: `Quase todo mundo erra nisso quando o assunto é ${topicLower}.`,
        outline: [
          "0-5s: Mostrar o erro comum direto ao ponto.",
          `5-25s: Explicar o porquê com exemplo prático sobre ${topicLower}.`,
          "25-40s: Dar uma regra prática para aplicar hoje.",
        ],
        cta: "Salva esse vídeo e me conta nos comentários qual dúvida você ainda tem.",
      },
      {
        format: "carrossel_educativo",
        hook: `Guia direto ao ponto: o que ninguém te conta sobre ${topicLower}`,
        outline: [
          "Slide 1: Capa forte com promessa clara.",
          "Slides 2-4: Os 3 erros mais comuns e como corrigir.",
          "Slide 5: Checklist rápido de aplicação.",
          "Slide 6: Resumo + convite para conversar.",
        ],
        cta: "Envia para alguém que precisa ver isso hoje.",
      },
      {
        format: "bastidor_rapido",
        hook: `Bastidor real de hoje: uma sacada prática sobre ${topicLower}`,
        outline: [
          "Contexto 100% anonimizado (sem expor clientes ou pacientes).",
          "Qual problema apareceu e qual decisão destravou o resultado.",
          "Lição prática para o dia a dia.",
        ],
        cta: "Quer que eu aprofunde esse tema no próximo post? Responde aqui.",
      },
    ];

    let savedDraft: VaultItem | undefined;
    let totalRedactions = cleaned.redactionCount;

    if (options.saveAsDraft) {
      const contentBody = angles
        .map(
          (angle) =>
            `${FORMAT_LABELS[angle.format]}\nGancho: ${angle.hook}\nRoteiro:\n• ${angle.outline.join("\n• ")}\nChamada final: ${angle.cta}`
        )
        .join("\n\n");

      const saveResult = this.gateway.captureItem(
        {
          compartment: "presenca_digital",
          kind: "content_draft",
          title: `Pauta: ${truncateAtWord(topic, 58)}`,
          content: contentBody,
          status: "inbox",
          priority: "medium",
          tags: ["pauta", "presenca_digital"],
        },
        channel
      );

      totalRedactions += saveResult.redactionCount;
      if (!saveResult.ok) {
        return {
          ok: false,
          decision: saveResult.decision,
          message: saveResult.message,
          redactionCount: totalRedactions,
        };
      }
      savedDraft = saveResult.data;
    }

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: savedDraft
        ? "3 formatos de conteúdo gerados e salvos em Presença Digital."
        : "3 formatos de conteúdo gerados com privacidade.",
      redactionCount: totalRedactions,
      data: {
        topicSanitized: topic,
        angles,
        savedDraft,
      },
    };
  }

  public startProjectBlueprint(
    input: {
      readonly compartment: Compartment;
      readonly title: string;
      readonly objective: string;
      readonly mvpScope: string;
      readonly firstThreeSteps: readonly [string, string, string];
      readonly priority?: Priority | undefined;
      readonly dueDate?: string | null | undefined;
      readonly existingIdeaId?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<VaultItem> {
    const formattedBlueprint = [
      `Objetivo: ${input.objective.trim()}`,
      `Primeira versão entregável (MVP): ${input.mvpScope.trim()}`,
      "Primeiros 3 passos:",
      `1. ${input.firstThreeSteps[0].trim()}`,
      `2. ${input.firstThreeSteps[1].trim()}`,
      `3. ${input.firstThreeSteps[2].trim()}`,
    ].join("\n");

    if (input.existingIdeaId) {
      return this.gateway.updateItem(
        {
          id: input.existingIdeaId,
          status: "active",
          priority: input.priority ?? "high",
          title: input.title,
          content: formattedBlueprint,
          dueDate: input.dueDate ?? null,
        },
        channel
      );
    }

    return this.gateway.captureItem(
      {
        compartment: input.compartment,
        kind: "project",
        status: "active",
        priority: input.priority ?? "high",
        title: input.title,
        content: formattedBlueprint,
        dueDate: input.dueDate ?? null,
        tags: ["projeto", "esteira"],
      },
      channel
    );
  }

  public getProductionBoard(
    channel: EgressChannel,
    compartmentFilter?: Compartment
  ): GatewayResult<ProductionBoard> {
    const targets: readonly Compartment[] = compartmentFilter
      ? [compartmentFilter]
      : channel === "local_offline"
        ? ["design", "presenca_digital", "secretaria", "veterinaria"]
        : ["design", "presenca_digital", "secretaria"];

    const ideias: VaultItem[] = [];
    const em_producao: VaultItem[] = [];
    const aguardando: VaultItem[] = [];
    const entregues: VaultItem[] = [];
    const omittedCompartments: string[] = [];
    let totalRedactions = 0;

    for (const compartment of targets) {
      const listed = this.gateway.listItems(compartment, channel, { limit: 100 });
      totalRedactions += listed.redactionCount;
      if (!listed.ok) {
        if (listed.decision === "BLOCK_AIR_GAP") {
          return {
            ok: false,
            decision: "BLOCK_AIR_GAP",
            message: listed.message,
            redactionCount: 0,
          };
        }
        omittedCompartments.push(`${compartment} (${listed.decision})`);
        continue;
      }

      for (const item of listed.data ?? []) {
        if (item.status === "inbox") ideias.push(item);
        else if (item.status === "active") em_producao.push(item);
        else if (item.status === "waiting") aguardando.push(item);
        else if (item.status === "done") entregues.push(item);
      }
    }

    const activeCount = em_producao.length;
    const workloadHealth: ProductionBoard["workloadHealth"] =
      activeCount >= 6
        ? "sobrecarregado"
        : activeCount >= 4
          ? "atencao"
          : "saudavel";

    const advice =
      workloadHealth === "sobrecarregado"
        ? `Você tem ${activeCount} itens em produção ao mesmo tempo. Feche ou pause alguns antes de abrir coisa nova.`
        : workloadHealth === "atencao"
          ? `Carga moderada (${activeCount} em produção). Foque em concluir pelo menos 1 antes de puxar novas ideias.`
          : `Ritmo saudável (${activeCount} em produção). Bom espaço para avançar e criar.`;

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: "Painel de produção montado.",
      redactionCount: totalRedactions,
      data: {
        workloadHealth,
        advice,
        columns: { ideias, em_producao, aguardando, entregues },
        omittedCompartments,
      },
    };
  }
}
