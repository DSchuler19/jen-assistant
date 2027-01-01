import { execFile } from "node:child_process";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import type { ActionGate, ActionRiskLevel } from "./action-gate.js";
import type { WindowShield } from "../privacy/window-shield.js";
import type { RoutineRecorder } from "./routine-recorder.js";

export interface BrowserElementSnapshot {
  readonly ref: number;
  readonly tag: string;
  readonly role: string;
  readonly text: string;
  readonly selector: string;
  readonly type?: string | undefined;
  readonly href?: string | undefined;
}

export interface BrowserSnapshotResult {
  readonly ok: boolean;
  readonly url: string;
  readonly title: string;
  readonly elements: readonly BrowserElementSnapshot[];
  readonly textExcerpt: string;
  readonly message?: string | undefined;
}

export interface BrowserActionResult {
  readonly ok: boolean;
  readonly action: string;
  readonly url?: string | undefined;
  readonly title?: string | undefined;
  readonly message: string;
  readonly gateStatus?: string | undefined;
  readonly data?: Record<string, unknown> | undefined;
}

interface PlaywrightLikePage {
  url(): string;
  title(): Promise<string>;
  goto(url: string, opts?: Record<string, unknown>): Promise<unknown>;
  click(selector: string, opts?: Record<string, unknown>): Promise<void>;
  fill(selector: string, value: string, opts?: Record<string, unknown>): Promise<void>;
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> };
  mouse: { wheel(dx: number, dy: number): Promise<void> };
  evaluate<T, A = unknown>(fn: (arg: A) => T, arg?: A): Promise<T>;
  bringToFront(): Promise<void>;
  isClosed(): boolean;
}

interface PlaywrightLikeContext {
  pages(): PlaywrightLikePage[];
  newPage(): Promise<PlaywrightLikePage>;
  close(): Promise<void>;
}

interface PlaywrightLikeBrowser {
  contexts(): PlaywrightLikeContext[];
  close(): Promise<void>;
}

export interface BrowserDriver {
  ensurePage(mode: "dedicated" | "cdp", cdpUrl?: string, newTab?: boolean): Promise<PlaywrightLikePage>;
  getActivePage(): PlaywrightLikePage | null;
  listTabs(): Promise<Array<{ index: number; title: string; url: string }>>;
  focusTab(index: number): Promise<boolean>;
  openInSystemDefaultTab?(url: string): Promise<boolean>;
  close(): Promise<void>;
}

function findOperaGxExecutable(): string | null {
  if (process.platform !== "win32") return null;
  const localAppData = process.env["LOCALAPPDATA"] ?? "";
  const candidates = [
    localAppData ? join(localAppData, "Programs", "Opera GX", "opera.exe") : "",
    localAppData ? join(localAppData, "Programs", "Opera", "opera.exe") : "",
    "C:\\Program Files\\Opera GX\\opera.exe",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function openUrlInDefaultBrowserTab(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve(false);
      return;
    }
    execFile("cmd.exe", ["/c", "start", "", url], { windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

class PlaywrightCoreDriver implements BrowserDriver {
  private context: PlaywrightLikeContext | null = null;
  private browser: PlaywrightLikeBrowser | null = null;
  private activePage: PlaywrightLikePage | null = null;
  private readonly profileDir: string;

  constructor(profileDir: string) {
    this.profileDir = profileDir;
  }

  public getActivePage(): PlaywrightLikePage | null {
    if (this.activePage && !this.activePage.isClosed()) {
      return this.activePage;
    }
    const pages = this.context?.pages().filter((p) => !p.isClosed()) ?? [];
    this.activePage = pages[0] ?? null;
    return this.activePage;
  }

  public async openInSystemDefaultTab(url: string): Promise<boolean> {
    return await openUrlInDefaultBrowserTab(url);
  }

  public async ensurePage(
    mode: "dedicated" | "cdp",
    cdpUrl = "http://127.0.0.1:9222",
    newTab = false
  ): Promise<PlaywrightLikePage> {
    const existing = this.getActivePage();
    if (existing && this.context) {
      if (newTab) {
        const tab = await this.context.newPage();
        this.activePage = tab;
        return tab;
      }
      return existing;
    }

    const pw = (await import("playwright-core")) as unknown as {
      chromium: {
        connectOverCDP(endpointURL: string): Promise<PlaywrightLikeBrowser>;
        launchPersistentContext(
          userDataDir: string,
          options: Record<string, unknown>
        ): Promise<PlaywrightLikeContext>;
      };
    };

    // Primeiro tenta conectar ao navegador já aberto (ex.: Opera GX) via CDP sem abrir nova instância
    try {
      this.browser = await pw.chromium.connectOverCDP(cdpUrl);
      const contexts = this.browser.contexts();
      this.context = contexts[0] ?? null;
      if (this.context) {
        const pages = this.context.pages().filter((p) => !p.isClosed());
        this.activePage = newTab || pages.length === 0
          ? await this.context.newPage()
          : pages[0]!;
        return this.activePage;
      }
    } catch {
      if (mode === "cdp") {
        throw new Error(
          "Navegador não está aceitando conexão CDP na porta 9222."
        );
      }
    }

    if (!existsSync(this.profileDir)) {
      mkdirSync(this.profileDir, { recursive: true });
    }

    let ctx: PlaywrightLikeContext | null = null;
    let lastError: unknown = null;

    // Prioriza Opera GX antes de Chrome/Edge
    const operaPath = findOperaGxExecutable();
    if (operaPath) {
      try {
        ctx = await pw.chromium.launchPersistentContext(this.profileDir, {
          headless: false,
          executablePath: operaPath,
          viewport: null,
          args: ["--disable-blink-features=AutomationControlled"],
        });
      } catch (err) {
        lastError = err;
      }
    }

    if (!ctx) {
      for (const channel of ["chrome", "msedge", undefined] as const) {
        try {
          ctx = await pw.chromium.launchPersistentContext(this.profileDir, {
            headless: false,
            ...(channel ? { channel } : {}),
            viewport: null,
            args: ["--disable-blink-features=AutomationControlled"],
          });
          break;
        } catch (err) {
          lastError = err;
        }
      }
    }

    if (!ctx) {
      throw new Error(
        `Não foi possível abrir o navegador (Opera GX / Chrome / Edge): ${
          lastError instanceof Error ? lastError.message : String(lastError)
        }`
      );
    }
    this.context = ctx;

    const pages = this.context.pages().filter((p) => !p.isClosed());
    this.activePage = pages[0] ?? (await this.context.newPage());
    return this.activePage;
  }

  public async listTabs(): Promise<Array<{ index: number; title: string; url: string }>> {
    const pages = this.context?.pages().filter((p) => !p.isClosed()) ?? [];
    const results: Array<{ index: number; title: string; url: string }> = [];
    for (let i = 0; i < pages.length; i += 1) {
      const p = pages[i];
      if (!p) continue;
      let title = "";
      try {
        title = await p.title();
      } catch {
        title = "";
      }
      results.push({ index: i, title, url: p.url() });
    }
    return results;
  }

  public async focusTab(index: number): Promise<boolean> {
    const pages = this.context?.pages().filter((p) => !p.isClosed()) ?? [];
    const target = pages[index];
    if (!target) return false;
    await target.bringToFront();
    this.activePage = target;
    return true;
  }

  public async close(): Promise<void> {
    this.activePage = null;
    if (this.browser) {
      try {
        await this.browser.close();
      } catch {
        // ignore close errors
      }
      this.browser = null;
      this.context = null;
      return;
    }
    if (this.context) {
      try {
        await this.context.close();
      } catch {
        // ignore close errors
      }
      this.context = null;
    }
  }
}

const HIGH_RISK_URL_OR_TEXT =
  /\b(excluir|deletar|apagar|remover\s+conta|pagar|finalizar\s+compra|checkout|transferir|pix|enviar\s+mensagem|publicar|postar|submit|confirm\s+order|delete)\b/i;

export class BrowserAgent {
  private readonly gate: ActionGate;
  private readonly shield: WindowShield;
  private readonly driver: BrowserDriver;
  private readonly recorder: RoutineRecorder | undefined;
  private mode: "dedicated" | "cdp" = "dedicated";
  private cdpUrl = "http://127.0.0.1:9222";
  private lastElements = new Map<number, BrowserElementSnapshot>();
  private busy = false;

  constructor(
    gate: ActionGate,
    shield: WindowShield,
    options: {
      readonly profileDir?: string | undefined;
      readonly driver?: BrowserDriver | undefined;
      readonly recorder?: RoutineRecorder | undefined;
    } = {}
  ) {
    this.gate = gate;
    this.shield = shield;
    this.recorder = options.recorder;
    const profileDir =
      options.profileDir ?? join(process.cwd(), "data", "browser-profile");
    this.driver = options.driver ?? new PlaywrightCoreDriver(profileDir);

    this.gate.registerAbortHook(async () => {
      this.busy = false;
    });
  }

  public configureSession(input: {
    readonly mode?: "dedicated" | "cdp" | undefined;
    readonly cdpUrl?: string | undefined;
  }): void {
    if (input.mode) this.mode = input.mode;
    if (input.cdpUrl?.trim()) this.cdpUrl = input.cdpUrl.trim();
  }

  public getStatus(): {
    readonly active: boolean;
    readonly mode: "dedicated" | "cdp";
    readonly cdpUrl: string;
    readonly currentUrl: string | null;
    readonly busy: boolean;
  } {
    const page = this.driver.getActivePage();
    return {
      active: Boolean(page),
      mode: this.mode,
      cdpUrl: this.cdpUrl,
      currentUrl: page ? page.url() : null,
      busy: this.busy,
    };
  }

  public async closeSession(): Promise<void> {
    this.lastElements.clear();
    this.busy = false;
    await this.driver.close();
  }

  private inferRisk(base: ActionRiskLevel, text: string): ActionRiskLevel {
    if (base === "high") return "high";
    return HIGH_RISK_URL_OR_TEXT.test(text) ? "high" : base;
  }

  public async openUrl(input: {
    readonly url: string;
    readonly newTab?: boolean | undefined;
    readonly preferDefaultBrowserTab?: boolean | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<BrowserActionResult> {
    const normalized = /^https?:\/\//i.test(input.url.trim())
      ? input.url.trim()
      : `https://${input.url.trim()}`;
    const wantNewTab = input.newTab !== false;

    const decision = await this.gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_open_url",
      summary: `Abrir em nova aba no navegador: ${normalized}`,
      target: normalized,
      url: normalized,
      riskLevel: this.inferRisk("low", normalized),
      source: input.source,
      channel: input.channel,
      payload: { url: normalized, newTab: wantNewTab },
    });

    if (!decision.approved) {
      return {
        ok: false,
        action: "browser_open_url",
        gateStatus: decision.status,
        message: decision.reason,
      };
    }

    this.busy = true;
    try {
      // Se não há sessão Playwright ativa ainda e o driver suporta abrir direto como nova aba
      // no navegador padrão do Windows (Opera GX), evita abrir uma segunda instância de navegador!
      const hasActiveSession = this.driver.getActivePage() !== null;
      if (
        !hasActiveSession &&
        input.preferDefaultBrowserTab !== false &&
        this.driver.openInSystemDefaultTab
      ) {
        const openedDefault = await this.driver.openInSystemDefaultTab(normalized);
        if (openedDefault) {
          this.recorder?.recordStep({
            domain: "browser",
            action: "browser_open_url",
            params: { url: normalized, newTab: true },
            summary: `Abrir nova aba: ${normalized}`,
          });
          return {
            ok: true,
            action: "browser_open_url",
            url: normalized,
            gateStatus: decision.status,
            message: `Nova aba aberta no seu navegador padrão (Opera GX): ${normalized}`,
          };
        }
      }

      const page = await this.driver.ensurePage(this.mode, this.cdpUrl, wantNewTab);
      await page.goto(normalized, { waitUntil: "domcontentloaded", timeout: 25_000 });
      const title = await page.title().catch(() => "");
      this.recorder?.recordStep({
        domain: "browser",
        action: "browser_open_url",
        params: { url: normalized, newTab: wantNewTab },
        summary: `Abrir ${normalized}`,
      });
      return {
        ok: true,
        action: "browser_open_url",
        url: page.url(),
        title,
        gateStatus: decision.status,
        message: `Nova aba aberta: ${title || page.url()}`,
      };
    } catch (err) {
      return {
        ok: false,
        action: "browser_open_url",
        message: `Falha ao abrir URL no navegador: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    } finally {
      this.busy = false;
    }
  }

  public async snapshot(input: {
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<BrowserSnapshotResult> {
    const page = this.driver.getActivePage();
    if (!page) {
      return {
        ok: false,
        url: "",
        title: "",
        elements: [],
        textExcerpt: "",
        message:
          "A página está aberta no Opera GX padrão (sem sessão Playwright). Use desktop_focus_window('Opera') e desktop_inspect_ui / desktop_click para interagir diretamente nela.",
      };
    }

    const currentUrl = page.url();
    const title = await page.title().catch(() => "");
    const shieldDecision = this.shield.evaluate({
      channel: input.channel,
      url: currentUrl,
      targetText: title,
      window: { title, processName: "browser", url: currentUrl },
    });

    if (!shieldDecision.allowed) {
      return {
        ok: false,
        url: currentUrl,
        title,
        elements: [],
        textExcerpt: "",
        message: shieldDecision.reason,
      };
    }

    const extracted = await page.evaluate(() => {
      const selectorList =
        "a, button, input, textarea, select, [role='button'], [role='link'], [role='textbox'], [contenteditable='true']";
      const nodes = Array.from(document.querySelectorAll(selectorList));
      const elements: Array<{
        ref: number;
        tag: string;
        role: string;
        text: string;
        selector: string;
        type?: string;
        href?: string;
      }> = [];

      let ref = 1;
      for (const node of nodes) {
        if (elements.length >= 60) break;
        const el = node as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        const style = window.getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;

        el.setAttribute("data-jen-ref", String(ref));
        const inputEl = el as HTMLInputElement;
        const anchorEl = el as HTMLAnchorElement;
        const label =
          el.getAttribute("aria-label") ||
          el.getAttribute("placeholder") ||
          el.innerText ||
          inputEl.value ||
          el.getAttribute("title") ||
          "";
        const cleanText = label.replace(/\s+/g, " ").trim().slice(0, 90);
        elements.push({
          ref,
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute("role") || el.tagName.toLowerCase(),
          text: cleanText,
          selector: `[data-jen-ref="${ref}"]`,
          ...(inputEl.type ? { type: inputEl.type } : {}),
          ...(anchorEl.href ? { href: anchorEl.href } : {}),
        });
        ref += 1;
      }

      const bodyText = (document.body?.innerText || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 2200);

      return { elements, textExcerpt: bodyText };
    });

    this.lastElements.clear();
    for (const el of extracted.elements) {
      this.lastElements.set(el.ref, el);
    }

    return {
      ok: true,
      url: currentUrl,
      title,
      elements: extracted.elements,
      textExcerpt: extracted.textExcerpt,
    };
  }

  public async click(input: {
    readonly ref?: number | undefined;
    readonly selector?: string | undefined;
    readonly description?: string | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<BrowserActionResult> {
    const page = this.driver.getActivePage();
    if (!page) {
      return {
        ok: false,
        action: "browser_click",
        message:
          "A aba está no Opera GX padrão. Use desktop_focus_window('Opera') e desktop_inspect_ui / desktop_click para clicar diretamente na janela do Opera GX.",
      };
    }

    const mapped = input.ref !== undefined ? this.lastElements.get(input.ref) : undefined;
    const selector = mapped?.selector ?? input.selector?.trim();
    if (!selector) {
      return {
        ok: false,
        action: "browser_click",
        message: "Informe um `ref` válido (de browser_snapshot) ou `selector` CSS.",
      };
    }

    const label = input.description || mapped?.text || selector;
    const currentUrl = page.url();
    if (this.gate.getPermissionMode() === "tutor") {
      return {
        ok: true,
        action: "browser_click",
        url: currentUrl,
        gateStatus: "tutor",
        message: `Modo Tutor Visual: clique em "${label}" (${selector}) nesta página.`,
      };
    }

    const decision = await this.gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_click",
      summary: `Clicar em "${label}" na página ${currentUrl}`,
      target: `${currentUrl} -> ${label}`,
      url: currentUrl,
      riskLevel: this.inferRisk("medium", `${label} ${mapped?.href ?? ""}`),
      source: input.source,
      channel: input.channel,
      payload: { ref: input.ref, selector, label },
    });

    if (!decision.approved) {
      return {
        ok: false,
        action: "browser_click",
        gateStatus: decision.status,
        message: decision.reason,
      };
    }

    this.busy = true;
    try {
      await page.click(selector, { timeout: 10_000 });
      const title = await page.title().catch(() => "");
      this.recorder?.recordStep({
        domain: "browser",
        action: "browser_click",
        params: { selector, description: label },
        summary: `Clicar em "${label}"`,
      });
      return {
        ok: true,
        action: "browser_click",
        url: page.url(),
        title,
        gateStatus: decision.status,
        message: `Clique executado em "${label}".`,
      };
    } catch (err) {
      return {
        ok: false,
        action: "browser_click",
        message: `Falha ao clicar em "${label}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    } finally {
      this.busy = false;
    }
  }

  public async typeText(input: {
    readonly ref?: number | undefined;
    readonly selector?: string | undefined;
    readonly text: string;
    readonly submit?: boolean | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<BrowserActionResult> {
    const page = this.driver.getActivePage();
    if (!page) {
      return {
        ok: false,
        action: "browser_type",
        message: "Nenhuma aba ativa no Browser Agent.",
      };
    }

    const mapped = input.ref !== undefined ? this.lastElements.get(input.ref) : undefined;
    const selector = mapped?.selector ?? input.selector?.trim();
    if (!selector) {
      return {
        ok: false,
        action: "browser_type",
        message: "Informe um `ref` válido (de browser_snapshot) ou `selector` CSS.",
      };
    }

    const isPassword = mapped?.type === "password";
    const currentUrl = page.url();
    const label = mapped?.text || selector;
    const decision = await this.gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_type",
      summary: `Digitar em "${label}"${input.submit ? " e enviar (Enter)" : ""}`,
      target: `${currentUrl} -> ${label}`,
      url: currentUrl,
      riskLevel: isPassword || input.submit ? "high" : "medium",
      source: input.source,
      channel: input.channel,
      payload: {
        ref: input.ref,
        selector,
        textPreview: isPassword ? "***" : input.text.slice(0, 60),
        submit: Boolean(input.submit),
      },
    });

    if (!decision.approved) {
      return {
        ok: false,
        action: "browser_type",
        gateStatus: decision.status,
        message: decision.reason,
      };
    }

    this.busy = true;
    try {
      await page.fill(selector, input.text, { timeout: 10_000 });
      if (input.submit) {
        await page.keyboard.press("Enter");
      }
      this.recorder?.recordStep({
        domain: "browser",
        action: "browser_type",
        params: { selector, text: input.text, submit: Boolean(input.submit) },
        summary: `Digitar em "${label}"`,
      });
      return {
        ok: true,
        action: "browser_type",
        url: page.url(),
        gateStatus: decision.status,
        message: `Texto preenchido em "${label}"${input.submit ? " e enviado." : "."}`,
      };
    } catch (err) {
      return {
        ok: false,
        action: "browser_type",
        message: `Falha ao digitar em "${label}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    } finally {
      this.busy = false;
    }
  }

  public async scroll(input: {
    readonly direction: "up" | "down";
    readonly amount?: number | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<BrowserActionResult> {
    const page = this.driver.getActivePage();
    if (!page) {
      return {
        ok: false,
        action: "browser_scroll",
        message: "Nenhuma aba ativa no Browser Agent.",
      };
    }

    const delta = (input.amount ?? 550) * (input.direction === "up" ? -1 : 1);
    const decision = await this.gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_scroll",
      summary: `Rolar página para ${input.direction === "up" ? "cima" : "baixo"}`,
      target: page.url(),
      url: page.url(),
      riskLevel: "low",
      source: input.source,
      channel: input.channel,
      payload: { direction: input.direction, delta },
    });

    if (!decision.approved) {
      return {
        ok: false,
        action: "browser_scroll",
        gateStatus: decision.status,
        message: decision.reason,
      };
    }

    await page.mouse.wheel(0, delta);
    return {
      ok: true,
      action: "browser_scroll",
      url: page.url(),
      gateStatus: decision.status,
      message: `Rolagem para ${input.direction === "up" ? "cima" : "baixo"} executada.`,
    };
  }

  public async listTabs(): Promise<Array<{ index: number; title: string; url: string }>> {
    return await this.driver.listTabs();
  }

  public async focusTab(index: number): Promise<boolean> {
    return await this.driver.focusTab(index);
  }
}
