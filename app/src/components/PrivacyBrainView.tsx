import { Lock, Shield, Volume2 } from "lucide-react";
import type {
  AuditEntry,
  BrainStatusData,
  StatusOverview,
  VoiceCatalogData,
} from "../types";
import { humanizeAuditEntry } from "../utils/humanize";
import { ArtificerFrame, EmeraldVaultLock } from "./ArtificerOrnament";

interface PrivacyBrainViewProps {
  airGap: boolean;
  status: StatusOverview | null;
  brainStatus: BrainStatusData | null;
  geminiKeyInput: string;
  setGeminiKeyInput: (v: string) => void;
  geminiModelSelect: string;
  setGeminiModelSelect: (v: string) => void;
  geminiTtsModelSelect: string;
  setGeminiTtsModelSelect: (v: string) => void;
  geminiLiveModelSelect: string;
  setGeminiLiveModelSelect: (v: string) => void;
  geminiVoiceSelect: string;
  setGeminiVoiceSelect: (v: string) => void;
  availableModels: Array<{ id: string; label: string }>;
  voiceCatalog: VoiceCatalogData;
  protectInput: string;
  setProtectInput: (v: string) => void;
  audit: AuditEntry[];
  onSaveBrain: (payload: {
    geminiApiKey?: string;
    geminiModel?: string;
    geminiTtsModel?: string;
    geminiLiveModel?: string;
    geminiVoiceName?: string;
  }) => Promise<void>;
  onTestVoice: (voiceName: string, ttsModel: string) => Promise<void>;
  onToggleOffline: () => Promise<void>;
  onToggleDesignCloud: () => Promise<void>;
  onProtectTerm: (term: string) => Promise<void>;
}

export function PrivacyBrainView({
  airGap,
  status,
  brainStatus,
  geminiKeyInput,
  setGeminiKeyInput,
  geminiModelSelect,
  setGeminiModelSelect,
  geminiTtsModelSelect,
  setGeminiTtsModelSelect,
  geminiLiveModelSelect,
  setGeminiLiveModelSelect,
  geminiVoiceSelect,
  setGeminiVoiceSelect,
  availableModels,
  voiceCatalog,
  protectInput,
  setProtectInput,
  audit,
  onSaveBrain,
  onTestVoice,
  onToggleOffline,
  onToggleDesignCloud,
  onProtectTerm,
}: PrivacyBrainViewProps) {
  const humanAudit = audit.map(humanizeAuditEntry);

  return (
    <div className="sigilo-layout artificer-sigilo-layout">
      <ArtificerFrame className="artificer-banner-panel sigilo-top-panel">
        <div className="sigilo-top-head">
          <div className="proj-head-text">
            <span className="artificer-eyebrow-tag emerald">
              <Shield size={11} /> CÂMARA DE SIGILO &amp; MOTOR NEURAL
            </span>
            <h1 className="proj-title">Núcleo e sigilo da J.E.N.</h1>
            <p className="muted-caption sigilo-lead">
              Tudo de Veterinária e tudo no modo offline roda exclusivamente no
              seu computador. Nas demais áreas, nomes pessoais são ocultados
              antes de qualquer consulta externa.
            </p>
          </div>

          <div className="sigilo-status-row">
            <span
              className={`artificer-status-seal ${
                airGap
                  ? "amber"
                  : brainStatus?.hasGeminiKey
                    ? "cyan"
                    : "brass"
              }`}
            >
              {airGap
                ? "Nuvem isolada"
                : brainStatus?.hasGeminiKey
                  ? `Nuvem ativa · ${brainStatus.geminiModel}`
                  : "Chave pendente"}
            </span>
            <span
              className={`artificer-status-seal ${
                brainStatus?.ollamaOnline ? "emerald" : "amber"
              }`}
            >
              {brainStatus?.ollamaOnline
                ? "Motor local pronto"
                : "Motor local desligado"}
            </span>
          </div>
        </div>

        <form
          className="artificer-inline-form sigilo-form-row"
          onSubmit={async (e) => {
            e.preventDefault();
            const payload: {
              geminiApiKey?: string;
              geminiModel?: string;
              geminiTtsModel?: string;
              geminiLiveModel?: string;
              geminiVoiceName?: string;
            } = {
              geminiModel: geminiModelSelect,
              geminiTtsModel: geminiTtsModelSelect,
              geminiLiveModel: geminiLiveModelSelect,
              geminiVoiceName: geminiVoiceSelect,
            };
            if (geminiKeyInput.trim()) {
              payload.geminiApiKey = geminiKeyInput.trim();
            }
            await onSaveBrain(payload);
            setGeminiKeyInput("");
          }}
        >
          <input
            type="password"
            className="artificer-input"
            style={{ flex: 2, minWidth: 220 }}
            value={geminiKeyInput}
            onChange={(e) => setGeminiKeyInput(e.target.value)}
            placeholder={
              brainStatus?.hasGeminiKey
                ? "Chave protegida no cofre local (cole só se quiser trocar)"
                : "Cole sua chave do Google AI Studio aqui"
            }
          />
          <select
            className="artificer-select"
            style={{ flex: 1, minWidth: 190 }}
            value={geminiModelSelect}
            onChange={(e) => setGeminiModelSelect(e.target.value)}
            aria-label="Modelo do cérebro Gemini"
          >
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            {!availableModels.some((m) => m.id === geminiModelSelect) && (
              <option value={geminiModelSelect}>{geminiModelSelect}</option>
            )}
          </select>
          <button type="submit" className="act-btn cyan">
            Salvar no cofre
          </button>
        </form>

        <div className="artificer-inline-form sigilo-form-row">
          <select
            className="artificer-select"
            style={{ flex: 1, minWidth: 170 }}
            value={geminiVoiceSelect}
            onChange={(e) => setGeminiVoiceSelect(e.target.value)}
            aria-label="Voz da Jen"
            title="Voz natural da Jen (usada no Gemini Live e no Gemini Flash TTS)"
          >
            {voiceCatalog.voices.map((v) => (
              <option key={v.id} value={v.id}>
                Voz: {v.label}
              </option>
            ))}
          </select>
          <select
            className="artificer-select"
            style={{ flex: 1, minWidth: 185 }}
            value={geminiTtsModelSelect}
            onChange={(e) => setGeminiTtsModelSelect(e.target.value)}
            aria-label="Motor de síntese de voz (TTS)"
            title="Motor de fala para leitura de respostas de texto"
          >
            {voiceCatalog.ttsModels.map((m) => (
              <option key={m.id} value={m.id}>
                TTS: {m.label}
              </option>
            ))}
          </select>
          <select
            className="artificer-select"
            style={{ flex: 1, minWidth: 185 }}
            value={geminiLiveModelSelect}
            onChange={(e) => setGeminiLiveModelSelect(e.target.value)}
            aria-label="Motor de conversa ao vivo (Live API)"
            title="Motor bidirecional em tempo real (Full-Duplex)"
          >
            {voiceCatalog.liveModels.map((m) => (
              <option key={m.id} value={m.id}>
                Live: {m.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="act-btn brass"
            disabled={airGap}
            onClick={() =>
              void onTestVoice(geminiVoiceSelect, geminiTtsModelSelect)
            }
            title="Ouvir amostra real com a voz e motor TTS selecionados"
          >
            <Volume2 size={13} />
            <span>Testar voz</span>
          </button>
        </div>
      </ArtificerFrame>

      <div className="artificer-two-col-grid">
        <ArtificerFrame className="sigilo-panel-col">
          <div className="artificer-head">
            <h2>REGRAS DE PROTEÇÃO</h2>
            <Lock size={14} className="head-brass-glyph" />
          </div>

          <div className="artificer-scroll-stack">
            <div className="sigilo-rule-card">
              <div className="sigilo-rule-lead">
                <EmeraldVaultLock offline />
                <div>
                  <strong>Gaveta Veterinária</strong>
                  <p className="muted-caption">
                    Trava permanente: pacientes, tutores e arquivos clínicos
                    nunca saem do computador.
                  </p>
                </div>
              </div>
              <span className="artificer-status-seal emerald">
                <Lock size={10} /> Sempre local
              </span>
            </div>

            <div className="sigilo-rule-card">
              <div>
                <strong>Modo 100% Offline (Air-Gap)</strong>
                <p className="muted-caption">
                  Corta imediatamente qualquer saída para a rede em todas as
                  áreas.
                </p>
              </div>
              <button
                type="button"
                className={`act-btn sm ${airGap ? "crimson" : "quiet"}`}
                onClick={() => void onToggleOffline()}
              >
                {airGap ? "Ligado" : "Desligado"}
              </button>
            </div>

            <div className="sigilo-rule-card">
              <div>
                <strong>Ajuda da nuvem em Design</strong>
                <p className="muted-caption">
                  Local por padrão. Quando liberada, oculta nomes e telefones
                  antes do envio.
                </p>
              </div>
              <button
                type="button"
                className={`act-btn sm ${
                  status?.settings.allowCloudDesign ? "brass" : "quiet"
                }`}
                onClick={() => void onToggleDesignCloud()}
              >
                {status?.settings.allowCloudDesign ? "Liberada" : "Só no PC"}
              </button>
            </div>

            <div className="sigilo-protect-card">
              <div className="sigilo-protect-head">
                <span className="script-sub-tag">
                  NOMES PROTEGIDOS NO COFRE ({status?.protectedTermCount ?? 0})
                </span>
              </div>
              <form
                className="artificer-inline-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (protectInput.trim().length < 2) return;
                  await onProtectTerm(protectInput.trim());
                  setProtectInput("");
                }}
              >
                <input
                  className="artificer-input"
                  value={protectInput}
                  onChange={(e) => setProtectInput(e.target.value)}
                  placeholder="Nome de cliente, clínica ou tutor..."
                />
                <button type="submit" className="act-btn brass sm">
                  Proteger
                </button>
              </form>
            </div>
          </div>
        </ArtificerFrame>

        <ArtificerFrame className="sigilo-panel-col">
          <div className="artificer-head">
            <h2>REGISTRO DE SEGURANÇA</h2>
            <span className="artificer-head-count">{humanAudit.length}</span>
          </div>

          <div className="artificer-scroll-stack">
            {humanAudit.length === 0 ? (
              <p className="muted-caption">Nenhuma atividade registrada ainda.</p>
            ) : (
              humanAudit.map((entry) => {
                const sealTone =
                  entry.badgeTone === "cyan"
                    ? "cyan"
                    : entry.badgeTone === "crimson"
                      ? "amber"
                      : "brass";
                return (
                  <div className="audit-entry-card" key={entry.id}>
                    <div className="audit-line-top">
                      <strong>{entry.title}</strong>
                      <span className={`artificer-status-seal ${sealTone}`}>
                        {entry.badgeText}
                      </span>
                    </div>
                    <p className="muted-caption">{entry.description}</p>
                    <span className="deliverable-timestamp">
                      {entry.areaLabel}
                      {entry.when ? ` · ${entry.when}` : ""}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </ArtificerFrame>
      </div>
    </div>
  );
}
