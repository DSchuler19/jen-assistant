import { scrubSensitiveText } from "../privacy/pii-scrubber.js";
import { COMPARTMENT_CATALOG, evaluateReadPolicy } from "../privacy/policy.js";
import type {
  CompartmentSummary,
  JenVault,
  ListFilter,
  StoredChatMessage,
} from "../storage/vault.js";
import type {
  AuditEntry,
  Compartment,
  CreateItemInput,
  CreateOpportunityInput,
  EgressChannel,
  FocusSprint,
  FocusStatus,
  GatewayResult,
  GatewaySettings,
  OpportunityStage,
  RevenueOpportunity,
  UpdateItemInput,
  VaultItem,
} from "../types.js";

export interface VaultStatusOverview {
  readonly settings: GatewaySettings;
  readonly protectedTermCount: number;
  readonly compartments: ReadonlyArray<{
    readonly id: Compartment;
    readonly label: string;
    readonly policy: string;
    readonly counts: CompartmentSummary;
  }>;
}

export class PrivacyGateway {
  private readonly vault: JenVault;

  public constructor(vault: JenVault) {
    this.vault = vault;
  }

  private sanitizeItem(
    item: VaultItem,
    protectedTerms: readonly string[]
  ): { readonly item: VaultItem; readonly redactionCount: number } {
    const titleResult = scrubSensitiveText(item.title, protectedTerms);
    const contentResult = scrubSensitiveText(item.content, protectedTerms);
    let tagRedactions = 0;
    const sanitizedTags = item.tags.map((tag) => {
      const tagResult = scrubSensitiveText(tag, protectedTerms);
      tagRedactions += tagResult.redactionCount;
      return tagResult.sanitized;
    });

    return {
      item: {
        ...item,
        title: titleResult.sanitized,
        content: contentResult.sanitized,
        tags: sanitizedTags,
      },
      redactionCount:
        titleResult.redactionCount +
        contentResult.redactionCount +
        tagRedactions,
    };
  }

  private sanitizeSprint(
    sprint: FocusSprint,
    protectedTerms: readonly string[]
  ): { readonly sprint: FocusSprint; readonly redactionCount: number } {
    const titleRes = scrubSensitiveText(sprint.missionTitle, protectedTerms);
    const stepRes = scrubSensitiveText(sprint.microStep, protectedTerms);
    const blockerRes = sprint.blockerNote
      ? scrubSensitiveText(sprint.blockerNote, protectedTerms)
      : null;

    return {
      sprint: {
        ...sprint,
        missionTitle: titleRes.sanitized,
        microStep: stepRes.sanitized,
        blockerNote: blockerRes ? blockerRes.sanitized : null,
      },
      redactionCount:
        titleRes.redactionCount +
        stepRes.redactionCount +
        (blockerRes?.redactionCount ?? 0),
    };
  }

  private sanitizeOpportunity(
    opportunity: RevenueOpportunity,
    protectedTerms: readonly string[]
  ): { readonly opportunity: RevenueOpportunity; readonly redactionCount: number } {
    const clientRes = scrubSensitiveText(opportunity.clientLabel, protectedTerms);
    const descRes = scrubSensitiveText(opportunity.description, protectedTerms);
    return {
      opportunity: {
        ...opportunity,
        clientLabel: clientRes.sanitized,
        description: descRes.sanitized,
      },
      redactionCount: clientRes.redactionCount + descRes.redactionCount,
    };
  }

  public captureItem(
    input: CreateItemInput,
    channel: EgressChannel
  ): GatewayResult<VaultItem> {
    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(input.compartment, channel, settings);

    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "capture_item",
        compartment: input.compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const created = this.vault.createItem(input);

    if (!policy.requiresRedaction) {
      this.vault.appendAudit({
        action: "capture_item",
        compartment: input.compartment,
        channel,
        decision: "ALLOW_LOCAL",
        redactionCount: 0,
        details: `Item criado localmente (${created.kind}).`,
      });
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: "Item salvo no cofre criptografado local.",
        redactionCount: 0,
        data: created,
      };
    }

    const terms = this.vault.listProtectedTerms();
    const sanitized = this.sanitizeItem(created, terms);
    this.vault.appendAudit({
      action: "capture_item",
      compartment: input.compartment,
      channel,
      decision: "ALLOW_CLOUD_REDACTED",
      redactionCount: sanitized.redactionCount,
      details: `Item salvo no cofre local; retorno limpo para canal externo (${created.kind}).`,
    });

    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: "Item salvo no cofre local e sanitizado no retorno.",
      redactionCount: sanitized.redactionCount,
      data: sanitized.item,
    };
  }

  public listItems(
    compartment: Compartment,
    channel: EgressChannel,
    filter: Omit<ListFilter, "compartment"> = {}
  ): GatewayResult<readonly VaultItem[]> {
    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(compartment, channel, settings);

    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "list_items",
        compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const rawItems = this.vault.listItems({ ...filter, compartment });

    if (!policy.requiresRedaction) {
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: `${rawItems.length} item(ns) encontrado(s).`,
        redactionCount: 0,
        data: rawItems,
      };
    }

    const terms = this.vault.listProtectedTerms();
    let totalRedactions = 0;
    const sanitizedItems = rawItems.map((item) => {
      const cleaned = this.sanitizeItem(item, terms);
      totalRedactions += cleaned.redactionCount;
      return cleaned.item;
    });

    this.vault.appendAudit({
      action: "list_items",
      compartment,
      channel,
      decision: "ALLOW_CLOUD_REDACTED",
      redactionCount: totalRedactions,
      details: `${sanitizedItems.length} item(ns) liberado(s) com ${totalRedactions} limpeza(s) de PII.`,
    });

    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: `${sanitizedItems.length} item(ns) encontrado(s) com filtro de privacidade ativo.`,
      redactionCount: totalRedactions,
      data: sanitizedItems,
    };
  }

  public updateItem(
    input: UpdateItemInput,
    channel: EgressChannel
  ): GatewayResult<VaultItem> {
    const existing = this.vault.getItemById(input.id);
    if (!existing) {
      return {
        ok: false,
        decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: "Item não encontrado no cofre.",
        redactionCount: 0,
      };
    }

    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(existing.compartment, channel, settings);

    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "update_item",
        compartment: existing.compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const updated = this.vault.updateItem(input);
    if (!updated) {
      return {
        ok: false,
        decision: policy.decision,
        message: "Falha ao atualizar item.",
        redactionCount: 0,
      };
    }

    if (!policy.requiresRedaction) {
      this.vault.appendAudit({
        action: "update_item",
        compartment: existing.compartment,
        channel,
        decision: "ALLOW_LOCAL",
        redactionCount: 0,
        details: `Item atualizado localmente (${updated.status}).`,
      });
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: "Item atualizado localmente.",
        redactionCount: 0,
        data: updated,
      };
    }

    const terms = this.vault.listProtectedTerms();
    const sanitized = this.sanitizeItem(updated, terms);
    this.vault.appendAudit({
      action: "update_item",
      compartment: existing.compartment,
      channel,
      decision: "ALLOW_CLOUD_REDACTED",
      redactionCount: sanitized.redactionCount,
      details: `Item atualizado (${updated.status}); retorno sanitizado.`,
    });

    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: "Item atualizado com filtro de privacidade.",
      redactionCount: sanitized.redactionCount,
      data: sanitized.item,
    };
  }

  public deleteItem(
    id: string,
    channel: EgressChannel
  ): GatewayResult<{ readonly id: string }> {
    const existing = this.vault.getItemById(id);
    if (!existing) {
      return {
        ok: false,
        decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: "Item não encontrado no cofre.",
        redactionCount: 0,
      };
    }

    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(existing.compartment, channel, settings);
    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "delete_item",
        compartment: existing.compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const deleted = this.vault.deleteItem(id);
    if (!deleted) {
      return {
        ok: false,
        decision: policy.decision,
        message: "Não foi possível excluir o item.",
        redactionCount: 0,
      };
    }

    this.vault.appendAudit({
      action: "delete_item",
      compartment: existing.compartment,
      channel,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      redactionCount: 0,
      details: `Item removido da gaveta ${existing.compartment}.`,
    });

    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: "Item removido com sucesso.",
      redactionCount: 0,
      data: { id },
    };
  }

  public listAllItemsLocal(
    filter: Omit<ListFilter, "compartment"> = {}
  ): GatewayResult<readonly VaultItem[]> {
    const items = this.vault.listItems({ limit: 100, ...filter });
    return {
      ok: true,
      decision: "ALLOW_LOCAL",
      message: `${items.length} item(ns) encontrado(s).`,
      redactionCount: 0,
      data: items,
    };
  }

  public appendChatMessage(input: {
    readonly sender: "user" | "jen";
    readonly text: string;
    readonly delegatedTo?: readonly string[] | undefined;
    readonly actionsTaken?: readonly string[] | undefined;
  }): StoredChatMessage {
    return this.vault.appendChatMessage(input);
  }

  public listChatMessages(limit = 60): readonly StoredChatMessage[] {
    return this.vault.listChatMessages(limit);
  }

  public clearChatMessages(): void {
    this.vault.clearChatMessages();
  }

  public addProtectedTerm(
    term: string,
    channel: EgressChannel
  ): GatewayResult<{ readonly added: boolean; readonly totalTerms: number }> {
    const added = this.vault.addProtectedTerm(term);
    const totalTerms = this.vault.listProtectedTerms().length;
    this.vault.appendAudit({
      action: "add_protected_term",
      compartment: "system",
      channel,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      redactionCount: 1,
      details: added
        ? "Novo nome protegido adicionado ao porteiro (valor ocultado no log)."
        : "Nome já estava protegido ou era inválido.",
    });

    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: added
        ? "Nome protegido salvo com criptografia."
        : "Nome já protegido ou muito curto.",
      redactionCount: 0,
      data: { added, totalTerms },
    };
  }

  public setAirGapMode(
    enabled: boolean,
    channel: EgressChannel
  ): GatewayResult<GatewaySettings> {
    if (!enabled && channel === "cloud_mcp") {
      this.vault.appendAudit({
        action: "set_air_gap_mode",
        compartment: "system",
        channel,
        decision: "BLOCK_AIR_GAP",
        redactionCount: 0,
        details: "Desativar o Modo Offline Estrito só é permitido localmente.",
      });
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: "O Modo Offline Estrito só pode ser desligado localmente no seu computador.",
        redactionCount: 0,
      };
    }

    this.vault.setSetting("air_gap_mode", enabled);
    const settings = this.vault.getSettings();
    this.vault.appendAudit({
      action: "set_air_gap_mode",
      compartment: "system",
      channel,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      redactionCount: 0,
      details: enabled ? "Modo Offline Estrito ATIVADO." : "Modo Offline Estrito DESATIVADO.",
    });

    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: enabled
        ? "Modo Offline Estrito ativado."
        : "Modo Híbrido Seguro restaurado.",
      redactionCount: 0,
      data: settings,
    };
  }

  public setAllowCloudDesign(
    enabled: boolean,
    channel: EgressChannel
  ): GatewayResult<GatewaySettings> {
    if (enabled && channel === "cloud_mcp") {
      this.vault.appendAudit({
        action: "set_allow_cloud_design",
        compartment: "design",
        channel,
        decision: "BLOCK_CLOUD_CONSENT_REQUIRED",
        redactionCount: 0,
        details: "Liberar gaveta Design para nuvem só é permitido localmente.",
      });
      return {
        ok: false,
        decision: "BLOCK_CLOUD_CONSENT_REQUIRED",
        message: "Liberar a gaveta de Design para nuvem deve ser feito localmente.",
        redactionCount: 0,
      };
    }

    this.vault.setSetting("allow_cloud_design", enabled);
    const settings = this.vault.getSettings();
    this.vault.appendAudit({
      action: "set_allow_cloud_design",
      compartment: "design",
      channel,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      redactionCount: 0,
      details: enabled
        ? "Consulta híbrida da gaveta de Design liberada (com filtro PII)."
        : "Gaveta de Design trancada em modo local.",
    });

    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: enabled
        ? "Gaveta de Design liberada para modo híbrido com limpeza automática."
        : "Gaveta de Design voltou para modo 100% local.",
      redactionCount: 0,
      data: settings,
    };
  }

  public getStatusOverview(): VaultStatusOverview {
    const settings = this.vault.getSettings();
    const summaries = this.vault.getCompartmentSummaries();
    const protectedTermCount = this.vault.listProtectedTerms().length;

    return {
      settings,
      protectedTermCount,
      compartments: summaries.map((counts) => {
        const meta = COMPARTMENT_CATALOG[counts.compartment];
        return {
          id: counts.compartment,
          label: meta.label,
          policy: meta.defaultPolicy,
          counts,
        };
      }),
    };
  }

  public getAuditLog(limit = 20): readonly AuditEntry[] {
    return this.vault.listAudit(limit);
  }

  public sanitizeText(
    rawText: string,
    channel: EgressChannel
  ): ReturnType<typeof scrubSensitiveText> {
    if (channel === "local_offline") {
      return { sanitized: rawText, redactionCount: 0, categories: [] };
    }
    return scrubSensitiveText(rawText, this.vault.listProtectedTerms());
  }

  public getAiBrainConfig(): {
    readonly hasGeminiKey: boolean;
    readonly geminiModel: string;
    readonly ollamaModel: string;
    readonly geminiTtsModel: string;
    readonly geminiLiveModel: string;
    readonly geminiVoiceName: string;
  } {
    const hasEnvKey = Boolean(process.env["GEMINI_API_KEY"]?.trim());
    const hasVaultKey = Boolean(this.vault.getEncryptedSecret("gemini_api_key_enc"));
    return {
      hasGeminiKey: hasEnvKey || hasVaultKey,
      geminiModel: this.vault.getRawSetting("gemini_model") ?? "gemini-4-helium",
      ollamaModel: this.vault.getRawSetting("ollama_model") ?? "qwen2.5:3b",
      geminiTtsModel: this.vault.getRawSetting("gemini_tts_model") ?? "gemini-3.8-flash-tts",
      geminiLiveModel: this.vault.getRawSetting("gemini_live_model") ?? "gemini-3.8-live",
      geminiVoiceName: this.vault.getRawSetting("gemini_voice_name") ?? "Aoede",
    };
  }

  public getGeminiApiKeyInternal(): string | null {
    const vaultKey = this.vault.getEncryptedSecret("gemini_api_key_enc");
    if (vaultKey) return vaultKey;
    return process.env["GEMINI_API_KEY"]?.trim() || null;
  }

  public setAiBrainConfig(
    input: {
      readonly geminiApiKey?: string | undefined;
      readonly geminiModel?: string | undefined;
      readonly ollamaModel?: string | undefined;
      readonly geminiTtsModel?: string | undefined;
      readonly geminiLiveModel?: string | undefined;
      readonly geminiVoiceName?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<{
    readonly hasGeminiKey: boolean;
    readonly geminiModel: string;
    readonly ollamaModel: string;
    readonly geminiTtsModel: string;
    readonly geminiLiveModel: string;
    readonly geminiVoiceName: string;
  }> {
    if (channel !== "local_offline") {
      return {
        ok: false,
        decision: "BLOCK_OFFLINE_ONLY",
        message: "Configurações de chave de IA só podem ser alteradas localmente no seu PC.",
        redactionCount: 0,
      };
    }

    if (input.geminiApiKey !== undefined) {
      this.vault.setEncryptedSecret("gemini_api_key_enc", input.geminiApiKey);
    }
    if (input.geminiModel !== undefined && input.geminiModel.trim().length > 0) {
      this.vault.setRawSetting("gemini_model", input.geminiModel.trim());
    }
    if (input.ollamaModel !== undefined && input.ollamaModel.trim().length > 0) {
      this.vault.setRawSetting("ollama_model", input.ollamaModel.trim());
    }
    if (input.geminiTtsModel !== undefined && input.geminiTtsModel.trim().length > 0) {
      this.vault.setRawSetting("gemini_tts_model", input.geminiTtsModel.trim());
    }
    if (input.geminiLiveModel !== undefined && input.geminiLiveModel.trim().length > 0) {
      this.vault.setRawSetting("gemini_live_model", input.geminiLiveModel.trim());
    }
    if (input.geminiVoiceName !== undefined && input.geminiVoiceName.trim().length > 0) {
      this.vault.setRawSetting("gemini_voice_name", input.geminiVoiceName.trim());
    }

    const cfg = this.getAiBrainConfig();
    this.vault.appendAudit({
      action: "update_ai_brain_config",
      compartment: "secretaria",
      channel: "local_offline",
      decision: "ALLOW_LOCAL",
      redactionCount: 0,
      details: `Modelo Gemini=${cfg.geminiModel}, TTS=${cfg.geminiTtsModel}, Live=${cfg.geminiLiveModel}, Voz=${cfg.geminiVoiceName}, chave=${cfg.hasGeminiKey ? "configurada (criptografada)" : "ausente"}, Ollama=${cfg.ollamaModel}`,
    });

    return {
      ok: true,
      decision: "ALLOW_LOCAL",
      data: cfg,
      message: "Configuração do cérebro híbrido e motores de voz salva de forma criptografada!",
      redactionCount: 0,
    };
  }

  public recordBrainAudit(
    action: string,
    channel: EgressChannel,
    decision: "ALLOW_LOCAL" | "ALLOW_CLOUD_REDACTED" | "BLOCK_OFFLINE_ONLY",
    redactionCount: number,
    details: string
  ): void {
    this.vault.appendAudit({
      action,
      compartment: "secretaria",
      channel,
      decision,
      redactionCount,
      details,
    });
  }

  public startFocusSprint(
    input: {
      readonly compartment: Compartment;
      readonly itemId?: string | null | undefined;
      readonly missionTitle: string;
      readonly microStep: string;
      readonly minutesPlanned: number;
      readonly startedAt?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<FocusSprint> {
    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(input.compartment, channel, settings);
    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "start_focus_sprint",
        compartment: input.compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const created = this.vault.createFocusSprint(input);
    if (!policy.requiresRedaction) {
      this.vault.appendAudit({
        action: "start_focus_sprint",
        compartment: input.compartment,
        channel,
        decision: "ALLOW_LOCAL",
        redactionCount: 0,
        details: `Bloco de foco iniciado (${created.minutesPlanned} min).`,
      });
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: `Bloco de foco de ${created.minutesPlanned} minutos iniciado!`,
        redactionCount: 0,
        data: created,
      };
    }

    const sanitized = this.sanitizeSprint(created, this.vault.listProtectedTerms());
    this.vault.appendAudit({
      action: "start_focus_sprint",
      compartment: input.compartment,
      channel,
      decision: "ALLOW_CLOUD_REDACTED",
      redactionCount: sanitized.redactionCount,
      details: `Bloco de foco iniciado (${created.minutesPlanned} min); sanitizado.`,
    });
    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: `Bloco de foco de ${created.minutesPlanned} minutos iniciado!`,
      redactionCount: sanitized.redactionCount,
      data: sanitized.sprint,
    };
  }

  public finishFocusSprint(
    input: {
      readonly id: string;
      readonly status: Exclude<FocusStatus, "active">;
      readonly minutesCompleted: number;
      readonly blockerNote?: string | null | undefined;
      readonly endedAt?: string | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<FocusSprint> {
    const existing = this.vault.getFocusSprintById(input.id);
    if (!existing) {
      return {
        ok: false,
        decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: "Bloco de foco não encontrado.",
        redactionCount: 0,
      };
    }

    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(existing.compartment, channel, settings);
    if (!policy.allowed) {
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const updated = this.vault.finishFocusSprint(input);
    if (!updated) {
      return {
        ok: false,
        decision: policy.decision,
        message: "Falha ao encerrar bloco de foco.",
        redactionCount: 0,
      };
    }

    if (!policy.requiresRedaction) {
      this.vault.appendAudit({
        action: "finish_focus_sprint",
        compartment: existing.compartment,
        channel,
        decision: "ALLOW_LOCAL",
        redactionCount: 0,
        details: `Bloco encerrado (${updated.status}, ${updated.minutesCompleted} min).`,
      });
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: "Bloco de foco registrado!",
        redactionCount: 0,
        data: updated,
      };
    }

    const sanitized = this.sanitizeSprint(updated, this.vault.listProtectedTerms());
    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: "Bloco de foco registrado!",
      redactionCount: sanitized.redactionCount,
      data: sanitized.sprint,
    };
  }

  public listFocusSprints(
    channel: EgressChannel,
    limit = 100
  ): GatewayResult<readonly FocusSprint[]> {
    const settings = this.vault.getSettings();
    if (channel === "cloud_mcp" && settings.airGapMode) {
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: "Modo Offline Estrito ativado.",
        redactionCount: 0,
      };
    }

    const all = this.vault.listFocusSprints(limit);
    if (channel === "local_offline") {
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: `${all.length} bloco(s) encontrado(s).`,
        redactionCount: 0,
        data: all,
      };
    }

    const terms = this.vault.listProtectedTerms();
    let totalRedactions = 0;
    const allowed: FocusSprint[] = [];
    for (const sprint of all) {
      const policy = evaluateReadPolicy(sprint.compartment, channel, settings);
      if (!policy.allowed) {
        continue;
      }
      const cleaned = this.sanitizeSprint(sprint, terms);
      totalRedactions += cleaned.redactionCount;
      allowed.push(cleaned.sprint);
    }

    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: `${allowed.length} bloco(s) liberado(s).`,
      redactionCount: totalRedactions,
      data: allowed,
    };
  }

  public trackOpportunity(
    input: CreateOpportunityInput,
    channel: EgressChannel
  ): GatewayResult<RevenueOpportunity> {
    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(input.compartment, channel, settings);
    if (!policy.allowed) {
      this.vault.appendAudit({
        action: "track_opportunity",
        compartment: input.compartment,
        channel,
        decision: policy.decision,
        redactionCount: 0,
        details: policy.reason,
      });
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const created = this.vault.createOpportunity(input);
    if (!policy.requiresRedaction) {
      this.vault.appendAudit({
        action: "track_opportunity",
        compartment: input.compartment,
        channel,
        decision: "ALLOW_LOCAL",
        redactionCount: 0,
        details: `Proposta salva localmente (${created.stage}).`,
      });
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: "Proposta salva no cofre criptografado.",
        redactionCount: 0,
        data: created,
      };
    }

    const sanitized = this.sanitizeOpportunity(
      created,
      this.vault.listProtectedTerms()
    );
    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: "Proposta salva com filtro de privacidade.",
      redactionCount: sanitized.redactionCount,
      data: sanitized.opportunity,
    };
  }

  public updateOpportunity(
    input: {
      readonly id: string;
      readonly stage?: OpportunityStage | undefined;
      readonly valueBrl?: number | undefined;
      readonly estimatedHours?: number | undefined;
      readonly nextFollowupAt?: string | null | undefined;
    },
    channel: EgressChannel
  ): GatewayResult<RevenueOpportunity> {
    const existing = this.vault.getOpportunityById(input.id);
    if (!existing) {
      return {
        ok: false,
        decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
        message: "Oportunidade não encontrada.",
        redactionCount: 0,
      };
    }

    const settings = this.vault.getSettings();
    const policy = evaluateReadPolicy(existing.compartment, channel, settings);
    if (!policy.allowed) {
      return {
        ok: false,
        decision: policy.decision,
        message: policy.reason,
        redactionCount: 0,
      };
    }

    const updated = this.vault.updateOpportunity(input);
    if (!updated) {
      return {
        ok: false,
        decision: policy.decision,
        message: "Falha ao atualizar oportunidade.",
        redactionCount: 0,
      };
    }

    if (!policy.requiresRedaction) {
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: "Oportunidade atualizada.",
        redactionCount: 0,
        data: updated,
      };
    }

    const sanitized = this.sanitizeOpportunity(
      updated,
      this.vault.listProtectedTerms()
    );
    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: "Oportunidade atualizada.",
      redactionCount: sanitized.redactionCount,
      data: sanitized.opportunity,
    };
  }

  public listOpportunities(
    channel: EgressChannel,
    compartment?: Compartment
  ): GatewayResult<readonly RevenueOpportunity[]> {
    const settings = this.vault.getSettings();
    if (channel === "cloud_mcp" && settings.airGapMode) {
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: "Modo Offline Estrito ativado.",
        redactionCount: 0,
      };
    }

    if (compartment) {
      const policy = evaluateReadPolicy(compartment, channel, settings);
      if (!policy.allowed) {
        return {
          ok: false,
          decision: policy.decision,
          message: policy.reason,
          redactionCount: 0,
        };
      }
    }

    const raw = this.vault.listOpportunities(compartment);
    if (channel === "local_offline") {
      return {
        ok: true,
        decision: "ALLOW_LOCAL",
        message: `${raw.length} oportunidade(s) encontrada(s).`,
        redactionCount: 0,
        data: raw,
      };
    }

    const terms = this.vault.listProtectedTerms();
    let totalRedactions = 0;
    const allowed: RevenueOpportunity[] = [];
    for (const opp of raw) {
      const policy = evaluateReadPolicy(opp.compartment, channel, settings);
      if (!policy.allowed) {
        continue;
      }
      const cleaned = this.sanitizeOpportunity(opp, terms);
      totalRedactions += cleaned.redactionCount;
      allowed.push(cleaned.opportunity);
    }

    return {
      ok: true,
      decision: "ALLOW_CLOUD_REDACTED",
      message: `${allowed.length} oportunidade(s) encontrada(s).`,
      redactionCount: totalRedactions,
      data: allowed,
    };
  }

  public setMonthlyGoal(
    monthKey: string,
    targetBrl: number,
    channel: EgressChannel
  ): GatewayResult<{ readonly monthKey: string; readonly targetBrl: number }> {
    const settings = this.vault.getSettings();
    if (channel === "cloud_mcp" && settings.airGapMode) {
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: "Modo Offline Estrito ativado.",
        redactionCount: 0,
      };
    }
    this.vault.setMonthlyGoal(monthKey, targetBrl);
    this.vault.appendAudit({
      action: "set_monthly_goal",
      compartment: "system",
      channel,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      redactionCount: 0,
      details: `Meta financeira salva para ${monthKey}.`,
    });
    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: `Meta mensal de ${monthKey} salva com criptografia!`,
      redactionCount: 0,
      data: { monthKey, targetBrl },
    };
  }

  public getMonthlyGoal(
    monthKey: string,
    channel: EgressChannel
  ): GatewayResult<number | null> {
    const settings = this.vault.getSettings();
    if (channel === "cloud_mcp" && settings.airGapMode) {
      return {
        ok: false,
        decision: "BLOCK_AIR_GAP",
        message: "Modo Offline Estrito ativado.",
        redactionCount: 0,
      };
    }
    const goal = this.vault.getMonthlyGoal(monthKey);
    return {
      ok: true,
      decision: channel === "local_offline" ? "ALLOW_LOCAL" : "ALLOW_CLOUD_REDACTED",
      message: goal !== null ? "Meta mensal recuperada." : "Nenhuma meta definida.",
      redactionCount: 0,
      data: goal,
    };
  }
}
