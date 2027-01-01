import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  Lock,
  Play,
  Sparkles,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import type { Compartment, DeliveryStageItem } from "../types";
import { COMPARTMENT_META, formatFriendlyDate } from "../utils/humanize";
import { RichText } from "./RichText";

interface LiveDeliveryStageProps {
  activeDelivery: DeliveryStageItem | null;
  recentDeliveries: DeliveryStageItem[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onSelectDelivery: (item: DeliveryStageItem) => void;
  onSpeak: (text: string) => void;
  onStartFocus: (title: string, compartment: Compartment) => Promise<void>;
  onCompleteVaultItem?: (itemId: string) => Promise<void>;
  onOpenDrawer?: (compartment: Compartment) => void;
  onToast: (msg: string) => void;
}

export function LiveDeliveryStage({
  activeDelivery,
  recentDeliveries,
  collapsed,
  onToggleCollapsed,
  onSelectDelivery,
  onSpeak,
  onStartFocus,
  onCompleteVaultItem,
  onOpenDrawer,
  onToast,
}: LiveDeliveryStageProps) {
  const [copied, setCopied] = useState(false);

  if (!activeDelivery) {
    return (
      <section className="stage-card stage-empty">
        <div className="stage-empty-row">
          <div className="stage-badge">
            <Sparkles size={13} /> Palco de Entregas
          </div>
          <p className="stage-empty-text">
            Tudo que a Jen criar — planejamentos, pautas, resumos de PDF ou respostas — aparece formatado aqui na hora, pronto para copiar ou agir.
          </p>
        </div>
      </section>
    );
  }

  const isVet = activeDelivery.compartment === "veterinaria";
  const compMeta = activeDelivery.compartment
    ? COMPARTMENT_META[activeDelivery.compartment]
    : null;

  const handleCopy = async () => {
    try {
      const fullText = `${activeDelivery.title}\n\n${activeDelivery.body}`;
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      onToast("Conteúdo copiado para a área de transferência.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast("Não consegui copiar automaticamente.");
    }
  };

  return (
    <section className={`stage-card ${collapsed ? "is-collapsed" : ""}`}>
      <div className="stage-header">
        <div className="stage-header-main">
          <span className={`stage-badge ${isVet ? "emerald" : "amber"}`}>
            {isVet ? <Lock size={12} /> : <Sparkles size={12} />}
            {compMeta ? compMeta.label : activeDelivery.sourceLabel}
            {isVet ? " · 100% no seu PC" : ""}
          </span>
          <h2 className="stage-title" title={activeDelivery.title}>
            {activeDelivery.title}
          </h2>
          {activeDelivery.timestamp && (
            <span className="stage-time">
              {formatFriendlyDate(activeDelivery.timestamp)}
            </span>
          )}
        </div>

        <div className="stage-header-actions">
          <button
            type="button"
            className="btn btn-subtle btn-xs"
            onClick={() => void handleCopy()}
            title="Copiar entrega formatada"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Copiado" : "Copiar"}</span>
          </button>

          <button
            type="button"
            className="btn btn-subtle btn-xs"
            onClick={() => onSpeak(activeDelivery.body)}
            title="Ouvir esta entrega"
          >
            <Volume2 size={13} />
            <span>Ouvir</span>
          </button>

          <button
            type="button"
            className="btn btn-amber btn-xs"
            onClick={() =>
              void onStartFocus(
                activeDelivery.title,
                activeDelivery.compartment ?? "secretaria"
              )
            }
            title="Iniciar 25 minutos de foco nesta entrega"
          >
            <Play size={12} />
            <span>Focar 25m</span>
          </button>

          {activeDelivery.vaultItemId &&
            activeDelivery.vaultItemStatus !== "done" &&
            onCompleteVaultItem && (
              <button
                type="button"
                className="btn btn-emerald btn-xs"
                onClick={() =>
                  void onCompleteVaultItem(activeDelivery.vaultItemId!)
                }
                title="Marcar item como concluído"
              >
                <CheckCircle2 size={13} />
                <span>Concluir</span>
              </button>
            )}

          {activeDelivery.compartment && onOpenDrawer && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => onOpenDrawer(activeDelivery.compartment!)}
              title="Abrir esta gaveta"
            >
              <FolderOpen size={13} />
              <span>Ver gaveta</span>
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleCollapsed}
            title={collapsed ? "Expandir entrega" : "Recolher entrega"}
          >
            {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="stage-body">
            <RichText text={activeDelivery.body} />
          </div>

          {recentDeliveries.length > 1 && (
            <div className="stage-switcher">
              <span className="stage-switcher-label">Recentes:</span>
              <div className="stage-switcher-pills">
                {recentDeliveries.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`switcher-pill ${
                      item.id === activeDelivery.id ? "active" : ""
                    }`}
                    onClick={() => onSelectDelivery(item)}
                    title={item.title}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
