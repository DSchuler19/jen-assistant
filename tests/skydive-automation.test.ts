import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { VaultCipher } from "../src/crypto/cipher.js";
import { JenVault } from "../src/storage/vault.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { WindowShield, type ActiveWindowInfo } from "../src/privacy/window-shield.js";
import { ActionGate } from "../src/engines/action-gate.js";
import { BrowserAgent, type BrowserDriver } from "../src/engines/browser-agent.js";
import { DesktopAgent, type DesktopWorkerClient } from "../src/engines/desktop-agent.js";
import { RoutineRecorder } from "../src/engines/routine-recorder.js";
import { createJenLocalHttpServer } from "../src/api/local-server.js";

function createTestEnv() {
  const dir = mkdtempSync(join(tmpdir(), "jen-skydive-test-"));
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(dir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  return { dir, vault, gateway };
}

test("WindowShield blocks Veterinaria, banks, password managers, incognito, and airGapMode", () => {
  const { dir, vault, gateway } = createTestEnv();
  try {
    let activeWin: ActiveWindowInfo = {
      title: "GitHub - Google Chrome",
      processName: "chrome.exe",
    };
    const shield = new WindowShield(gateway, {
      activeWindowProvider: () => activeWin,
    });

    assert.equal(shield.evaluate({ channel: "cloud_mcp" }).allowed, true);

    activeWin = {
      title: "Prontuario_Rex.pdf - D:\\Jobs\\Vet\\clinica",
      processName: "Acrobat.exe",
    };
    const vetRes = shield.evaluate({ channel: "cloud_mcp" });
    assert.equal(vetRes.allowed, false);
    assert.equal(vetRes.code, "BLOCK_VETERINARIA_OFFLINE");

    activeWin = { title: "Cofre", processName: "Bitwarden.exe" };
    assert.equal(shield.evaluate({ channel: "cloud_mcp" }).code, "BLOCK_SENSITIVE_APP");

    activeWin = { title: "Nubank - Internet Banking", processName: "chrome.exe" };
    assert.equal(shield.evaluate({ channel: "cloud_mcp" }).code, "BLOCK_SENSITIVE_DOMAIN");

    activeWin = { title: "Pesquisa - Janela anônima", processName: "chrome.exe" };
    assert.equal(shield.evaluate({ channel: "cloud_mcp" }).code, "BLOCK_PRIVATE_BROWSER");

    activeWin = { title: "Figma - Projeto Logo", processName: "Figma.exe" };
    gateway.setAirGapMode(true, "local_offline");
    assert.equal(shield.evaluate({ channel: "cloud_mcp" }).code, "BLOCK_AIR_GAP");
  } finally {
    vault.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ActionGate enforces strict mode, session grants, mandatory HIGH risk confirmation, and kill-switch abort", async () => {
  const { dir, vault, gateway } = createTestEnv();
  try {
    const shield = new WindowShield(gateway, {
      activeWindowProvider: () => ({ title: "VS Code", processName: "Code.exe" }),
    });
    const gate = new ActionGate(shield, {
      auditPath: join(dir, "audit.jsonl"),
      defaultTimeoutMs: 5000,
    });

    // Low risk auto-approves
    const lowDecision = await gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_scroll",
      summary: "Rolar página",
      target: "https://example.com",
      riskLevel: "low",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(lowDecision.approved, true);
    assert.equal(lowDecision.autoApprovedBy, "low_risk");

    // Medium risk in strict mode waits for explicit approval
    const medPromise = gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_click",
      summary: "Clicar em Docs",
      target: "https://example.com",
      riskLevel: "medium",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(gate.getStatus().pendingCount, 1);
    const pendingId = gate.getStatus().pending[0]!.id;
    gate.approve(pendingId);
    const medDecision = await medPromise;
    assert.equal(medDecision.approved, true);

    // Session grant allows medium risk automatically, but NEVER high risk
    gate.setPermissionMode("session");
    gate.grantSession({ domain: "browser", scopePattern: "example.com", durationMinutes: 5 });
    const sessionMed = await gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_click",
      summary: "Clicar em Guia",
      target: "https://example.com/guide",
      riskLevel: "medium",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(sessionMed.approved, true);
    assert.equal(sessionMed.autoApprovedBy, "session_grant");

    let hookFired = false;
    gate.registerAbortHook(() => {
      hookFired = true;
    });

    const highPromise = gate.requestAuthorization({
      domain: "browser",
      actionName: "browser_type",
      summary: "Enviar formulário",
      target: "https://example.com/submit",
      riskLevel: "high",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(gate.getStatus().pendingCount, 1);

    const aborted = await gate.abortAll("Esc+Esc");
    assert.equal(aborted.abortedCount, 1);
    assert.equal(hookFired, true);
    assert.equal(gate.getStatus().activeGrants.length, 0);

    const highDecision = await highPromise;
    assert.equal(highDecision.approved, false);
    assert.equal(highDecision.status, "aborted");
  } finally {
    vault.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("BrowserAgent and DesktopAgent enforce ActionGate, WindowShield, and HTTP endpoints", async () => {
  const { dir, vault, gateway } = createTestEnv();
  try {
    let activeWin: ActiveWindowInfo = {
      title: "Google Chrome",
      processName: "chrome.exe",
    };
    const shield = new WindowShield(gateway, {
      activeWindowProvider: () => activeWin,
    });
    const gate = new ActionGate(shield, {
      auditPath: join(dir, "audit.jsonl"),
      defaultTimeoutMs: 5000,
    });

    let currentUrl = "about:blank";
    const fakePage = {
      url: () => currentUrl,
      title: async () => "Example Page",
      goto: async (u: string) => {
        currentUrl = u;
      },
      click: async () => {},
      fill: async () => {},
      keyboard: { press: async () => {}, type: async () => {} },
      mouse: { wheel: async () => {} },
      evaluate: async <T,>() =>
        ({
          elements: [
            {
              ref: 1,
              tag: "button",
              role: "button",
              text: "Pesquisar",
              selector: '[data-jen-ref="1"]',
            },
          ],
          textExcerpt: "Bem-vindo ao Example Page",
        }) as unknown as T,
      bringToFront: async () => {},
      isClosed: () => false,
    };

    const fakeDriver: BrowserDriver = {
      ensurePage: async () => fakePage,
      getActivePage: () => (currentUrl === "about:blank" ? null : fakePage),
      listTabs: async () => [{ index: 0, title: "Example Page", url: currentUrl }],
      focusTab: async () => true,
      close: async () => {},
    };

    const browserAgent = new BrowserAgent(gate, shield, { driver: fakeDriver });

    // Sensitive bank URL is blocked immediately
    const bankRes = await browserAgent.openUrl({
      url: "https://nubank.com.br",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(bankRes.ok, false);
    assert.equal(bankRes.gateStatus, "blocked");

    // Normal URL opens directly without nagging (low risk)
    const openRes = await browserAgent.openUrl({
      url: "https://example.com",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(openRes.ok, true);
    assert.equal(openRes.url, "https://example.com");

    const snap = await browserAgent.snapshot({ source: "voice", channel: "cloud_mcp" });
    assert.equal(snap.ok, true);
    assert.equal(snap.elements.length, 1);

    // DesktopAgent filters out Veterinaria windows & blocks screen capture on Vet window
    const fakeWorker: DesktopWorkerClient = {
      call: async (method) => {
        if (method === "active_window") return { ok: true, window: activeWin };
        if (method === "list_windows") {
          return {
            ok: true,
            windows: [
              { title: "VS Code", processName: "Code.exe" },
              { title: "Prontuário Veterinário - D:\\Jobs\\Vet", processName: "Acrobat.exe" },
            ],
          };
        }
        if (method === "capture_screen") {
          return { ok: true, mimeType: "image/jpeg", data: "ZmFrZQ==" };
        }
        return { ok: true };
      },
      abort: async () => {},
      dispose: () => {},
    };

    const desktopAgent = new DesktopAgent(gate, shield, { worker: fakeWorker });
    const listed = await desktopAgent.listWindows({ channel: "cloud_mcp" });
    assert.equal((listed["windows"] as unknown[]).length, 1);

    activeWin = {
      title: "Prontuário - D:\\Jobs\\Vet",
      processName: "Acrobat.exe",
    };
    const blockedFrame = await desktopAgent.captureSafeScreenFrame({ channel: "cloud_mcp" });
    assert.equal(blockedFrame["ok"], false);
    assert.equal(blockedFrame["blocked"], true);

    // HTTP endpoints check
    const server = createJenLocalHttpServer(gateway, {
      enableHybridBrain: false,
      windowShield: shield,
      actionGate: gate,
      browserAgent,
      desktopAgent,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    try {
      const statusRes = await fetch(`http://127.0.0.1:${port}/api/automation/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as { ok: boolean; gate: { permissionMode: string } };
      assert.equal(statusJson.ok, true);
      assert.equal(statusJson.gate.permissionMode, "strict");

      const abortRes = await fetch(`http://127.0.0.1:${port}/api/automation/abort`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "teste" }),
      });
      assert.equal(abortRes.status, 200);
    } finally {
      server.close();
    }
  } finally {
    vault.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Tutor Visual mode highlights without moving mouse, and RoutineRecorder records/replays deterministically", async () => {
  const { dir, vault, gateway } = createTestEnv();
  try {
    const shield = new WindowShield(gateway, {
      activeWindowProvider: () => ({ title: "Figma", processName: "Figma.exe" }),
    });
    const gate = new ActionGate(shield, {
      auditPath: join(dir, "audit.jsonl"),
      defaultTimeoutMs: 5000,
    });
    const recorder = new RoutineRecorder({
      storePath: join(dir, "routines.json"),
    });

    const calledMethods: string[] = [];
    const fakeWorker: DesktopWorkerClient = {
      call: async (method) => {
        calledMethods.push(method);
        if (method === "active_window") {
          return { ok: true, window: { title: "Figma", processName: "Figma.exe" } };
        }
        if (method === "highlight_point") {
          return { ok: true, tutorOverlay: true, message: "Destaque exibido." };
        }
        return { ok: true, x: 200, y: 300 };
      },
      abort: async () => {},
      dispose: () => {},
    };

    const desktopAgent = new DesktopAgent(gate, shield, {
      worker: fakeWorker,
      recorder,
    });

    // 1. Modo Tutor Visual: click redireciona para highlight_point (sem mover mouse)
    gate.setPermissionMode("tutor");
    const tutorRes = await desktopAgent.click({
      x: 200,
      y: 300,
      description: "Botão Exportar",
      source: "voice",
      channel: "cloud_mcp",
    });
    assert.equal(tutorRes["ok"], true);
    assert.equal(tutorRes["tutorOverlay"], true);
    assert.equal(calledMethods.includes("highlight_point"), true);
    assert.equal(calledMethods.includes("click"), false);

    // 2. RoutineRecorder: gravação e replay 0-LLM
    gate.setPermissionMode("session");
    gate.grantSession({ domain: "desktop", scopePattern: "*", durationMinutes: 5 });
    recorder.startRecording("Exportar Arte");

    await desktopAgent.focusWindow({
      query: "Figma",
      source: "voice",
      channel: "local_offline",
    });
    await desktopAgent.click({
      x: 200,
      y: 300,
      description: "Botão Exportar",
      source: "voice",
      channel: "local_offline",
    });

    const saved = recorder.stopRecording();
    assert.ok(saved);
    assert.equal(saved.steps.length, 2);

    const replayed: string[] = [];
    const replayRes = await recorder.replayRoutine("Exportar Arte", async (step) => {
      replayed.push(step.action);
      return { ok: true };
    });
    assert.equal(replayRes.ok, true);
    assert.deepEqual(replayed, ["desktop_focus_window", "desktop_click"]);
  } finally {
    vault.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
