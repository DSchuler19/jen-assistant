import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type {
  Compartment,
  EgressChannel,
  FocusSprint,
  GatewayResult,
} from "../types.js";
import {
  FocusEngine,
  type ConsistencyReport,
  type OneMissionRecommendation,
} from "./focus.js";
import {
  ProducerEngine,
  type ProductionBoard,
  type StalledProjectAlert,
} from "./producer.js";
import {
  RevenueEngine,
  type FinancialPulse,
  type MoneyOnTheTableReport,
} from "./revenue.js";
import { SecretaryEngine, type DailyBriefing } from "./secretary.js";
import { SpecialistFactory } from "./specialist-factory.js";

export interface MicroAssistantProfile {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly compartmentScope: Compartment | "multi";
  readonly builtin: boolean;
  readonly instructions: string;
}

export interface ExecutiveReport {
  readonly generatedAt: string;
  readonly delegatedTo: readonly string[];
  readonly headline: string;
  readonly activeSprint?: FocusSprint | null | undefined;
  readonly dailyBriefing?: DailyBriefing | undefined;
  readonly oneMissionNow?: OneMissionRecommendation | undefined;
  readonly consistency?: ConsistencyReport | undefined;
  readonly stalledProjects?: readonly StalledProjectAlert[] | undefined;
  readonly moneyOnTheTable?: MoneyOnTheTableReport | undefined;
  readonly financialPulse?: FinancialPulse | undefined;
  readonly productionBoard?: ProductionBoard | undefined;
}

const BUILTIN_TEAM: readonly MicroAssistantProfile[] = [
  {
    id: "mini-secretaria",
    name: "Secretária de Rotina",
    role: "Captura ideias soltas, organiza prioridades e monta o resumo do dia.",
    compartmentScope: "multi",
    builtin: true,
    instructions: "Classificar entradas rapidamente sem misturar a gaveta de Veterinária.",
  },
  {
    id: "mini-produtor",
    name: "Produtor de Projetos e Conteúdo",
    role: "Vigiar projetos de Design parados, estruturar pastas e criar pautas de Presença Digital.",
    compartmentScope: "multi",
    builtin: true,
    instructions: "Detectar gargalos na esteira e transformar insights em conteúdo seguro.",
  },
  {
    id: "mini-foco",
    name: "Coach Anti-Procrastinação",
    role: "Escolher uma única missão por vez, quebrar tarefas em passos de 5 minutos e acompanhar constância.",
    compartmentScope: "multi",
    builtin: true,
    instructions: "Combater perfeccionismo e paralisia com passos imediatos.",
  },
  {
    id: "mini-financeiro",
    name: "Analista de Retorno Financeiro",
    role: "Monitorar propostas abertas (dinheiro na mesa), acompanhar meta mensal e valor da hora.",
    compartmentScope: "multi",
    builtin: true,
    instructions: "Priorizar ações que geram caixa real e proteger nomes de clientes.",
  },
];

export class JenOrchestrator {
  private readonly gateway: PrivacyGateway;
  public readonly secretary: SecretaryEngine;
  public readonly producer: ProducerEngine;
  public readonly focus: FocusEngine;
  public readonly revenue: RevenueEngine;
  public readonly specialists: SpecialistFactory;

  public constructor(gateway: PrivacyGateway) {
    this.gateway = gateway;
    this.secretary = new SecretaryEngine(gateway);
    this.producer = new ProducerEngine(gateway);
    this.focus = new FocusEngine(gateway);
    this.revenue = new RevenueEngine(gateway);
    this.specialists = new SpecialistFactory(gateway);
  }

  public getTeamRoster(
    channel: EgressChannel
  ): GatewayResult<readonly MicroAssistantProfile[]> {
    const customSaved = this.gateway.listItems("secretaria", channel, {
      kind: "note",
      query: "[MICRO_ASSISTENTE]",
      limit: 50,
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
        message: "Equipe padrão de 4 mini-assistentes ativa.",
        redactionCount: 0,
        data: BUILTIN_TEAM,
      };
    }

    const customProfiles: MicroAssistantProfile[] = (customSaved.data ?? []).map(
      (item) => ({
        id: item.id,
        name: item.title.replace(/^\[MICRO_ASSISTENTE\]\s*/i, ""),
        role: "Mini-assistente personalizado aprovado pelo usuário.",
        compartmentScope: item.compartment,
        builtin: false,
        instructions: item.content,
      })
    );

    return {
      ok: true,
      decision: customSaved.decision,
      message: `Equipe da Jen com ${BUILTIN_TEAM.length} especialistas base e ${customProfiles.length} personalizado(s).`,
      redactionCount: customSaved.redactionCount,
      data: [...BUILTIN_TEAM, ...customProfiles],
    };
  }

  public registerMicroAssistant(
    input: {
      readonly name: string;
      readonly role: string;
      readonly instructions: string;
      readonly compartmentScope: Compartment;
    },
    channel: EgressChannel
  ): GatewayResult<MicroAssistantProfile> {
    if (input.compartmentScope === "veterinaria" && channel === "cloud_mcp") {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message:
          "Mini-assistentes ligados à gaveta de Veterinária só podem ser criados e usados no modo 100% offline.",
        redactionCount: 0,
      };
    }

    const saved = this.gateway.captureItem(
      {
        compartment: "secretaria",
        kind: "note",
        status: "active",
        priority: "medium",
        title: `[MICRO_ASSISTENTE] ${input.name.trim()}`,
        content: `Papel: ${input.role.trim()}\nGaveta: ${input.compartmentScope}\nInstruções: ${input.instructions.trim()}`,
        tags: ["micro-assistente", input.compartmentScope],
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
      message: `Mini-assistente "${input.name.trim()}" criado sob comando da Jen.`,
      redactionCount: saved.redactionCount,
      data: {
        id: saved.data.id,
        name: input.name.trim(),
        role: input.role.trim(),
        compartmentScope: input.compartmentScope,
        builtin: false,
        instructions: saved.data.content,
      },
    };
  }

  public runExecutiveReport(
    channel: EgressChannel,
    options: {
      readonly monthKey?: string | undefined;
      readonly staleDays?: number | undefined;
      readonly now?: Date | undefined;
    } = {}
  ): GatewayResult<ExecutiveReport> {
    const now = options.now ?? new Date();
    const monthKey = options.monthKey ?? now.toISOString().slice(0, 7);
    const staleDays = options.staleDays ?? 5;

    const briefing = this.secretary.generateDailyBriefing(channel, now);
    if (!briefing.ok && briefing.decision === "BLOCK_AIR_GAP") {
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: briefing.message,
        redactionCount: 0,
      };
    }

    const mission = this.focus.pickOneMissionNow(channel);
    const consistency = this.focus.getConsistencyReport(channel, now);
    const sprintsList = this.gateway.listFocusSprints(channel, 20);
    const activeSprint =
      sprintsList.data?.find((s) => s.status === "active") ?? null;
    const stalled = this.producer.detectStalledProjects(channel, staleDays, now);
    const money = this.revenue.getMoneyOnTheTable(channel, now);
    const pulse = this.revenue.getFinancialPulse(monthKey, channel);
    const board = this.producer.getProductionBoard(channel);

    const totalRedactions =
      briefing.redactionCount +
      mission.redactionCount +
      consistency.redactionCount +
      stalled.redactionCount +
      money.redactionCount +
      pulse.redactionCount +
      board.redactionCount;

    const followupsCount = money.data?.dueFollowups.length ?? 0;
    const stalledCount = stalled.data?.length ?? 0;
    const nextMission =
      activeSprint?.missionTitle ??
      mission.data?.mission?.title ??
      "organizar 1 ação de caixa";

    const headline = activeSprint
      ? `Bloco de foco ativo agora: "${activeSprint.missionTitle}" (${activeSprint.minutesPlanned} min).`
      : followupsCount > 0
        ? `Prioridade máxima: você tem ${followupsCount} orçamento(s) aguardando retorno hoje; depois foque em "${nextMission}".`
        : stalledCount > 0
          ? `Foco agora em "${nextMission}" — e atenção a ${stalledCount} item(ns) parado(s) na esteira.`
          : `Foco principal agora: "${nextMission}".`;

    return {
      ok: true,
      decision:
        channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: "Relatório executivo consolidado pelos 4 mini-assistentes da Jen.",
      redactionCount: totalRedactions,
      data: {
        generatedAt: now.toISOString(),
        delegatedTo: BUILTIN_TEAM.map((m) => m.name),
        headline,
        activeSprint,
        dailyBriefing: briefing.data,
        oneMissionNow: mission.data,
        consistency: consistency.data,
        stalledProjects: stalled.data,
        moneyOnTheTable: money.data,
        financialPulse: pulse.data,
        productionBoard: board.data,
      },
    };
  }
}
