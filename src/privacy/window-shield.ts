import { execFileSync } from "node:child_process";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";

export interface ActiveWindowInfo {
  readonly title: string;
  readonly processName: string;
  readonly url?: string | undefined;
  readonly path?: string | undefined;
}

export interface WindowShieldDecision {
  readonly allowed: boolean;
  readonly code:
    | "ALLOW"
    | "BLOCK_AIR_GAP"
    | "BLOCK_VETERINARIA_OFFLINE"
    | "BLOCK_SENSITIVE_APP"
    | "BLOCK_SENSITIVE_DOMAIN"
    | "BLOCK_PRIVATE_BROWSER";
  readonly reason: string;
  readonly window?: ActiveWindowInfo | undefined;
}

const VETERINARIA_PATTERNS: readonly RegExp[] = [
  /d:[\\/]+jobs[\\/]+vet\b/i,
  /\bveterin[aá]ri[ao]\b/i,
  /\bprontu[aá]rio\b/i,
  /\banamnese\b/i,
  /\bexame\s+cl[ií]nico\b/i,
  /\breceitu[aá]rio\s+vet/i,
  /\bpaciente\s+vet/i,
  /\bgaveta[_\s-]?veterinaria\b/i,
];

const SENSITIVE_PROCESS_PATTERNS: readonly RegExp[] = [
  /1password/i,
  /bitwarden/i,
  /keepass/i,
  /lastpass/i,
  /dashlane/i,
  /nordpass/i,
  /protonpass/i,
  /authy/i,
];

const SENSITIVE_TITLE_OR_URL_PATTERNS: readonly RegExp[] = [
  /\bnubank\b/i,
  /\bita[uú]\b/i,
  /\bbradesco\b/i,
  /\bsantander\b/i,
  /\bbanco\s+do\s+brasil\b/i,
  /\bcaixa\s+econ[oô]mica\b/i,
  /\bbanco\s+inter\b/i,
  /\bbtg\s+pactual\b/i,
  /\bc6\s+bank\b/i,
  /\bmercado\s+pago\b/i,
  /\bpaypal\b/i,
  /\bstripe\.com\/.*(pay|checkout|billing)/i,
  /\bcheckout\b/i,
  /\bpagamento\b/i,
  /\binternet\s+banking\b/i,
  /\b1password\b/i,
  /\bbitwarden\b/i,
  /\bkeepass\b/i,
];

const PRIVATE_BROWSER_PATTERNS: readonly RegExp[] = [
  /\binprivate\b/i,
  /\bincognito\b/i,
  /\bjanela\s+an[oô]nima\b/i,
  /\bnavega[cç][aã]o\s+privativa\b/i,
  /\bprivate\s+browsing\b/i,
];

export type ActiveWindowProvider = () => ActiveWindowInfo | null;

function queryWindowsForegroundWindow(): ActiveWindowInfo | null {
  if (process.platform !== "win32") return null;
  const psScript = [
    'Add-Type @"',
    "using System;",
    "using System.Runtime.InteropServices;",
    "using System.Text;",
    "public class JenWin32 {",
    '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
    "}",
    '"@',
    "$h = [JenWin32]::GetForegroundWindow()",
    "if ($h -eq [IntPtr]::Zero) { exit 0 }",
    "$sb = New-Object System.Text.StringBuilder 512",
    "[void][JenWin32]::GetWindowText($h, $sb, 512)",
    "$pidOut = 0",
    "[void][JenWin32]::GetWindowThreadProcessId($h, [ref]$pidOut)",
    "$proc = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName",
    '@{ title = $sb.ToString(); processName = ($proc ?? "") } | ConvertTo-Json -Compress',
  ].join("\n");

  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { encoding: "utf-8", timeout: 1500, windowsHide: true }
    ).trim();
    if (!out) return null;
    const parsed = JSON.parse(out) as { title?: unknown; processName?: unknown };
    return {
      title: typeof parsed.title === "string" ? parsed.title : "",
      processName: typeof parsed.processName === "string" ? parsed.processName : "",
    };
  } catch {
    return null;
  }
}

export class WindowShield {
  private readonly gateway: PrivacyGateway;
  private readonly activeWindowProvider: ActiveWindowProvider;
  private customBlockedPatterns: RegExp[] = [];
  private cachedWindow: { info: ActiveWindowInfo | null; ts: number } | null = null;
  private readonly useCache: boolean;
  private vetLockActive: boolean;
  private readonly autoVetLock: boolean;

  constructor(
    gateway: PrivacyGateway,
    options: {
      readonly activeWindowProvider?: ActiveWindowProvider | undefined;
      readonly autoVetLock?: boolean | undefined;
    } = {}
  ) {
    this.gateway = gateway;
    this.useCache = options.activeWindowProvider === undefined;
    this.activeWindowProvider = options.activeWindowProvider ?? queryWindowsForegroundWindow;
    this.autoVetLock = options.autoVetLock ?? true;
    this.vetLockActive = false;
  }

  public setVetLock(locked: boolean): void {
    this.vetLockActive = locked;
  }

  public isVetLockActive(): boolean {
    return this.vetLockActive;
  }

  public updateCachedWindow(info: ActiveWindowInfo | null): void {
    this.cachedWindow = { info, ts: Date.now() };
  }

  public addBlockedPattern(pattern: string): void {
    const trimmed = pattern.trim();
    if (!trimmed) return;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    this.customBlockedPatterns.push(new RegExp(escaped, "i"));
  }

  public getActiveWindow(): ActiveWindowInfo | null {
    if (this.useCache && this.cachedWindow && Date.now() - this.cachedWindow.ts < 1200) {
      return this.cachedWindow.info;
    }
    const info = this.activeWindowProvider();
    if (this.useCache) {
      this.cachedWindow = { info, ts: Date.now() };
    }
    return info;
  }

  public evaluate(input: {
    readonly channel: "local_offline" | "cloud_mcp";
    readonly window?: ActiveWindowInfo | null | undefined;
    readonly url?: string | undefined;
    readonly targetText?: string | undefined;
  }): WindowShieldDecision {
    const overview = this.gateway.getStatusOverview();
    if (input.channel === "cloud_mcp" && overview.settings.airGapMode) {
      return {
        allowed: false,
        code: "BLOCK_AIR_GAP",
        reason:
          "Modo Offline Estrito está ativado: captura de tela e automação via nuvem estão bloqueadas.",
      };
    }

    const win = input.window !== undefined ? input.window : this.getActiveWindow();
    const combinedText = [
      win?.title ?? "",
      win?.processName ?? "",
      win?.url ?? "",
      win?.path ?? "",
      input.url ?? "",
      input.targetText ?? "",
    ]
      .filter(Boolean)
      .join(" | ");

    if (this.vetLockActive) {
      return {
        allowed: false,
        code: "BLOCK_VETERINARIA_OFFLINE",
        reason:
          "Trava Veterinária ativada manualmente por você. Diga 'destrave' para liberar novamente.",
        window: win ?? undefined,
      };
    }

    if (this.autoVetLock && VETERINARIA_PATTERNS.some((re) => re.test(combinedText))) {
      return {
        allowed: false,
        code: "BLOCK_VETERINARIA_OFFLINE",
        reason:
          "Escudo de Privacidade: janela ou conteúdo da gaveta Veterinária detectado. Automação e captura de tela bloqueadas automaticamente.",
        window: win ?? undefined,
      };
    }

    if (
      win?.processName &&
      SENSITIVE_PROCESS_PATTERNS.some((re) => re.test(win.processName))
    ) {
      return {
        allowed: false,
        code: "BLOCK_SENSITIVE_APP",
        reason: `Escudo de Privacidade: aplicativo sensível (${win.processName}) protegido contra automação e captura.`,
        window: win,
      };
    }

    if (PRIVATE_BROWSER_PATTERNS.some((re) => re.test(combinedText))) {
      return {
        allowed: false,
        code: "BLOCK_PRIVATE_BROWSER",
        reason:
          "Escudo de Privacidade: janelas anônimas/privativas não são operadas nem capturadas pela Jen.",
        window: win ?? undefined,
      };
    }

    if (
      SENSITIVE_TITLE_OR_URL_PATTERNS.some((re) => re.test(combinedText)) ||
      this.customBlockedPatterns.some((re) => re.test(combinedText))
    ) {
      return {
        allowed: false,
        code: "BLOCK_SENSITIVE_DOMAIN",
        reason:
          "Escudo de Privacidade: site ou aplicativo sensível (banco, pagamento ou cofre de senhas) bloqueado por segurança.",
        window: win ?? undefined,
      };
    }

    return {
      allowed: true,
      code: "ALLOW",
      reason: "Janela e alvo liberados pelo Escudo de Privacidade.",
      window: win ?? undefined,
    };
  }
}
