import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ActionGate, ActionRiskLevel } from "./action-gate.js";
import type { ActiveWindowInfo, WindowShield } from "../privacy/window-shield.js";
import type { RoutineRecorder } from "./routine-recorder.js";

export interface DesktopWorkerClient {
  call(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  abort(): Promise<void>;
  dispose(): void;
}

class PythonDesktopWorkerClient implements DesktopWorkerClient {
  private readonly pythonExe: string;
  private readonly scriptPath: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: Record<string, unknown>) => void; timer: NodeJS.Timeout }
  >();

  constructor(rootDir: string) {
    const venvPy = join(rootDir, ".venv", "Scripts", "python.exe");
    this.pythonExe = existsSync(venvPy) ? venvPy : "python";
    this.scriptPath = join(rootDir, "scripts", "desktop_worker.py");
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }

    const child = spawn(this.pythonExe, [this.scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = child;
    this.buffer = "";

    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          try {
            const parsed = JSON.parse(line) as {
              id?: number;
              result?: Record<string, unknown>;
            };
            if (typeof parsed.id === "number") {
              const entry = this.pending.get(parsed.id);
              if (entry) {
                clearTimeout(entry.timer);
                this.pending.delete(parsed.id);
                entry.resolve(parsed.result ?? { ok: false, message: "Resposta vazia." });
              }
            }
          } catch {
            // ignore malformed stdout line
          }
        }
        idx = this.buffer.indexOf("\n");
      }
    });

    child.on("exit", () => {
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve({ ok: false, message: "Desktop worker encerrado." });
      }
      this.proc = null;
    });

    return child;
  }

  public async call(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<Record<string, unknown>> {
    const child = this.ensureProcess();
    const id = this.nextId++;
    return await new Promise<Record<string, unknown>>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, message: `Timeout no Desktop Worker (${method}).` });
      }, 15_000);
      this.pending.set(id, { resolve, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  public async abort(): Promise<void> {
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) return;
    try {
      await this.call("abort");
    } catch {
      this.dispose();
    }
  }

  public dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
  }
}

const HIGH_RISK_HOTKEYS = new Set([
  "alt+f4",
  "ctrl+shift+delete",
  "shift+delete",
  "win+r",
]);

const HIGH_RISK_DESKTOP_TEXT =
  /\b(senha|password|pagar|pagamento|checkout|pix|transferir|excluir|deletar|apagar|remover\s+conta|publicar|postar|enviar\s+e-?mail|confirmar\s+compra)\b/i;

export class DesktopAgent {
  private readonly gate: ActionGate;
  private readonly shield: WindowShield;
  private readonly worker: DesktopWorkerClient;
  private readonly recorder: RoutineRecorder | undefined;

  constructor(
    gate: ActionGate,
    shield: WindowShield,
    options: {
      readonly rootDir?: string | undefined;
      readonly worker?: DesktopWorkerClient | undefined;
      readonly recorder?: RoutineRecorder | undefined;
    } = {}
  ) {
    this.gate = gate;
    this.shield = shield;
    this.recorder = options.recorder;
    this.worker = options.worker ?? new PythonDesktopWorkerClient(options.rootDir ?? process.cwd());

    this.gate.registerAbortHook(async () => {
      await this.worker.abort();
    });
  }

  public async getActiveWindow(): Promise<ActiveWindowInfo | null> {
    const res = await this.worker.call("active_window");
    const win = res["window"] as Record<string, unknown> | undefined;
    if (!win) return null;
    const info: ActiveWindowInfo = {
      title: typeof win["title"] === "string" ? win["title"] : "",
      processName: typeof win["processName"] === "string" ? win["processName"] : "",
    };
    this.shield.updateCachedWindow(info);
    return info;
  }

  public async listWindows(input: {
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const res = await this.worker.call("list_windows");
    const windows = Array.isArray(res["windows"])
      ? (res["windows"] as Array<Record<string, unknown>>)
      : [];
    const safeWindows = windows.filter((w) => {
      const decision = this.shield.evaluate({
        channel: input.channel,
        window: {
          title: typeof w["title"] === "string" ? w["title"] : "",
          processName: typeof w["processName"] === "string" ? w["processName"] : "",
        },
      });
      return decision.allowed;
    });
    return { ok: true, windows: safeWindows };
  }

  public async inspectActiveUi(input: {
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const active = await this.getActiveWindow();
    const shieldDecision = this.shield.evaluate({
      channel: input.channel,
      window: active,
    });
    if (!shieldDecision.allowed) {
      return { ok: false, blocked: true, code: shieldDecision.code, message: shieldDecision.reason };
    }
    return await this.worker.call("inspect_ui", { maxItems: 50 });
  }

  public async captureSafeScreenFrame(input: {
    readonly channel: "local_offline" | "cloud_mcp";
    readonly maxWidth?: number | undefined;
    readonly quality?: number | undefined;
    readonly monitorIndex?: number | undefined;
    readonly skipIfUnchanged?: boolean | undefined;
  }): Promise<Record<string, unknown>> {
    const active = await this.getActiveWindow();
    const shieldDecision = this.shield.evaluate({
      channel: input.channel,
      window: active,
    });
    if (!shieldDecision.allowed) {
      return {
        ok: false,
        blocked: true,
        code: shieldDecision.code,
        message: shieldDecision.reason,
      };
    }
    return await this.worker.call("capture_screen", {
      maxWidth: input.maxWidth ?? 1024,
      quality: input.quality ?? 68,
      monitorIndex: input.monitorIndex ?? 2,
      skipIfUnchanged: Boolean(input.skipIfUnchanged),
    });
  }

  public async focusWindow(input: {
    readonly query: string;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_focus_window",
      summary: `Focar janela do Windows: "${input.query}"`,
      target: input.query,
      riskLevel: "low",
      source: input.source,
      channel: input.channel,
      windowOverride: { title: input.query, processName: "" },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }
    const res = await this.worker.call("focus_window", { query: input.query });
    if (res["ok"]) {
      this.recorder?.recordStep({
        domain: "desktop",
        action: "desktop_focus_window",
        params: { query: input.query },
        summary: `Focar janela "${input.query}"`,
      });
    }
    return res;
  }

  public async switchBrowserTab(input: {
    readonly query: string;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_switch_tab",
      summary: `Trocar para a aba "${input.query}" no navegador`,
      target: input.query,
      riskLevel: "low",
      source: input.source,
      channel: input.channel,
      windowOverride: { title: input.query, processName: "opera.exe" },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }
    return await this.worker.call("switch_browser_tab", { query: input.query });
  }

  public async highlightTarget(input: {
    readonly ref?: number | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly xPct?: number | undefined;
    readonly yPct?: number | undefined;
    readonly label?: string | undefined;
    readonly durationMs?: number | undefined;
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const active = await this.getActiveWindow();
    const shieldDecision = this.shield.evaluate({
      channel: input.channel,
      window: active,
    });
    if (!shieldDecision.allowed) {
      return { ok: false, blocked: true, code: shieldDecision.code, message: shieldDecision.reason };
    }
    return await this.worker.call("highlight_point", {
      ref: input.ref,
      x: input.x,
      y: input.y,
      xPct: input.xPct,
      yPct: input.yPct,
      label: input.label ?? "Clique aqui",
      durationMs: input.durationMs ?? 2000,
    });
  }

  private async resolveTargetWindow(targetWindow?: string): Promise<{
    readonly info: ActiveWindowInfo | null;
    readonly hwnd?: number | undefined;
  }> {
    const res = await this.worker.call("active_window");
    const win = res["window"] as Record<string, unknown> | undefined;
    const title = typeof win?.["title"] === "string" ? win["title"] : "";
    const processName = typeof win?.["processName"] === "string" ? win["processName"] : "";
    const hwnd = typeof win?.["hwnd"] === "number" ? win["hwnd"] : undefined;
    const isJenHud = /\bj\.?e\.?n\.?\b|127\.0\.0\.1:47831/i.test(title);
    const info: ActiveWindowInfo | null = win ? { title, processName } : null;
    if (info) this.shield.updateCachedWindow(info);
    if (targetWindow?.trim()) {
      return { info: { title: targetWindow.trim(), processName: "" } };
    }
    return { info, hwnd: isJenHud ? undefined : hwnd };
  }

  public async click(input: {
    readonly ref?: number | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly xPct?: number | undefined;
    readonly yPct?: number | undefined;
    readonly targetWindow?: string | undefined;
    readonly description?: string | undefined;
    readonly button?: "left" | "right" | undefined;
    readonly clicks?: number | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    if (this.gate.getPermissionMode() === "tutor") {
      return await this.highlightTarget({
        ref: input.ref,
        x: input.x,
        y: input.y,
        xPct: input.xPct,
        yPct: input.yPct,
        label: input.description || "Clique aqui",
        channel: input.channel,
      });
    }

    const { info: active, hwnd } = await this.resolveTargetWindow(input.targetWindow);
    const targetDesc =
      input.description ||
      (input.ref !== undefined
        ? `elemento #${input.ref}`
        : input.xPct !== undefined && input.yPct !== undefined
        ? `posição (${input.xPct}%, ${input.yPct}%)`
        : `(${input.x}, ${input.y})`);
    const target = `${active?.title || "Windows"} -> ${targetDesc}`;

    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_click",
      summary: `Clicar em ${targetDesc} na janela "${active?.title || "ativa"}"`,
      target,
      riskLevel: "medium",
      source: input.source,
      channel: input.channel,
      windowOverride: active,
      payload: { ref: input.ref, x: input.x, y: input.y, xPct: input.xPct, yPct: input.yPct, button: input.button ?? "left" },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }

    const res = await this.worker.call("click", {
      ref: input.ref,
      x: input.x,
      y: input.y,
      xPct: input.xPct,
      yPct: input.yPct,
      targetHwnd: hwnd,
      targetWindow: input.targetWindow,
      button: input.button ?? "left",
      clicks: input.clicks ?? 1,
    });
    if (res["ok"]) {
      this.recorder?.recordStep({
        domain: "desktop",
        action: "desktop_click",
        params: {
          ref: input.ref,
          x: res["x"] ?? input.x,
          y: res["y"] ?? input.y,
          xPct: input.xPct,
          yPct: input.yPct,
          targetWindow: input.targetWindow,
          description: targetDesc,
        },
        summary: `Clicar em ${targetDesc}`,
      });
    }
    return res;
  }

  public async clickAndType(input: {
    readonly ref?: number | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly xPct?: number | undefined;
    readonly yPct?: number | undefined;
    readonly targetWindow?: string | undefined;
    readonly description?: string | undefined;
    readonly text: string;
    readonly selectAllFirst?: boolean | undefined;
    readonly pressEnter?: boolean | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    if (this.gate.getPermissionMode() === "tutor") {
      return await this.highlightTarget({
        ref: input.ref,
        x: input.x,
        y: input.y,
        xPct: input.xPct,
        yPct: input.yPct,
        label: input.description || `Digitar "${input.text.slice(0, 18)}"`,
        channel: input.channel,
      });
    }

    const { info: active, hwnd } = await this.resolveTargetWindow(input.targetWindow);
    const fieldLabel = input.description || "campo selecionado";
    const isSensitiveSubmit =
      HIGH_RISK_DESKTOP_TEXT.test(`${fieldLabel} ${active?.title ?? ""}`);
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_click_and_type",
      summary: `Clicar em ${fieldLabel} e digitar "${input.text.slice(0, 40)}"${input.pressEnter ? " + Enter" : ""}`,
      target: `${active?.title || "Windows"} -> ${fieldLabel}`,
      riskLevel: isSensitiveSubmit ? "high" : "medium",
      source: input.source,
      channel: input.channel,
      windowOverride: active,
      payload: {
        ref: input.ref,
        xPct: input.xPct,
        yPct: input.yPct,
        textPreview: input.text.slice(0, 60),
        pressEnter: Boolean(input.pressEnter),
      },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }

    const res = await this.worker.call("click_and_type", {
      ref: input.ref,
      x: input.x,
      y: input.y,
      xPct: input.xPct,
      yPct: input.yPct,
      targetHwnd: hwnd,
      targetWindow: input.targetWindow,
      text: input.text,
      selectAllFirst: Boolean(input.selectAllFirst),
      pressEnter: Boolean(input.pressEnter),
    });
    if (res["ok"]) {
      this.recorder?.recordStep({
        domain: "desktop",
        action: "desktop_type",
        params: { text: input.text, pressEnter: Boolean(input.pressEnter) },
        summary: `Digitar "${input.text.slice(0, 32)}"`,
      });
    }
    return res;
  }

  public async typeText(input: {
    readonly text: string;
    readonly targetWindow?: string | undefined;
    readonly pressEnter?: boolean | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const { info: active, hwnd } = await this.resolveTargetWindow(input.targetWindow);
    const riskLevel: ActionRiskLevel =
      HIGH_RISK_DESKTOP_TEXT.test(`${active?.title ?? ""} ${input.text}`)
        ? "high"
        : "medium";
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_type",
      summary: `Digitar "${input.text.slice(0, 40)}" na janela "${active?.title || "ativa"}"${input.pressEnter ? " e pressionar Enter" : ""}`,
      target: active?.title || "Windows",
      riskLevel,
      source: input.source,
      channel: input.channel,
      windowOverride: active,
      payload: { textPreview: input.text.slice(0, 60), pressEnter: Boolean(input.pressEnter) },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }
    const res = await this.worker.call("type_text", {
      text: input.text,
      targetHwnd: hwnd,
      targetWindow: input.targetWindow,
      pressEnter: Boolean(input.pressEnter),
    });
    if (res["ok"]) {
      this.recorder?.recordStep({
        domain: "desktop",
        action: "desktop_type",
        params: { text: input.text, pressEnter: Boolean(input.pressEnter) },
        summary: `Digitar "${input.text.slice(0, 32)}"`,
      });
    }
    return res;
  }

  public async pressHotkey(input: {
    readonly keys: readonly string[];
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const active = await this.getActiveWindow();
    const combo = input.keys.map((k) => k.toLowerCase()).join("+");
    const riskLevel: ActionRiskLevel = HIGH_RISK_HOTKEYS.has(combo) ? "high" : "medium";
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_hotkey",
      summary: `Enviar atalho ${combo} na janela "${active?.title || "ativa"}"`,
      target: `${active?.title || "Windows"} (${combo})`,
      riskLevel,
      source: input.source,
      channel: input.channel,
      windowOverride: active,
      payload: { keys: input.keys },
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }
    const res = await this.worker.call("press_hotkey", { keys: input.keys });
    if (res["ok"]) {
      this.recorder?.recordStep({
        domain: "desktop",
        action: "desktop_hotkey",
        params: { keys: [...input.keys] },
        summary: `Atalho ${combo}`,
      });
    }
    return res;
  }

  public async scroll(input: {
    readonly direction: "up" | "down";
    readonly amount?: number | undefined;
    readonly source: "voice" | "chat" | "api" | "mcp";
    readonly channel: "local_offline" | "cloud_mcp";
  }): Promise<Record<string, unknown>> {
    const active = await this.getActiveWindow();
    const decision = await this.gate.requestAuthorization({
      domain: "desktop",
      actionName: "desktop_scroll",
      summary: `Rolar para ${input.direction === "up" ? "cima" : "baixo"} na janela "${active?.title || "ativa"}"`,
      target: active?.title || "Windows",
      riskLevel: "low",
      source: input.source,
      channel: input.channel,
      windowOverride: active,
    });
    if (!decision.approved) {
      return { ok: false, gateStatus: decision.status, message: decision.reason };
    }
    return await this.worker.call("scroll", {
      direction: input.direction,
      amount: input.amount ?? 400,
    });
  }

  public dispose(): void {
    this.worker.dispose();
  }
}
