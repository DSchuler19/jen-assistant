import type {
  AuditEntry,
  Compartment,
  ContentAngle,
  ItemStatus,
} from "../types";

export const COMPARTMENT_META: Record<
  Compartment,
  { label: string; shortLabel: string; privacyNote: string; offlineLocked: boolean }
> = {
  design: {
    label: "Design",
    shortLabel: "Design",
    privacyNote: "Fica no seu PC por padrão",
    offlineLocked: false,
  },
  presenca_digital: {
    label: "Presença Digital",
    shortLabel: "Presença",
    privacyNote: "Nomes limpos antes de sair",
    offlineLocked: false,
  },
  secretaria: {
    label: "Secretária",
    shortLabel: "Secretária",
    privacyNote: "Organização diária",
    offlineLocked: false,
  },
  veterinaria: {
    label: "Veterinária",
    shortLabel: "Veterinária",
    privacyNote: "100% trancada no seu PC",
    offlineLocked: true,
  },
};

export const STATUS_LABELS: Record<ItemStatus, string> = {
  inbox: "Entrada",
  active: "Em andamento",
  waiting: "Aguardando",
  done: "Concluído",
  archived: "Arquivado",
};

export const FORMAT_LABELS: Record<ContentAngle["format"], string> = {
  reels_curto: "Reels Curto",
  carrossel_educativo: "Carrossel Educativo",
  bastidor_rapido: "Bastidor Rápido",
};

export function formatBrl(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatFriendlyDate(iso?: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `há ${diffH}h`;
  return new Date(ms).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

export function compartmentLabel(comp: string): string {
  if (comp in COMPARTMENT_META) {
    return COMPARTMENT_META[comp as Compartment].label;
  }
  if (comp === "system") return "Sistema";
  return comp;
}

export function stripEmojis(text: string): string {
  return text
    .replace(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu,
      ""
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

const ACTION_LABELS: Record<string, string> = {
  capture_item: "Item guardado no cofre",
  list_items: "Gaveta consultada",
  update_item: "Item atualizado",
  delete_item: "Item removido",
  start_focus_sprint: "Bloco de foco iniciado",
  finish_focus_sprint: "Bloco de foco encerrado",
  track_opportunity: "Proposta registrada",
  update_opportunity: "Proposta atualizada",
  set_monthly_goal: "Meta do mês atualizada",
  set_air_gap_mode: "Modo 100% offline alterado",
  set_allow_cloud_design: "Regra da gaveta Design alterada",
  add_protected_term: "Nome adicionado à proteção",
  set_ai_brain_config: "Configuração do cérebro salva",
  update_ai_brain_config: "Configuração do cérebro e voz salva",
  gemini_brain_chat: "Resposta gerada pela inteligência na nuvem",
  gemini_error_fallback: "Nuvem instável — Jen usou caminho alternativo",
  gemini_tts_speak: "Voz gerada com Gemini Flash TTS",
  gemini_tts_fallback: "Gemini TTS instável — Jen acionou backup de voz",
  gemini_live_session: "Conversa ao vivo (Gemini Live Duplex) iniciada",
  gemini_live_fallback: "Live API alternou para modelo reserva",
  ollama_brain_chat: "Resposta gerada 100% no seu computador",
};

export interface HumanAuditEntry {
  id: number;
  title: string;
  badgeText: string;
  badgeTone: "cyan" | "violet" | "crimson";
  description: string;
  areaLabel: string;
  when: string;
}

function cleanHumanDetails(
  raw: string,
  action: string,
  redactionCount: number
): string {
  const trimmed = raw.trim();
  if (
    action === "gemini_error_fallback" ||
    trimmed.includes("{") ||
    trimmed.includes("503") ||
    trimmed.includes("429") ||
    trimmed.toLowerCase().includes("unavailable")
  ) {
    return "A nuvem demorou para responder e a Jen trocou automaticamente para continuar te atendendo.";
  }
  if (trimmed.startsWith("Modelo=")) {
    const model = trimmed.replace("Modelo=", "").trim();
    return redactionCount > 0
      ? `Processado via ${model}, com ${redactionCount} dado(s) pessoal(is) ocultado(s) antes de enviar.`
      : `Processado via ${model} com filtro de privacidade ligado.`;
  }
  return trimmed
    .replace(/limpeza\(s\) de PII/gi, "dado(s) pessoal(is) ocultado(s)")
    .replace(/\bcontent_draft\b/gi, "roteiro de conteúdo")
    .replace(/\bproposal_sent\b/gi, "proposta enviada")
    .replace(/\bnegotiating\b/gi, "em negociação")
    .replace(/\babandoned\b/gi, "pausado")
    .replace(/\bcompleted\b/gi, "concluído")
    .replace(/\btask\b/gi, "tarefa")
    .replace(/\bproject\b/gi, "projeto")
    .replace(/\bidea\b/gi, "ideia")
    .replace(/\bnote\b/gi, "anotação")
    .replace(/\bveterinaria\b/gi, "Veterinária")
    .replace(/\bpresenca_digital\b/gi, "Presença Digital")
    .replace(/\bsecretaria\b/gi, "Secretária")
    .replace(/\bdesign\b/gi, "Design")
    .replace(/\(inbox\)/gi, "(Entrada)")
    .replace(/\(active\)/gi, "(Em andamento)")
    .replace(/\(waiting\)/gi, "(Aguardando)")
    .replace(/\(done\)/gi, "(Concluído)")
    .replace(/\(archived\)/gi, "(Arquivado)");
}

export function humanizeAuditEntry(entry: AuditEntry): HumanAuditEntry {
  const title = ACTION_LABELS[entry.action] ?? "Atividade protegida";
  let badgeText = "Só no seu PC";
  let badgeTone: HumanAuditEntry["badgeTone"] = "cyan";

  if (entry.decision === "ALLOW_LOCAL") {
    badgeText = "100% no seu PC";
    badgeTone = "cyan";
  } else if (entry.decision === "ALLOW_CLOUD_REDACTED") {
    badgeText =
      entry.redactionCount > 0
        ? `Nuvem (${entry.redactionCount} dado limpo)`
        : "Nuvem filtrada";
    badgeTone = "violet";
  } else if (
    entry.decision === "BLOCK_OFFLINE_ONLY" ||
    entry.decision === "BLOCK_AIR_GAP" ||
    entry.decision === "BLOCK_CLOUD_CONSENT_REQUIRED"
  ) {
    badgeText = "Saída bloqueada";
    badgeTone = "crimson";
  }

  return {
    id: entry.id,
    title,
    badgeText,
    badgeTone,
    description: cleanHumanDetails(
      entry.details,
      entry.action,
      entry.redactionCount
    ),
    areaLabel: compartmentLabel(entry.compartment),
    when: formatFriendlyDate(entry.timestamp),
  };
}
