import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type {
  Compartment,
  EgressChannel,
  FocusSprint,
  GatewayResult,
  Priority,
  VaultItem,
} from "../types.js";

export interface UnblockPlan {
  readonly missionTitle: string;
  readonly fiveMinuteStep: string;
  readonly focusSprintMinutes: number;
  readonly antiPerfectionismRule: string;
}

export interface OneMissionRecommendation {
  readonly mission: VaultItem | null;
  readonly reason: string;
  readonly plan: UnblockPlan;
}

export interface ConsistencyReport {
  readonly streakDays: number;
  readonly completedSprintsLast7Days: number;
  readonly totalMinutesLast7Days: number;
  readonly topBlockerPattern: string | null;
  readonly coachingNudge: string;
}

const PRIORITY_SCORE: Readonly<Record<Priority, number>> = {
  urgent: 40,
  high: 30,
  medium: 20,
  low: 10,
};

function buildFiveMinuteStep(title: string, blocker?: string): UnblockPlan {
  const lower = `${title} ${blocker ?? ""}`.toLowerCase();

  if (
    lower.includes("gravar") ||
    lower.includes("reels") ||
    lower.includes("vídeo") ||
    lower.includes("video")
  ) {
    return {
      missionTitle: title,
      fiveMinuteStep:
        "Escreva só 3 tópicos no papel e grave um áudio ou vídeo de teste de 20 segundos — sem iluminação perfeita e sem editar.",
      focusSprintMinutes: 20,
      antiPerfectionismRule:
        "Feito e natural conecta mais do que um vídeo perfeito que nunca sai do rascunho.",
    };
  }

  if (
    lower.includes("proposta") ||
    lower.includes("orçamento") ||
    lower.includes("orcamento") ||
    lower.includes("cliente")
  ) {
    return {
      missionTitle: title,
      fiveMinuteStep:
        "Escreva apenas 3 linhas: o que você vai entregar, o prazo e o valor — e revise em seguida.",
      focusSprintMinutes: 15,
      antiPerfectionismRule:
        "Proposta enviada hoje vale mais do que proposta linda enviada depois que o cliente esfriou.",
    };
  }

  if (
    lower.includes("logo") ||
    lower.includes("design") ||
    lower.includes("identidade") ||
    lower.includes("arte")
  ) {
    return {
      missionTitle: title,
      fiveMinuteStep:
        "Abra o arquivo agora e monte só um rascunho rápido de 3 referências ou 1 estrutura base — sem ajustar detalhe fino ainda.",
      focusSprintMinutes: 25,
      antiPerfectionismRule:
        "Primeiro construa o esqueleto; polimento visual só entra nos últimos 20%.",
    };
  }

  return {
    missionTitle: title,
    fiveMinuteStep: `Comece "${title}" executando somente o primeiro passo visível pelos próximos 5 minutos no relógio.`,
    focusSprintMinutes: 25,
    antiPerfectionismRule:
      "O objetivo dos primeiros 5 minutos não é terminar — é apenas quebrar a inércia.",
  };
}

function toDayKey(iso: string): string {
  return iso.slice(0, 10);
}

export class FocusEngine {
  private readonly gateway: PrivacyGateway;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
  }

  public unblockInFiveMinutes(
    rawMission: string,
    channel: EgressChannel,
    blocker?: string
  ): GatewayResult<UnblockPlan> {
    const cleanMission = this.gateway.sanitizeText(rawMission, channel);
    const cleanBlocker = blocker
      ? this.gateway.sanitizeText(blocker, channel)
      : { sanitized: "", redactionCount: 0 };

    const plan = buildFiveMinuteStep(
      cleanMission.sanitized.trim(),
      cleanBlocker.sanitized.trim() || undefined
    );

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: "Micro-passo de 5 minutos pronto para vencer a trava inicial.",
      redactionCount: cleanMission.redactionCount + cleanBlocker.redactionCount,
      data: plan,
    };
  }

  public pickOneMissionNow(
    channel: EgressChannel
  ): GatewayResult<OneMissionRecommendation> {
    const compartments: readonly Compartment[] =
      channel === "local_offline"
        ? ["design", "presenca_digital", "secretaria", "veterinaria"]
        : ["design", "presenca_digital", "secretaria"];

    const candidates: VaultItem[] = [];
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
        if (item.status === "active" || item.status === "inbox") {
          candidates.push(item);
        }
      }
    }

    if (candidates.length === 0) {
      return {
        ok: true,
        decision:
          channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: "Nenhuma pendência aberta — ótima hora para criar ou prospectar!",
        redactionCount: totalRedactions,
        data: {
          mission: null,
          reason: "Sua fila está limpa no momento.",
          plan: buildFiveMinuteStep(
            "Enviar 1 acompanhamento de orçamento ou anotar 1 ideia de conteúdo"
          ),
        },
      };
    }

    const scoreItem = (item: VaultItem): number => {
      let score = PRIORITY_SCORE[item.priority];
      if (item.status === "active") score += 15;
      const lower = `${item.title} ${item.content} ${item.tags.join(" ")}`.toLowerCase();
      if (
        lower.includes("caixa") ||
        lower.includes("proposta") ||
        lower.includes("cliente") ||
        lower.includes("orçamento") ||
        lower.includes("venda")
      ) {
        score += 25;
      }
      if (item.dueDate) score += 10;
      return score;
    };

    candidates.sort((a, b) => scoreItem(b) - scoreItem(a));
    const chosen = candidates[0];
    if (!chosen) {
      throw new Error("Expected at least one candidate mission.");
    }

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: `Missão única escolhida: "${chosen.title}".`,
      redactionCount: totalRedactions,
      data: {
        mission: chosen,
        reason: `Escolhida por maior impacto (${chosen.compartment}, prioridade ${chosen.priority}).`,
        plan: buildFiveMinuteStep(chosen.title),
      },
    };
  }

  public startSprint(
    input: {
      readonly compartment: Compartment;
      readonly missionTitle: string;
      readonly minutesPlanned?: number | undefined;
      readonly itemId?: string | null | undefined;
      readonly startedAt?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<FocusSprint> {
    const plan = buildFiveMinuteStep(input.missionTitle);
    return this.gateway.startFocusSprint(
      {
        compartment: input.compartment,
        itemId: input.itemId ?? null,
        missionTitle: input.missionTitle,
        microStep: plan.fiveMinuteStep,
        minutesPlanned: input.minutesPlanned ?? plan.focusSprintMinutes,
        startedAt: input.startedAt,
      },
      channel
    );
  }

  public finishSprint(
    input: {
      readonly id: string;
      readonly completed: boolean;
      readonly minutesCompleted: number;
      readonly blockerNote?: string | null | undefined;
      readonly endedAt?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<FocusSprint> {
    return this.gateway.finishFocusSprint(
      {
        id: input.id,
        status: input.completed ? "completed" : "abandoned",
        minutesCompleted: input.minutesCompleted,
        blockerNote: input.blockerNote,
        endedAt: input.endedAt,
      },
      channel
    );
  }

  public getConsistencyReport(
    channel: EgressChannel,
    now: Date = new Date()
  ): GatewayResult<ConsistencyReport> {
    const sprintsResult = this.gateway.listFocusSprints(channel, 200);
    if (!sprintsResult.ok || !sprintsResult.data) {
      return {
        ok: false,
        decision: sprintsResult.decision,
        message: sprintsResult.message,
        redactionCount: sprintsResult.redactionCount,
      };
    }

    const completed = sprintsResult.data.filter((s) => s.status === "completed");
    const sevenDaysAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const recentCompleted = completed.filter(
      (s) => Date.parse(s.endedAt ?? s.startedAt) >= sevenDaysAgoMs
    );

    const totalMinutesLast7Days = recentCompleted.reduce(
      (sum, s) => sum + s.minutesCompleted,
      0
    );

    const completedDays = new Set(
      completed.map((s) => toDayKey(s.endedAt ?? s.startedAt))
    );
    let streakDays = 0;
    const cursor = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
    while (completedDays.has(cursor.toISOString().slice(0, 10))) {
      streakDays += 1;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    const blockerBuckets = new Map<string, number>();
    for (const s of sprintsResult.data) {
      if (!s.blockerNote) continue;
      const lower = s.blockerNote.toLowerCase();
      const bucket = lower.includes("gravar")
        ? "hora de gravar"
        : lower.includes("preço") || lower.includes("preco") || lower.includes("proposta")
          ? "precificação/proposta"
          : lower.includes("distra") || lower.includes("celular")
            ? "distrações"
            : "início da tarefa";
      blockerBuckets.set(bucket, (blockerBuckets.get(bucket) ?? 0) + 1);
    }

    let topBlockerPattern: string | null = null;
    let topCount = 0;
    for (const [pattern, count] of blockerBuckets.entries()) {
      if (count > topCount) {
        topCount = count;
        topBlockerPattern = pattern;
      }
    }

    const coachingNudge =
      streakDays >= 3
        ? `Excelente constância (${streakDays} dias seguidos)! Proteja esse ritmo hoje.`
        : recentCompleted.length > 0
          ? `Você completou ${recentCompleted.length} bloco(s) nos últimos 7 dias (${totalMinutesLast7Days} min).`
          : "Vamos começar pequeno: escolha 1 missão e faça um bloco curto agora.";

    return {
      ok: true,
      decision: sprintsResult.decision,
      message: "Placar de consistência calculado.",
      redactionCount: sprintsResult.redactionCount,
      data: {
        streakDays,
        completedSprintsLast7Days: recentCompleted.length,
        totalMinutesLast7Days,
        topBlockerPattern,
        coachingNudge,
      },
    };
  }
}
