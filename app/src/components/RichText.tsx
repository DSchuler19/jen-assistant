import type { ReactNode } from "react";

function stripEmojisKeepNewlines(raw: string): string {
  return raw
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/\[reels_curto\]/gi, "Reels Curto")
    .replace(/\[carrossel_educativo\]/gi, "Carrossel Educativo")
    .replace(/\[bastidor_rapido\]/gi, "Bastidor Rápido")
    .replace(/\r\n/g, "\n");
}

function renderInlineFormatting(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|_\([^)]+\)_)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("_(") && part.endsWith(")_") && part.length > 4) {
      return (
        <span key={idx} className="rich-inline-note">
          {part.slice(2, -2)}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

interface RichTextProps {
  text: string;
  compact?: boolean;
}

export function RichText({ text, compact = false }: RichTextProps) {
  const normalized = stripEmojisKeepNewlines(text);
  const blocks = normalized
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={`rich-text ${compact ? "compact" : ""}`}>
      {blocks.map((block, bIdx) => {
        const lines = block
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);

        return (
          <div className="rich-block" key={bIdx}>
            {lines.map((line, lIdx) => {
              const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
              if (headingMatch?.[1]) {
                return (
                  <h4 className="rich-heading" key={lIdx}>
                    {renderInlineFormatting(headingMatch[1])}
                  </h4>
                );
              }

              if (
                /^(?:(?:\d+\.\s+)?(?:Reels Curto|Carrossel Educativo|Bastidor Rápido))$/i.test(
                  line
                )
              ) {
                return (
                  <h4 className="rich-heading" key={lIdx}>
                    {renderInlineFormatting(line)}
                  </h4>
                );
              }

              const bulletMatch = line.match(/^(?:•|-|\*)\s+(.+)$/);
              if (bulletMatch?.[1]) {
                return (
                  <div className="rich-bullet" key={lIdx}>
                    <span className="rich-bullet-bar" aria-hidden="true" />
                    <span>{renderInlineFormatting(bulletMatch[1])}</span>
                  </div>
                );
              }

              const labeledMatch = line.match(
                /^(Gancho|Roteiro|Chamada final|CTA|Objetivo|Primeira versão entregável \(MVP\)|Primeiros 3 passos):(.*)$/i
              );
              if (labeledMatch?.[1]) {
                const label =
                  labeledMatch[1].toUpperCase() === "CTA"
                    ? "Chamada final"
                    : labeledMatch[1];
                const rest = labeledMatch[2]?.trim() ?? "";
                return (
                  <p className="rich-line" key={lIdx}>
                    <strong className="rich-field-label">{label}:</strong>{" "}
                    {rest ? renderInlineFormatting(rest) : null}
                  </p>
                );
              }

              return (
                <p className="rich-line" key={lIdx}>
                  {renderInlineFormatting(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
