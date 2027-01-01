import type { RedactionReport } from "../types.js";

interface PatternRule {
  readonly category: string;
  readonly tag: string;
  readonly regex: RegExp;
}

const BUILTIN_RULES: readonly PatternRule[] = [
  {
    category: "private_key",
    tag: "CHAVE_PRIVADA",
    regex:
      /-----BEGIN [A-Z0-9 ]+ PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+ PRIVATE KEY-----/g,
  },
  {
    category: "api_secret",
    tag: "SEGREDO",
    regex:
      /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{20,})\b/g,
  },
  {
    category: "password_assignment",
    tag: "SENHA",
    regex: /\b(?:senha|password|passwd|token|api[_-]?key)\s*[:=]\s*\S+/gi,
  },
  {
    category: "cnpj",
    tag: "CNPJ",
    regex: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g,
  },
  {
    category: "cpf",
    tag: "CPF",
    regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g,
  },
  {
    category: "cpf_labeled",
    tag: "CPF",
    regex: /\bcpf\s*[:=]?\s*\d{11}\b/gi,
  },
  {
    category: "email",
    tag: "EMAIL",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: "phone_br",
    tag: "TELEFONE",
    regex: /(?:\+55\s?)?(?:\(?\d{2}\)?\s?)(?:9\d{4}|\d{4})-?\d{4}\b/g,
  },
  {
    category: "crmv",
    tag: "CRMV",
    regex: /\bCRMV(?:-[A-Z]{2})?\s*[:#-]?\s*\d{3,7}\b/gi,
  },
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function scrubSensitiveText(
  input: string,
  customProtectedTerms: readonly string[] = []
): RedactionReport {
  let sanitized = input;
  let redactionCount = 0;
  const categories = new Set<string>();
  const counters = new Map<string, number>();

  const nextPlaceholder = (tag: string): string => {
    const next = (counters.get(tag) ?? 0) + 1;
    counters.set(tag, next);
    return `[${tag}_${next}]`;
  };

  for (const rule of BUILTIN_RULES) {
    sanitized = sanitized.replace(rule.regex, () => {
      redactionCount += 1;
      categories.add(rule.category);
      return nextPlaceholder(rule.tag);
    });
  }

  const normalizedTerms = customProtectedTerms
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .sort((a, b) => b.length - a.length);

  for (const term of normalizedTerms) {
    const escaped = escapeRegExp(term);
    const termRegex = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu");
    sanitized = sanitized.replace(termRegex, () => {
      redactionCount += 1;
      categories.add("custom_term");
      return nextPlaceholder("TERMO_PROTEGIDO");
    });
  }

  return {
    sanitized,
    redactionCount,
    categories: Array.from(categories),
  };
}
