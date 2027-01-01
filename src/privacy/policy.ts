import type {
  Compartment,
  CompartmentMetadata,
  EgressChannel,
  GatewaySettings,
  PolicyEvaluation,
} from "../types.js";

export const COMPARTMENT_CATALOG: Readonly<
  Record<Compartment, CompartmentMetadata>
> = {
  veterinaria: {
    id: "veterinaria",
    label: "Veterinária",
    description:
      "Gaveta 100% offline para rotina clínica, estudos e anotações. Bloqueio rígido contra saída para a nuvem.",
    defaultPolicy: "OFFLINE_ONLY",
    allowCloudOverride: false,
  },
  design: {
    id: "design",
    label: "Design",
    description:
      "Projetos, briefings, prazos e referências criativas. Local por padrão; nuvem apenas com liberação explícita e limpeza automática.",
    defaultPolicy: "LOCAL_DEFAULT",
    allowCloudOverride: true,
  },
  presenca_digital: {
    id: "presenca_digital",
    label: "Presença Digital",
    description:
      "Ideias de conteúdo, roteiros, pautas e calendário editorial. Híbrido seguro com limpeza automática de dados sensíveis.",
    defaultPolicy: "HYBRID_REDACTED",
    allowCloudOverride: true,
  },
  secretaria: {
    id: "secretaria",
    label: "Secretária",
    description:
      "Prioridades do dia, lembretes gerais e organização da rotina sem misturar dados privados das outras gavetas.",
    defaultPolicy: "HYBRID_REDACTED",
    allowCloudOverride: true,
  },
};

export function evaluateReadPolicy(
  compartment: Compartment,
  channel: EgressChannel,
  settings: GatewaySettings
): PolicyEvaluation {
  if (channel === "local_offline") {
    return {
      allowed: true,
      requiresRedaction: false,
      decision: "ALLOW_LOCAL",
      reason: "Leitura autorizada no canal 100% local (sem rede).",
    };
  }

  if (settings.airGapMode) {
    return {
      allowed: false,
      requiresRedaction: true,
      decision: "BLOCK_AIR_GAP",
      reason:
        "Modo Offline Estrito está ativado: nenhuma leitura pode sair para canais de nuvem.",
    };
  }

  const meta = COMPARTMENT_CATALOG[compartment];

  if (meta.defaultPolicy === "OFFLINE_ONLY") {
    return {
      allowed: false,
      requiresRedaction: true,
      decision: "BLOCK_OFFLINE_ONLY",
      reason:
        "Bloqueio rígido: a gaveta de Veterinária é 100% offline e nunca pode ser enviada para a nuvem.",
    };
  }

  if (compartment === "design" && !settings.allowCloudDesign) {
    return {
      allowed: false,
      requiresRedaction: true,
      decision: "BLOCK_CLOUD_CONSENT_REQUIRED",
      reason:
        "A gaveta de Design fica local por padrão. Ative a permissão temporária de nuvem (com limpeza automática) se quiser consultar pelo Antigravity.",
    };
  }

  return {
    allowed: true,
    requiresRedaction: true,
    decision: "ALLOW_CLOUD_REDACTED",
    reason:
      "Leitura autorizada para nuvem após limpeza automática de dados sensíveis.",
  };
}
