import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type {
  CreateOpportunityInput,
  EgressChannel,
  GatewayResult,
  OpportunityStage,
  RevenueOpportunity,
} from "../types.js";

export interface FollowupAction {
  readonly opportunity: RevenueOpportunity;
  readonly reason: string;
  readonly draftMessage: string;
}

export interface MoneyOnTheTableReport {
  readonly totalOpenValueBrl: number;
  readonly openCount: number;
  readonly dueFollowups: readonly FollowupAction[];
  readonly summary: string;
}

export interface FinancialPulse {
  readonly monthKey: string;
  readonly goalBrl: number | null;
  readonly wonBrl: number;
  readonly openPipelineBrl: number;
  readonly remainingToGoalBrl: number | null;
  readonly averageHourlyRateBrl: number | null;
  readonly actionAdvice: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatBrl(value: number): string {
  return `R$ ${value.toFixed(2).replace(".", ",")}`;
}

export class RevenueEngine {
  private readonly gateway: PrivacyGateway;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
  }

  public trackOpportunity(
    input: CreateOpportunityInput,
    channel: EgressChannel
  ): GatewayResult<RevenueOpportunity> {
    return this.gateway.trackOpportunity(input, channel);
  }

  public updateStage(
    input: {
      readonly id: string;
      readonly stage?: OpportunityStage | undefined;
      readonly valueBrl?: number | undefined;
      readonly estimatedHours?: number | undefined;
      readonly nextFollowupAt?: string | null | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<RevenueOpportunity> {
    return this.gateway.updateOpportunity(input, channel);
  }

  public getMoneyOnTheTable(
    channel: EgressChannel,
    now: Date = new Date()
  ): GatewayResult<MoneyOnTheTableReport> {
    const listed = this.gateway.listOpportunities(channel);
    if (!listed.ok || !listed.data) {
      return {
        ok: false,
        decision: listed.decision,
        message: listed.message,
        redactionCount: listed.redactionCount,
      };
    }

    const open = listed.data.filter(
      (opp) =>
        opp.stage === "lead" ||
        opp.stage === "proposal_sent" ||
        opp.stage === "negotiating"
    );

    const totalOpenValueBrl = open.reduce((sum, opp) => sum + opp.valueBrl, 0);
    const nowIso = now.toISOString();
    const dueFollowups: FollowupAction[] = [];

    for (const opp of open) {
      const daysSinceUpdate = Math.floor(
        (now.getTime() - Date.parse(opp.updatedAt)) / MS_PER_DAY
      );
      const isDateDue =
        opp.nextFollowupAt !== null && opp.nextFollowupAt <= nowIso;
      const isStaleProposal = daysSinceUpdate >= 3;

      if (isDateDue || isStaleProposal) {
        const reason = isDateDue
          ? "Retorno agendado chegou ou venceu."
          : `Sem retorno há ${daysSinceUpdate} dia(s) — risco de esfriar.`;
        const draftMessage = `Oi! Passando rapidinho para saber se você conseguiu olhar o que conversamos sobre "${opp.description}". Se quiser ajustar algum detalhe de escopo ou prazo, me avisa que alinhamos hoje mesmo.`;
        dueFollowups.push({ opportunity: opp, reason, draftMessage });
      }
    }

    const summary =
      open.length === 0
        ? "Nenhuma proposta aberta registrada ainda."
        : `Você tem ${formatBrl(totalOpenValueBrl)} em ${open.length} oportunidade(s) aberta(s), com ${dueFollowups.length} retorno(s) pronto(s) hoje.`;

    return {
      ok: true,
      decision: listed.decision,
      message: summary,
      redactionCount: listed.redactionCount,
      data: {
        totalOpenValueBrl,
        openCount: open.length,
        dueFollowups,
        summary,
      },
    };
  }

  public setMonthlyGoal(
    monthKey: string,
    targetBrl: number,
    channel: EgressChannel
  ): GatewayResult<{ readonly monthKey: string; readonly targetBrl: number }> {
    return this.gateway.setMonthlyGoal(monthKey, targetBrl, channel);
  }

  public getFinancialPulse(
    monthKey: string,
    channel: EgressChannel
  ): GatewayResult<FinancialPulse> {
    const goalRes = this.gateway.getMonthlyGoal(monthKey, channel);
    if (!goalRes.ok) {
      return {
        ok: false,
        decision: goalRes.decision,
        message: goalRes.message,
        redactionCount: goalRes.redactionCount,
      };
    }

    const listed = this.gateway.listOpportunities(channel);
    if (!listed.ok || !listed.data) {
      return {
        ok: false,
        decision: listed.decision,
        message: listed.message,
        redactionCount: listed.redactionCount,
      };
    }

    const wonThisMonth = listed.data.filter(
      (opp) => opp.stage === "won" && opp.updatedAt.startsWith(monthKey)
    );
    const open = listed.data.filter(
      (opp) =>
        opp.stage === "lead" ||
        opp.stage === "proposal_sent" ||
        opp.stage === "negotiating"
    );

    const wonBrl = wonThisMonth.reduce((sum, opp) => sum + opp.valueBrl, 0);
    const totalWonHours = wonThisMonth.reduce(
      (sum, opp) => sum + opp.estimatedHours,
      0
    );
    const openPipelineBrl = open.reduce((sum, opp) => sum + opp.valueBrl, 0);
    const goalBrl = goalRes.data ?? null;
    const remainingToGoalBrl =
      goalBrl !== null ? Math.max(0, goalBrl - wonBrl) : null;
    const averageHourlyRateBrl =
      totalWonHours > 0 ? Number((wonBrl / totalWonHours).toFixed(2)) : null;

    let actionAdvice: string;
    if (goalBrl === null) {
      actionAdvice =
        "Defina sua meta mensal para eu acompanhar quanto falta e priorizar propostas.";
    } else if (remainingToGoalBrl === 0) {
      actionAdvice = `Meta de ${formatBrl(goalBrl)} batida!`;
    } else if (openPipelineBrl >= (remainingToGoalBrl ?? 0)) {
      actionAdvice = `Faltam ${formatBrl(remainingToGoalBrl ?? 0)} para a meta e você tem ${formatBrl(openPipelineBrl)} em propostas abertas — cobrar hoje é o caminho mais rápido!`;
    } else {
      actionAdvice = `Faltam ${formatBrl(remainingToGoalBrl ?? 0)} para a meta e há ${formatBrl(openPipelineBrl)} em propostas abertas.`;
    }

    return {
      ok: true,
      decision: listed.decision,
      message: "Pulso financeiro mensal calculado.",
      redactionCount: listed.redactionCount,
      data: {
        monthKey,
        goalBrl,
        wonBrl,
        openPipelineBrl,
        remainingToGoalBrl,
        averageHourlyRateBrl,
        actionAdvice,
      },
    };
  }
}
