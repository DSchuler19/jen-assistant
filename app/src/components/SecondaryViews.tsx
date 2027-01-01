import { Layers, Lock, ShieldAlert, Sparkles } from "lucide-react";
import type {
  AuditEntry,
  BrainStatusData,
  Compartment,
  ContentAngle,
  ExecutiveReportData,
  StatusOverview,
  VaultItem,
} from "../types";
import { jenApi } from "../api";

const COMPARTMENT_LABELS: Record<Compartment, { label: string; badge: string }> = {
  veterinaria: { label: "Veterinária", badge: "100% Offline" },
  design: { label: "Design", badge: "Local Padrão" },
  presenca_digital: { label: "Presença Digital", badge: "Híbrido Limpo" },
  secretaria: { label: "Secretária", badge: "Central" },
};

interface DrawersViewProps {
  selectedDrawer: Compartment;
  setSelectedDrawer: (c: Compartment) => void;
  drawerSearch: string;
  setDrawerSearch: (v: string) => void;
  drawerItems: VaultItem[];
  onRefresh: () => Promise<void>;
}

export function DrawersView({
  selectedDrawer,
  setSelectedDrawer,
  drawerSearch,
  setDrawerSearch,
  drawerItems,
  onRefresh,
}: DrawersViewProps) {
  return (
    <section className="hud-panel">
      <div className="form-row">
        {(Object.keys(COMPARTMENT_LABELS) as Compartment[]).map((c) => (
          <button
            key={c}
            type="button"
            className={`btn ${selectedDrawer === c ? "" : "btn-ghost"}`}
            onClick={() => setSelectedDrawer(c)}
          >
            {COMPARTMENT_LABELS[c].label}
            <span className="pill">{COMPARTMENT_LABELS[c].badge}</span>
          </button>
        ))}
      </div>
      <input
        className="input-field"
        value={drawerSearch}
        onChange={(e) => setDrawerSearch(e.target.value)}
        placeholder={`Buscar na gaveta ${COMPARTMENT_LABELS[selectedDrawer].label}...`}
      />
      <div className="list-stack">
        {drawerItems.length === 0 ? (
          <p className="muted">Nenhum item nesta gaveta ainda.</p>
        ) : (
          drawerItems.map((item) => (
            <div className="list-row" key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <p className="muted">{item.content}</p>
              </div>
              <div className="form-row">
                <span className="pill">{item.status}</span>
                {item.status !== "done" && (
                  <button
                    type="button"
                    className="btn btn-emerald"
                    onClick={async () => {
                      await jenApi.updateItemStatus(item.id, "done");
                      await onRefresh();
                    }}
                  >
                    Concluir
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

interface ProductionViewProps {
  sparkTopic: string;
  setSparkTopic: (v: string) => void;
  sparkedAngles: ContentAngle[];
  setSparkedAngles: (v: ContentAngle[]) => void;
  executive: ExecutiveReportData | null;
  onToast: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

export function ProductionView({
  sparkTopic,
  setSparkTopic,
  sparkedAngles,
  setSparkedAngles,
  executive,
  onToast,
  onRefresh,
}: ProductionViewProps) {
  return (
    <div className="grid-2">
      <section className="hud-panel">
        <div className="card-title">
          <Sparkles size={15} /> Fábrica de Conteúdo
        </div>
        <form
          className="form-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!sparkTopic.trim()) return;
            const res = await jenApi.sparkContent(sparkTopic.trim(), true);
            if (res.ok && res.data) {
              setSparkedAngles(res.data.angles);
              setSparkTopic("");
              onToast("3 formatos salvos em Presença Digital!");
              await onRefresh();
            }
          }}
        >
          <input
            className="input-field"
            value={sparkTopic}
            onChange={(e) => setSparkTopic(e.target.value)}
            placeholder="Tema de Design ou dúvida comum de tutores..."
          />
          <button type="submit" className="btn">
            Gerar 3 Formatos
          </button>
        </form>
        <div className="list-stack">
          {sparkedAngles.map((a) => (
            <div className="micro-box" key={a.format}>
              <span className="pill">{a.format}</span>
              <strong>{a.hook}</strong>
              {a.outline.map((l) => (
                <p className="muted" key={l}>
                  • {l}
                </p>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="hud-panel">
        <div className="card-title">
          <Layers size={15} /> Radar de Projetos Parados
        </div>
        <p className="muted">{executive?.productionBoard?.advice}</p>
        <div className="list-stack">
          {(executive?.stalledProjects ?? []).length === 0 ? (
            <div className="micro-box">
              <strong>Nenhum projeto travado!</strong>
            </div>
          ) : (
            (executive?.stalledProjects ?? []).map((s) => (
              <div className="list-row" key={s.item.id}>
                <div>
                  <strong>{s.item.title}</strong>
                  <p className="muted">{s.suggestion}</p>
                </div>
                <span className="pill rose">{s.daysIdle}d</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

interface PrivacyViewProps {
  airGap: boolean;
  status: StatusOverview | null;
  brainStatus: BrainStatusData | null;
  geminiKeyInput: string;
  setGeminiKeyInput: (v: string) => void;
  geminiModelSelect: string;
  setGeminiModelSelect: (v: string) => void;
  availableModels: Array<{ id: string; label: string }>;
  protectInput: string;
  setProtectInput: (v: string) => void;
  audit: AuditEntry[];
  onToast: (msg: string) => void;
  onRefresh: () => Promise<void>;
}

export function PrivacyView({
  airGap,
  status,
  brainStatus,
  geminiKeyInput,
  setGeminiKeyInput,
  geminiModelSelect,
  setGeminiModelSelect,
  availableModels,
  protectInput,
  setProtectInput,
  audit,
  onToast,
  onRefresh,
}: PrivacyViewProps) {
  return (
    <div className="list-stack" style={{ gap: 18 }}>
      <section className="hud-panel card-highlight">
        <div className="card-header">
          <div className="card-title">
            <Sparkles size={15} /> Cérebro Híbrido da Jen (Gemini + Offline na GPU)
          </div>
          <div className="form-row">
            <span className={`pill ${brainStatus?.hasGeminiKey ? "emerald" : "gold"}`}>
              {brainStatus?.hasGeminiKey
                ? `Gemini Ativo (${brainStatus.geminiModel})`
                : "Chave Gemini pendente"}
            </span>
            <span className={`pill ${brainStatus?.ollamaOnline ? "emerald" : "rose"}`}>
              {brainStatus?.ollamaOnline
                ? `Ollama GPU Online (${brainStatus.ollamaModels.join(", ") || "pronto"})`
                : "Ollama Offline indisponível"}
            </span>
          </div>
        </div>

        <p className="muted">
          Tudo da área <strong>Veterinária</strong> e no <strong>Modo Offline Estrito</strong> roda
          100% no seu computador (Ollama) — nunca vai para a nuvem. Para Design, Presença Digital,
          busca no PC e conversa livre, configure sua chave do Google Gemini (salva criptografada no
          cofre local):
        </p>

        <form
          className="form-row"
          onSubmit={async (e) => {
            e.preventDefault();
            const payload: { geminiApiKey?: string; geminiModel?: string } = {
              geminiModel: geminiModelSelect,
            };
            if (geminiKeyInput.trim()) {
              payload.geminiApiKey = geminiKeyInput.trim();
            }
            const res = await jenApi.saveBrainConfig(payload);
            if (res.ok) {
              setGeminiKeyInput("");
              onToast(res.message ?? "Cérebro híbrido atualizado!");
              await onRefresh();
            }
          }}
        >
          <input
            type="password"
            className="input-field"
            style={{ flex: 2, minWidth: 240 }}
            value={geminiKeyInput}
            onChange={(e) => setGeminiKeyInput(e.target.value)}
            placeholder={
              brainStatus?.hasGeminiKey
                ? "Chave Gemini já salva e criptografada (cole aqui só se quiser trocar)"
                : "Cole aqui sua chave do Google AI Studio (começa com AIza...)"
            }
          />
          <select
            className="input-field"
            style={{ flex: 1, minWidth: 240 }}
            value={geminiModelSelect}
            onChange={(e) => setGeminiModelSelect(e.target.value)}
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
          <button type="submit" className="btn btn-emerald">
            Salvar no Cofre
          </button>
        </form>
      </section>

      <div className="grid-2">
        <section className="hud-panel">
          <div className="card-title">
            <ShieldAlert size={15} /> Controles do Porteiro Local
          </div>
          <div className="list-row">
            <div>
              <strong>Modo Offline Estrito</strong>
              <p className="muted">Corta 100% da saída para qualquer IA ou voz de nuvem.</p>
            </div>
            <button
              type="button"
              className={`btn ${airGap ? "btn-emerald" : "btn-ghost"}`}
              onClick={async () => {
                await jenApi.setOfflineMode(!airGap);
                await onRefresh();
              }}
            >
              {airGap ? "Ligado" : "Desligado"}
            </button>
          </div>
          <div className="list-row">
            <div>
              <strong>Gaveta Design Híbrida</strong>
              <p className="muted">Local por padrão; quando ligada, limpa nomes/telefones.</p>
            </div>
            <button
              type="button"
              className={`btn ${status?.settings.allowCloudDesign ? "" : "btn-ghost"}`}
              onClick={async () => {
                await jenApi.setDesignCloud(!(status?.settings.allowCloudDesign ?? false));
                await onRefresh();
              }}
            >
              {status?.settings.allowCloudDesign ? "Liberada" : "Trancada"}
            </button>
          </div>
          <form
            className="form-row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (protectInput.trim().length < 2) return;
              await jenApi.protectTerm(protectInput.trim());
              setProtectInput("");
              onToast("Nome protegido no cofre local!");
              await onRefresh();
            }}
          >
            <input
              className="input-field"
              value={protectInput}
              onChange={(e) => setProtectInput(e.target.value)}
              placeholder="Nome de cliente, clínica ou tutor para proteger..."
            />
            <button type="submit" className="btn">
              Proteger
            </button>
          </form>
        </section>

        <section className="hud-panel">
          <div className="card-title">
            <Lock size={15} /> Registro Local de Auditoria
          </div>
          <div className="list-stack">
            {audit.slice(0, 12).map((entry) => (
              <div className="list-row" key={entry.id}>
                <div>
                  <strong>
                    {entry.action} ({entry.compartment})
                  </strong>
                  <p className="muted">{entry.details}</p>
                </div>
                <span className={`pill ${entry.decision.startsWith("BLOCK") ? "rose" : "emerald"}`}>
                  {entry.decision}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
