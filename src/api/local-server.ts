import { existsSync, readFileSync, statSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { extname, join, resolve } from "node:path";
import { JenChatAgent } from "../engines/chat-agent.js";
import { JenOrchestrator } from "../engines/orchestrator.js";
import { PcActionsEngine, type WorkModeId } from "../engines/pc-actions.js";
import { TeamProjectRunner, type TeamJobSnapshot, type TeamTaskStep } from "../engines/team-runner.js";
import { WorkspaceManager } from "../engines/workspace-manager.js";
import { WindowShield } from "../privacy/window-shield.js";
import { ActionGate, type AutomationDomain, type PermissionMode } from "../engines/action-gate.js";
import { BrowserAgent } from "../engines/browser-agent.js";
import { DesktopAgent } from "../engines/desktop-agent.js";
import { RoutineRecorder } from "../engines/routine-recorder.js";
import type { LocalPdfReader } from "../engines/pdf-reader.js";
import { truncateAtWord } from "../engines/producer.js";
import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import { attachGeminiLiveSession } from "../voice/gemini-live-bridge.js";
import {
  GEMINI_LIVE_MODELS,
  GEMINI_TTS_MODELS,
  GEMINI_VOICE_CATALOG,
  type LocalTtsEngine,
} from "../voice/local-tts.js";
import type { LocalVoiceEngine } from "../voice/local-voice.js";
import {
  type LocalWebSocketConnection,
  upgradeLocalWebSocket,
} from "../voice/ws-server.js";
import type {
  Compartment,
  ItemKind,
  ItemStatus,
  OpportunityStage,
  Priority,
} from "../types.js";
import {
  COMPARTMENTS,
  ITEM_KINDS,
  ITEM_STATUSES,
  OPPORTUNITY_STAGES,
  PRIORITIES,
} from "../types.js";

const ALLOWED_ORIGINS = new Set<string>([
  "http://127.0.0.1:47831",
  "http://localhost:47831",
  "http://127.0.0.1:5179",
  "http://localhost:5179",
  "tauri://localhost",
  "http://tauri.localhost",
]);

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Audio-Format, X-File-Name");
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 1024 * 256;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new Error("Payload muito grande.");
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw.length === 0) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("JSON inválido.");
  }
  return parsed as Record<string, unknown>;
}

async function readBinaryBody(
  req: IncomingMessage,
  maxBytes = 10 * 1024 * 1024
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new Error("Áudio grande demais (limite de 10 MB).");
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}

function asCompartment(v: unknown): Compartment | undefined {
  return typeof v === "string" && (COMPARTMENTS as readonly string[]).includes(v)
    ? (v as Compartment)
    : undefined;
}
function asKind(v: unknown): ItemKind | undefined {
  return typeof v === "string" && (ITEM_KINDS as readonly string[]).includes(v)
    ? (v as ItemKind)
    : undefined;
}
function asStatus(v: unknown): ItemStatus | undefined {
  return typeof v === "string" && (ITEM_STATUSES as readonly string[]).includes(v)
    ? (v as ItemStatus)
    : undefined;
}
function asPriority(v: unknown): Priority | undefined {
  return typeof v === "string" && (PRIORITIES as readonly string[]).includes(v)
    ? (v as Priority)
    : undefined;
}
function asStage(v: unknown): OpportunityStage | undefined {
  return typeof v === "string" &&
    (OPPORTUNITY_STAGES as readonly string[]).includes(v)
    ? (v as OpportunityStage)
    : undefined;
}
function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}
function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function tryServeStatic(
  staticDir: string | undefined,
  pathname: string,
  res: ServerResponse
): boolean {
  if (!staticDir || !existsSync(staticDir)) {
    return false;
  }

  const rootResolved = resolve(staticDir);
  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let targetPath = resolve(rootResolved, relPath);

  if (!targetPath.startsWith(rootResolved)) {
    return false;
  }

  if (!existsSync(targetPath) || statSync(targetPath).isDirectory()) {
    targetPath = join(rootResolved, "index.html");
    if (!existsSync(targetPath)) {
      return false;
    }
  }

  const ext = extname(targetPath).toLowerCase();
  res.statusCode = 200;
  res.setHeader(
    "Content-Type",
    MIME_TYPES[ext] ?? "application/octet-stream"
  );
  res.end(readFileSync(targetPath));
  return true;
}

export function createJenLocalHttpServer(
  gateway: PrivacyGateway,
  options: {
    readonly staticDir?: string | undefined;
    readonly projectsRoot?: string | undefined;
    readonly voiceEngine?: LocalVoiceEngine | undefined;
    readonly ttsEngine?: LocalTtsEngine | undefined;
    readonly pdfReader?: LocalPdfReader | undefined;
    readonly enableHybridBrain?: boolean | undefined;
    readonly pcActions?: PcActionsEngine | undefined;
    readonly workspaceManager?: WorkspaceManager | undefined;
    readonly windowShield?: WindowShield | undefined;
    readonly actionGate?: ActionGate | undefined;
    readonly browserAgent?: BrowserAgent | undefined;
    readonly desktopAgent?: DesktopAgent | undefined;
    readonly routineRecorder?: RoutineRecorder | undefined;
  } = {}
): Server {
  const orchestrator = new JenOrchestrator(gateway);
  const { secretary, producer, focus, revenue } = orchestrator;
  const resolvedProjectsRoot = options.projectsRoot ?? join(process.cwd(), "projetos");
  const pcActions = options.pcActions ?? new PcActionsEngine(resolvedProjectsRoot);
  const workspaceManager =
    options.workspaceManager ?? new WorkspaceManager(pcActions, gateway);
  const windowShield =
    options.windowShield ?? new WindowShield(gateway, { autoVetLock: false });
  const actionGate = options.actionGate ?? new ActionGate(windowShield);
  if (!options.actionGate) {
    actionGate.setPermissionMode("fluid");
  }
  const routineRecorder = options.routineRecorder ?? new RoutineRecorder();
  actionGate.registerAbortHook(() => {
    routineRecorder.abortReplay();
  });
  const browserAgent =
    options.browserAgent ?? new BrowserAgent(actionGate, windowShield, { recorder: routineRecorder });
  const desktopAgent =
    options.desktopAgent ?? new DesktopAgent(actionGate, windowShield, { recorder: routineRecorder });
  const chatAgent = new JenChatAgent(
    orchestrator,
    resolvedProjectsRoot,
    options.enableHybridBrain === false ? undefined : gateway,
    {
      pcActions,
      workspaceManager,
      pdfReader: options.pdfReader,
      actionGate,
      browserAgent,
      desktopAgent,
      routineRecorder,
    }
  );
  const teamRunner =
    chatAgent.getHybridBrain()?.getTeamRunner() ??
    new TeamProjectRunner(gateway, orchestrator, resolvedProjectsRoot);
  const voiceEngine = options.voiceEngine;
  const ttsEngine = options.ttsEngine;
  const pdfReader = options.pdfReader;
  const sseClients = new Set<ServerResponse>();
  const activeLiveSockets = new Set<LocalWebSocketConnection>();

  interface JenActivityEvent {
    id: string;
    ts: number;
    state:
      | "idle"
      | "listening"
      | "transcribing"
      | "thinking"
      | "executing"
      | "speaking"
      | "done"
      | "error";
    assistant: "jen" | "secretary" | "producer" | "coach" | "finance" | "privacy";
    message: string;
    delegatedTo?: readonly string[];
    actionsTaken?: readonly string[];
    offlineOnly?: boolean;
  }

  const recentActivities: JenActivityEvent[] = [];

  const inferAssistant = (delegatedTo?: readonly string[]): JenActivityEvent["assistant"] => {
    const joined = (delegatedTo ?? []).join(" ").toLowerCase();
    if (joined.includes("financ") || joined.includes("caixa") || joined.includes("receita")) {
      return "finance";
    }
    if (joined.includes("coach") || joined.includes("foco")) return "coach";
    if (joined.includes("produt") || joined.includes("conte")) return "producer";
    if (joined.includes("privac") || joined.includes("porteiro")) return "privacy";
    if (joined.includes("secret")) return "secretary";
    return "jen";
  };

  const broadcastRaw = (eventName: string, data: unknown): void => {
    if (sseClients.size === 0) return;
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  actionGate.onEvent((evt) => {
    broadcastRaw("automation_event", evt);
  });

  const broadcastActivity = (
    input: Omit<JenActivityEvent, "id" | "ts">
  ): JenActivityEvent => {
    const evt: JenActivityEvent = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      ...input,
    };
    recentActivities.unshift(evt);
    if (recentActivities.length > 25) {
      recentActivities.length = 25;
    }
    broadcastRaw("activity", evt);
    return evt;
  };

  const broadcastStateChange = (reason: string): void => {
    broadcastRaw("state", { reason, ts: Date.now() });
  };

  const broadcastTeamJob = (job: TeamJobSnapshot): void => {
    broadcastRaw("team_job", job);
  };

  teamRunner.setJobListener((job) => {
    broadcastTeamJob(job);
    const activeStep = job.steps[job.currentStepIndex];
    if (job.status === "running" && activeStep && activeStep.status === "running") {
      broadcastActivity({
        state: "executing",
        assistant: "producer",
        message: `Subagente ${activeStep.stepNumber}/${job.totalSteps} (${activeStep.specialistName}) trabalhando em "${job.projectName}"...`,
      });
    } else if (job.status === "completed") {
      broadcastActivity({
        state: "done",
        assistant: "producer",
        message: job.summary ?? `Equipe concluída para "${job.projectName}".`,
      });
      broadcastStateChange("team_job_completed");
    } else if (job.status === "failed") {
      broadcastActivity({
        state: "error",
        assistant: "producer",
        message: job.error ?? `Falha na equipe "${job.projectName}".`,
      });
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(": ping\n\n");
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25000);
  heartbeat.unref();

  const server = createServer(async (req, res) => {
    setCorsHeaders(req, res);

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    try {
      if (!pathname.startsWith("/api/")) {
        if (method === "GET" && tryServeStatic(options.staticDir, pathname, res)) {
          return;
        }
        sendJson(res, 404, { ok: false, message: "Rota não encontrada." });
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        const brainCfg = gateway.getAiBrainConfig();
        const isAirGap = gateway.getStatusOverview().settings.airGapMode;
        sendJson(res, 200, {
          ok: true,
          service: "jen-unified-core",
          version: "1.4.0",
          voice: voiceEngine?.getStatus() ?? {
            available: false,
            ready: false,
            loading: false,
            model: "small",
            error: null,
          },
          ttsAvailable: ttsEngine?.isInstalled(gateway) ?? false,
          liveAvailable: brainCfg.hasGeminiKey && !isAirGap,
          speech: {
            ttsModel: brainCfg.geminiTtsModel,
            liveModel: brainCfg.geminiLiveModel,
            voiceName: brainCfg.geminiVoiceName,
          },
        });
        return;
      }

      if (method === "GET" && pathname === "/api/voice/catalog") {
        sendJson(res, 200, {
          ok: true,
          data: {
            voices: GEMINI_VOICE_CATALOG,
            ttsModels: GEMINI_TTS_MODELS,
            liveModels: GEMINI_LIVE_MODELS,
          },
        });
        return;
      }

      if (method === "POST" && pathname === "/api/voice/speak") {
        if (!ttsEngine) {
          sendJson(res, 200, { ok: false, blocked: true, reason: "Voz da Jen não configurada." });
          return;
        }
        const body = await readJsonBody(req);
        const text = asString(body["text"]);
        const compartment = asString(body["compartment"]);
        const voiceName = asString(body["voiceName"]);
        const ttsModel = asString(body["ttsModel"]);
        if (!text) {
          sendJson(res, 400, { ok: false, message: "Texto vazio." });
          return;
        }
        const synth = await ttsEngine.synthesize(text, gateway, compartment, {
          voiceName,
          ttsModel,
        });
        if (synth.mode === "offline_blocked") {
          broadcastActivity({
            state: "done",
            assistant: "privacy",
            message: "Escudo offline manteve a resposta silenciosa na nuvem (100% local).",
            offlineOnly: true,
          });
          sendJson(res, 200, { ok: false, blocked: true, reason: synth.reason });
          return;
        }
        broadcastActivity({
          state: "speaking",
          assistant: "jen",
          message:
            synth.provider === "gemini_tts"
              ? `Falando com ${synth.model} (voz ${synth.voice})...`
              : "Respondendo por voz neural backup (Edge TTS)...",
        });
        res.statusCode = 200;
        res.setHeader("Content-Type", synth.mimeType);
        res.setHeader("X-Jen-Tts-Provider", synth.provider);
        res.setHeader("X-Jen-Tts-Model", synth.model);
        res.setHeader("X-Jen-Tts-Voice", synth.voice);
        res.setHeader("Cache-Control", "no-store");
        res.end(synth.audio);
        return;
      }

      if (method === "POST" && pathname === "/api/files/read") {
        if (!pdfReader) {
          sendJson(res, 503, { ok: false, message: "Leitor de arquivos local indisponível." });
          return;
        }
        const fileBuf = await readBinaryBody(req, 15 * 1024 * 1024);
        const rawHeaderName =
          typeof req.headers["x-file-name"] === "string"
            ? decodeURIComponent(req.headers["x-file-name"])
            : "documento.pdf";
        const requestedCompartment = asCompartment(url.searchParams.get("compartment"));
        broadcastActivity({
          state: "executing",
          assistant: "secretary",
          message: `Lendo "${rawHeaderName}" 100% offline no seu computador...`,
          offlineOnly: true,
        });
        const doc = await pdfReader.readBuffer(fileBuf, rawHeaderName);
        const summaryText = `Documento lido localmente (${doc.fileName}, ${doc.pageCount} pág.): ${doc.highlights.slice(0, 4).join(" | ")}`;
        const captured = secretary.smartCapture(summaryText, "local_offline", {
          compartment: requestedCompartment,
        });
        const savedCompartment =
          captured.data?.inferredCompartment ?? requestedCompartment ?? "secretaria";
        const bullets = doc.highlights.slice(0, 5).map((h) => `• ${h}`).join("\n");
        const replyText = `Li "${doc.fileName}" 100% no seu computador (${doc.pageCount} página(s)) e salvei o resumo na gaveta "${savedCompartment}":\n\n${bullets || "(Documento sem texto selecionável)"}`;
        gateway.appendChatMessage({
          sender: "user",
          text: `Arquivo local: ${doc.fileName}`,
        });
        gateway.appendChatMessage({
          sender: "jen",
          text: replyText,
          delegatedTo: ["Secretária de Rotina (Leitor Offline)"],
          actionsTaken: [
            `Arquivo lido 100% offline: ${doc.fileName}`,
            `Salvo em ${savedCompartment}`,
          ],
        });
        broadcastActivity({
          state: "done",
          assistant: "secretary",
          message: `Arquivo "${doc.fileName}" lido offline e salvo em ${savedCompartment}.`,
          offlineOnly: savedCompartment === "veterinaria",
        });
        broadcastStateChange("file_read");
        sendJson(res, 200, {
          ok: true,
          data: {
            ...doc,
            savedCompartment,
            savedItemId: captured.data?.item.id ?? null,
          },
        });
        return;
      }

      if (method === "GET" && pathname === "/api/brain/status") {
        const cfg = gateway.getAiBrainConfig();
        let ollamaOnline = false;
        let ollamaModels: string[] = [];
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 1200);
          const r = await fetch("http://127.0.0.1:11434/api/tags", { signal: ctrl.signal });
          clearTimeout(t);
          if (r.ok) {
            const j = (await r.json()) as { models?: Array<{ name?: string }> };
            ollamaOnline = true;
            ollamaModels = (j.models ?? []).map((m) => m.name ?? "").filter(Boolean);
          }
        } catch {
          ollamaOnline = false;
        }
        sendJson(res, 200, {
          ok: true,
          data: {
            ...cfg,
            ollamaOnline,
            ollamaModels,
            airGapMode: gateway.getStatusOverview().settings.airGapMode,
          },
        });
        return;
      }

      if (method === "GET" && pathname === "/api/brain/models") {
        // Apenas os modelos modernos da geração Gemini 4 e 3.8 que operam sem cobrança extra (nível gratuito)
        const curatedModernFreeModels = [
          {
            id: "gemini-4-helium",
            label: "Gemini 4 Helium (Mais recente — Recomendado)",
          },
          {
            id: "gemini-helium",
            label: "Gemini Helium (Alias estável — Grátis no AI Studio)",
          },
          {
            id: "gemini-4-neon",
            label: "Gemini 4 Neon (Equilíbrio entre inteligência e velocidade)",
          },
          {
            id: "gemini-4-hydrogen",
            label: "Gemini 4 Hydrogen (Rápido para agentes — Grátis)",
          },
          {
            id: "gemini-3.8-flash",
            label: "Gemini 3.8 Flash (Estável e veloz — Grátis)",
          },
        ];

        const apiKey = gateway.getGeminiApiKeyInternal();
        if (!apiKey) {
          sendJson(res, 200, { ok: true, live: false, data: curatedModernFreeModels });
          return;
        }

        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 5000);
          const mRes = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
            {
              headers: { "x-goog-api-key": apiKey },
              signal: ctrl.signal,
            }
          );
          clearTimeout(t);
          if (!mRes.ok) {
            sendJson(res, 200, { ok: true, live: false, data: curatedModernFreeModels });
            return;
          }
          const mJson = (await mRes.json()) as {
            models?: Array<{
              name?: string;
              displayName?: string;
              supportedGenerationMethods?: string[];
            }>;
          };
          const liveIds = new Set(
            (mJson.models ?? [])
              .filter(
                (m) =>
                  m.name?.startsWith("models/gemini") &&
                  (m.supportedGenerationMethods ?? []).includes("generateContent")
              )
              .map((m) => (m.name ?? "").replace(/^models\//, ""))
          );

          const filtered = curatedModernFreeModels.filter((m) => liveIds.has(m.id));
          sendJson(res, 200, {
            ok: true,
            live: true,
            data: filtered.length > 0 ? filtered : curatedModernFreeModels,
          });
        } catch {
          sendJson(res, 200, { ok: true, live: false, data: curatedModernFreeModels });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/brain/config") {
        const body = await readJsonBody(req);
        const out = gateway.setAiBrainConfig(
          {
            geminiApiKey:
              typeof body["geminiApiKey"] === "string" ? body["geminiApiKey"] : undefined,
            geminiModel: asString(body["geminiModel"]),
            ollamaModel: asString(body["ollamaModel"]),
            geminiTtsModel: asString(body["geminiTtsModel"]),
            geminiLiveModel: asString(body["geminiLiveModel"]),
            geminiVoiceName: asString(body["geminiVoiceName"]),
          },
          "local_offline"
        );
        broadcastStateChange("brain_config");
        sendJson(res, 200, out);
        return;
      }

      if (method === "GET" && pathname === "/api/pc/projects") {
        sendJson(res, 200, { ok: true, data: pcActions.listProjects() });
        return;
      }

      if (method === "POST" && pathname === "/api/pc/open") {
        const body = await readJsonBody(req);
        const opened = pcActions.openInExplorer(asString(body["project"]));
        sendJson(res, 200, { ok: true, data: opened });
        return;
      }

      if (method === "GET" && pathname === "/api/pc/roots") {
        sendJson(res, 200, { ok: true, data: pcActions.getAllowedRoots() });
        return;
      }

      if (method === "POST" && pathname === "/api/pc/roots") {
        const body = await readJsonBody(req);
        const folderPath = asString(body["path"]) ?? "";
        try {
          const out = pcActions.authorizeRoot(folderPath);
          sendJson(res, 200, { ok: true, data: out });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/pc/open-file") {
        const body = await readJsonBody(req);
        const target = asString(body["pathOrName"]) ?? asString(body["path"]) ?? "";
        try {
          const opened = pcActions.openFileOnPc(target);
          sendJson(res, 200, { ok: true, data: opened });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/pc/list-dir") {
        const body = await readJsonBody(req);
        const target = asString(body["pathOrName"]) ?? asString(body["path"]);
        const maxEntries = typeof body["maxEntries"] === "number" ? body["maxEntries"] : 60;
        try {
          const listing = pcActions.listDirectory(target, maxEntries);
          sendJson(res, 200, { ok: true, data: listing });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/pc/read-file") {
        const body = await readJsonBody(req);
        const target = asString(body["pathOrName"]) ?? asString(body["path"]) ?? "";
        const maxChars = typeof body["maxChars"] === "number" ? body["maxChars"] : 12000;
        const channel = body["channel"] === "cloud_mcp" ? "cloud_mcp" : "local_offline";
        const readRes = await pcActions.readLocalFile(target, {
          maxChars,
          pdfReader,
          channel,
        });
        sendJson(res, readRes.ok ? 200 : readRes.blocked ? 403 : 400, readRes);
        return;
      }

      if (method === "GET" && pathname === "/api/pc/apps") {
        sendJson(res, 200, { ok: true, data: pcActions.listAllowedApps() });
        return;
      }

      if (method === "POST" && pathname === "/api/pc/launch-app") {
        const body = await readJsonBody(req);
        const workMode = asString(body["workMode"]);
        const target = asString(body["targetPathOrProject"]);
        try {
          if (
            workMode === "design" ||
            workMode === "dev" ||
            workMode === "conteudo" ||
            workMode === "foco"
          ) {
            const modeRes = pcActions.activateWorkMode(workMode as WorkModeId, target);
            sendJson(res, 200, { ok: true, data: modeRes });
            return;
          }
          const appName = asString(body["appName"]) ?? "";
          const launched = pcActions.launchApp(appName, target);
          sendJson(res, 200, { ok: true, data: launched });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "GET" && pathname === "/api/workspaces") {
        const area = url.searchParams.get("area") ?? undefined;
        const query = url.searchParams.get("query") ?? undefined;
        sendJson(res, 200, {
          ok: true,
          data: workspaceManager.listWorkspaces({ area, query }),
          allowedRoots: pcActions.getAllowedRoots(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/workspaces") {
        const body = await readJsonBody(req);
        const pathArg = asString(body["path"]) ?? "";
        const name = asString(body["name"]);
        const area = asString(body["area"]);
        const notes = asString(body["notes"]);
        const tags = Array.isArray(body["tags"])
          ? body["tags"].filter((t): t is string => typeof t === "string")
          : undefined;
        const nextActions = Array.isArray(body["nextActions"])
          ? body["nextActions"].filter((t): t is string => typeof t === "string")
          : undefined;
        try {
          const registered = workspaceManager.registerWorkspace({
            path: pathArg,
            name,
            area,
            notes,
            tags,
            nextActions,
          });
          sendJson(res, 200, { ok: true, data: registered });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "GET" && pathname === "/api/workspaces/inspect") {
        const project = url.searchParams.get("project") ?? "";
        const channel = url.searchParams.get("channel") === "cloud_mcp" ? "cloud_mcp" : "local_offline";
        const inspected = workspaceManager.inspectWorkspace(project, channel);
        sendJson(res, inspected.ok ? 200 : inspected.blocked ? 403 : 404, inspected);
        return;
      }

      if (method === "POST" && pathname === "/api/workspaces/open") {
        const body = await readJsonBody(req);
        const project = asString(body["project"]) ?? "";
        const rawTarget = asString(body["target"]);
        const target =
          rawTarget === "antigravity_ide" || rawTarget === "vscode" || rawTarget === "explorer"
            ? rawTarget
            : "antigravity";
        try {
          const opened = workspaceManager.openWorkspace(project, target);
          sendJson(res, 200, { ok: true, data: opened });
        } catch (err) {
          sendJson(res, 400, { ok: false, message: err instanceof Error ? err.message : String(err) });
        }
        return;
      }

      if (method === "POST" && pathname === "/api/workspaces/sync") {
        const body = await readJsonBody(req);
        const project = asString(body["project"]) ?? "";
        const summary = asString(body["summary"]) ?? "";
        const nextAction = asString(body["nextAction"]);
        const compartment = asCompartment(body["compartment"]);
        const channel = body["channel"] === "cloud_mcp" ? "cloud_mcp" : "local_offline";
        const synced = workspaceManager.syncProjectUpdate(
          { project, summary, nextAction, compartment },
          channel
        );
        if (synced.ok) broadcastStateChange("workspace_sync");
        sendJson(res, synced.ok ? 200 : synced.blocked ? 403 : 400, synced);
        return;
      }

      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        res.write(
          `event: connected\ndata: ${JSON.stringify({
            ts: Date.now(),
            recentActivities: recentActivities.slice(0, 12),
          })}\n\n`
        );
        sseClients.add(res);
        req.on("close", () => {
          sseClients.delete(res);
        });
        return;
      }

      if (method === "POST" && pathname === "/api/voice/trigger") {
        broadcastRaw("voice_trigger", { ts: Date.now() });
        sendJson(res, 200, { ok: true });
        return;
      }

      // === Modo Skydive: Trava de Autorização, Kill-Switch, Browser & Desktop ===
      if (method === "GET" && pathname === "/api/automation/status") {
        sendJson(res, 200, {
          ok: true,
          gate: actionGate.getStatus(),
          browser: browserAgent.getStatus(),
          routines: routineRecorder.getStatus(),
          vetLockActive: windowShield.isVetLockActive(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/vet-lock") {
        const body = await readJsonBody(req);
        const locked = Boolean(body["locked"]);
        windowShield.setVetLock(locked);
        broadcastRaw("automation_event", {
          type: "vet_lock_changed",
          locked,
          ts: Date.now(),
        });
        sendJson(res, 200, { ok: true, vetLockActive: locked });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/mode") {
        const body = await readJsonBody(req);
        const rawMode = asString(body["mode"]);
        const mode: PermissionMode =
          rawMode === "fluid" || rawMode === "session" || rawMode === "tutor"
            ? rawMode
            : "strict";
        actionGate.setPermissionMode(mode);
        sendJson(res, 200, { ok: true, mode, gate: actionGate.getStatus() });
        return;
      }

      if (method === "GET" && pathname === "/api/automation/routines") {
        sendJson(res, 200, { ok: true, ...routineRecorder.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/routines/record/start") {
        const body = await readJsonBody(req);
        const name = asString(body["name"]) || "Rotina Rápida";
        const started = routineRecorder.startRecording(name);
        broadcastRaw("automation_event", { type: "routine_recording_started", name: started.name, ts: Date.now() });
        sendJson(res, 200, { ok: true, ...started, routines: routineRecorder.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/routines/record/stop") {
        const saved = routineRecorder.stopRecording();
        broadcastRaw("automation_event", { type: "routine_recording_stopped", saved: Boolean(saved), ts: Date.now() });
        sendJson(res, 200, {
          ok: true,
          saved,
          message: saved
            ? `Rotina "${saved.name}" salva com ${saved.steps.length} passo(s).`
            : "Gravação encerrada sem passos registrados.",
          routines: routineRecorder.getStatus(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/routines/replay") {
        const body = await readJsonBody(req);
        const idOrName =
          asString(body["idOrName"]) ?? asString(body["id"]) ?? asString(body["name"]) ?? "";
        const replay = await routineRecorder.replayRoutine(idOrName, async (step) => {
          if (step.domain === "browser") {
            if (step.action === "browser_open_url") {
              return await browserAgent.openUrl({
                url: asString(step.params["url"]) ?? "",
                source: "api",
                channel: "local_offline",
              });
            }
            if (step.action === "browser_click") {
              return await browserAgent.click({
                selector: asString(step.params["selector"]) || undefined,
                description: asString(step.params["description"]) || undefined,
                source: "api",
                channel: "local_offline",
              });
            }
            if (step.action === "browser_type") {
              return await browserAgent.typeText({
                selector: asString(step.params["selector"]) || undefined,
                text: asString(step.params["text"]) ?? "",
                submit: Boolean(step.params["submit"]),
                source: "api",
                channel: "local_offline",
              });
            }
          } else {
            if (step.action === "desktop_focus_window") {
              const out = await desktopAgent.focusWindow({
                query: asString(step.params["query"]) ?? "",
                source: "api",
                channel: "local_offline",
              });
              return { ok: Boolean(out["ok"]), message: typeof out["message"] === "string" ? out["message"] : undefined };
            }
            if (step.action === "desktop_click") {
              const out = await desktopAgent.click({
                x: typeof step.params["x"] === "number" ? step.params["x"] : undefined,
                y: typeof step.params["y"] === "number" ? step.params["y"] : undefined,
                description: asString(step.params["description"]) || undefined,
                source: "api",
                channel: "local_offline",
              });
              return { ok: Boolean(out["ok"]), message: typeof out["message"] === "string" ? out["message"] : undefined };
            }
            if (step.action === "desktop_type") {
              const out = await desktopAgent.typeText({
                text: asString(step.params["text"]) ?? "",
                pressEnter: Boolean(step.params["pressEnter"]),
                source: "api",
                channel: "local_offline",
              });
              return { ok: Boolean(out["ok"]), message: typeof out["message"] === "string" ? out["message"] : undefined };
            }
            if (step.action === "desktop_hotkey") {
              const keys = Array.isArray(step.params["keys"])
                ? step.params["keys"].map((k) => String(k))
                : [];
              const out = await desktopAgent.pressHotkey({
                keys,
                source: "api",
                channel: "local_offline",
              });
              return { ok: Boolean(out["ok"]), message: typeof out["message"] === "string" ? out["message"] : undefined };
            }
          }
          return { ok: false, message: `Passo não suportado no replay: ${step.action}` };
        });
        sendJson(res, replay.ok ? 200 : 400, replay);
        return;
      }

      if (method === "DELETE" && pathname === "/api/automation/routines") {
        const body = await readJsonBody(req);
        const id = asString(body["id"]);
        const removed = id ? routineRecorder.deleteRoutine(id) : false;
        sendJson(res, removed ? 200 : 404, { ok: removed, routines: routineRecorder.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/grant") {
        const body = await readJsonBody(req);
        const rawDomain = asString(body["domain"]);
        const domain: AutomationDomain =
          rawDomain === "desktop" || rawDomain === "screen" ? rawDomain : "browser";
        const scopePattern = asString(body["scopePattern"]) || "*";
        const durationMinutes =
          typeof body["durationMinutes"] === "number" ? body["durationMinutes"] : 10;
        const grant = actionGate.grantSession({ domain, scopePattern, durationMinutes });
        actionGate.setPermissionMode("session");
        sendJson(res, 200, { ok: true, grant, gate: actionGate.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/approve") {
        const body = await readJsonBody(req);
        const id = asString(body["id"]);
        const reason = asString(body["reason"]) || "Aprovado pelo usuário no HUD.";
        const decided = id
          ? actionGate.approve(id, reason)
          : actionGate.approveLatestPending(reason);
        if (!decided) {
          sendJson(res, 404, { ok: false, message: "Ação pendente não encontrada." });
          return;
        }
        sendJson(res, 200, { ok: true, action: decided, gate: actionGate.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/reject") {
        const body = await readJsonBody(req);
        const id = asString(body["id"]);
        const reason = asString(body["reason"]) || "Recusado pelo usuário no HUD.";
        const decided = id ? actionGate.reject(id, reason) : null;
        if (!decided) {
          sendJson(res, 404, { ok: false, message: "Ação pendente não encontrada." });
          return;
        }
        sendJson(res, 200, { ok: true, action: decided, gate: actionGate.getStatus() });
        return;
      }

      if (method === "POST" && pathname === "/api/automation/abort") {
        const body = await readJsonBody(req);
        const reason =
          asString(body["reason"]) || "Kill-switch acionado pelo usuário.";
        const result = await actionGate.abortAll(reason);
        sendJson(res, 200, { ok: true, ...result, gate: actionGate.getStatus() });
        return;
      }

      if (method === "GET" && pathname === "/api/automation/screen-frame") {
        const monParam = Number.parseInt(url.searchParams.get("monitor") ?? "2", 10);
        const monitorIndex = Number.isFinite(monParam) && monParam >= 1 ? monParam : 2;
        const skipIfUnchanged = url.searchParams.get("diff") === "1";
        const frame = await desktopAgent.captureSafeScreenFrame({
          channel: "cloud_mcp",
          maxWidth: 1024,
          quality: 68,
          monitorIndex,
          skipIfUnchanged,
        });
        sendJson(res, frame["ok"] ? 200 : 403, frame);
        return;
      }

      if (method === "POST" && pathname === "/api/browser/session") {
        const body = await readJsonBody(req);
        const action = asString(body["action"]);
        if (action === "close") {
          await browserAgent.closeSession();
          sendJson(res, 200, { ok: true, browser: browserAgent.getStatus() });
          return;
        }
        const mode = asString(body["mode"]) === "cdp" ? "cdp" : "dedicated";
        const cdpUrl = asString(body["cdpUrl"]) || undefined;
        browserAgent.configureSession({ mode, cdpUrl });
        sendJson(res, 200, { ok: true, browser: browserAgent.getStatus() });
        return;
      }

      if (method === "GET" && pathname === "/api/voice/status") {
        sendJson(
          res,
          200,
          voiceEngine?.getStatus() ?? {
            available: false,
            ready: false,
            loading: false,
            model: "base",
            error: "Ouvido offline não conectado ao servidor.",
          }
        );
        return;
      }

      if (method === "POST" && pathname === "/api/voice") {
        if (!voiceEngine) {
          sendJson(res, 503, {
            ok: false,
            message: "Ouvido offline não está ativo neste servidor.",
          });
          return;
        }
        const audioBuffer = await readBinaryBody(req);
        const contentType =
          (typeof req.headers["x-audio-format"] === "string"
            ? req.headers["x-audio-format"]
            : req.headers["content-type"]) ?? "audio/webm";
        broadcastActivity({
          state: "transcribing",
          assistant: "jen",
          message: "Transcrevendo sua fala 100% offline no Whisper local...",
          offlineOnly: true,
        });
        const tx = await voiceEngine.transcribeBuffer(audioBuffer, contentType);
        if (!tx.text) {
          broadcastActivity({
            state: "idle",
            assistant: "jen",
            message: "Áudio curto sem fala detectada. Pronta para ouvir de novo.",
          });
          sendJson(res, 200, {
            ok: true,
            data: {
              transcript: "",
              durationMs: tx.durationMs,
              chat: null,
            },
          });
          return;
        }
        const autoChat = url.searchParams.get("autoChat") !== "false";
        if (autoChat) {
          broadcastActivity({
            state: "thinking",
            assistant: "jen",
            message: `Entendi: "${truncateAtWord(tx.text, 84)}" — acionando equipe agora...`,
          });
        }
        const chatRes = autoChat ? await chatAgent.handleMessage(tx.text) : null;
        if (chatRes) {
          gateway.appendChatMessage({
            sender: "user",
            text: tx.text,
          });
          gateway.appendChatMessage({
            sender: "jen",
            text: chatRes.reply,
            delegatedTo: chatRes.delegatedTo,
            actionsTaken: chatRes.actionsTaken,
          });
          const isVet = /veterin[aá]ria|paciente|tutor|cl[ií]nica/i.test(
            `${tx.text} ${chatRes.reply}`
          );
          broadcastActivity({
            state: "done",
            assistant: inferAssistant(chatRes.delegatedTo),
            message:
              chatRes.actionsTaken[0] ??
              truncateAtWord(chatRes.reply, 120),
            delegatedTo: chatRes.delegatedTo,
            actionsTaken: chatRes.actionsTaken,
            offlineOnly: isVet || chatRes.usedLocalLlm,
          });
          broadcastStateChange("voice_chat");
        }
        sendJson(res, 200, {
          ok: true,
          data: {
            transcript: tx.text,
            durationMs: tx.durationMs,
            chat: chatRes,
          },
        });
        return;
      }

      if (method === "GET" && pathname === "/api/chat/history") {
        const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "60", 10);
        const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, limitRaw)) : 60;
        sendJson(res, 200, {
          ok: true,
          data: gateway.listChatMessages(limit),
        });
        return;
      }

      if (method === "DELETE" && pathname === "/api/chat/history") {
        gateway.clearChatMessages();
        broadcastStateChange("chat_cleared");
        sendJson(res, 200, { ok: true, message: "Histórico de conversa limpo." });
        return;
      }

      if (method === "POST" && pathname === "/api/chat") {
        const body = await readJsonBody(req);
        const message = asString(body["message"]);
        if (!message) {
          sendJson(res, 400, { ok: false, message: "Digite uma mensagem para a Jen." });
          return;
        }
        broadcastActivity({
          state: "thinking",
          assistant: "jen",
          message: `Recebi: "${truncateAtWord(message, 84)}" — resolvendo agora...`,
        });
        const chatRes = await chatAgent.handleMessage(message);
        gateway.appendChatMessage({
          sender: "user",
          text: message,
        });
        gateway.appendChatMessage({
          sender: "jen",
          text: chatRes.reply,
          delegatedTo: chatRes.delegatedTo,
          actionsTaken: chatRes.actionsTaken,
        });
        const isVet = /veterin[aá]ria|paciente|tutor|cl[ií]nica/i.test(
          `${message} ${chatRes.reply}`
        );
        broadcastActivity({
          state: "done",
          assistant: inferAssistant(chatRes.delegatedTo),
          message:
            chatRes.actionsTaken[0] ??
            truncateAtWord(chatRes.reply, 120),
          delegatedTo: chatRes.delegatedTo,
          actionsTaken: chatRes.actionsTaken,
          offlineOnly: isVet || chatRes.usedLocalLlm,
        });
        broadcastStateChange("chat");
        sendJson(res, 200, { ok: true, data: chatRes });
        return;
      }

      if (method === "GET" && pathname === "/api/status") {
        sendJson(res, 200, gateway.getStatusOverview());
        return;
      }

      if (method === "GET" && pathname === "/api/executive") {
        const monthKey = url.searchParams.get("month") ?? undefined;
        sendJson(
          res,
          200,
          orchestrator.runExecutiveReport("local_offline", { monthKey })
        );
        return;
      }

      if (method === "GET" && pathname === "/api/team") {
        sendJson(res, 200, orchestrator.getTeamRoster("local_offline"));
        return;
      }

      if (method === "GET" && pathname === "/api/specialists") {
        const listed = orchestrator.specialists.listSpecialists("local_offline");
        sendJson(res, 200, {
          ...listed,
          tools: orchestrator.specialists.listTools(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/specialists") {
        const body = await readJsonBody(req);
        const name = asString(body["name"]);
        const role = asString(body["role"]);
        const instructions = asString(body["instructions"]);
        const rawScope = asString(body["compartmentScope"]);
        const compartmentScope =
          rawScope === "multi"
            ? "multi"
            : asCompartment(rawScope) ?? "secretaria";
        const domain = asString(body["domain"]);
        const privacyMode =
          body["privacyMode"] === "offline_only" ? "offline_only" : "hybrid_safe";
        const qualityRules = Array.isArray(body["qualityRules"])
          ? body["qualityRules"].filter((x): x is string => typeof x === "string")
          : undefined;
        const allowedTools = Array.isArray(body["allowedTools"])
          ? body["allowedTools"].filter((x): x is string => typeof x === "string")
          : undefined;
        const triggers = Array.isArray(body["triggers"])
          ? body["triggers"].filter((x): x is string => typeof x === "string")
          : undefined;
        const staleAfterDays = asNumber(body["staleAfterDays"]);
        const revisionNotes = asString(body["revisionNotes"]);

        const created = orchestrator.specialists.createSpecialist(
          {
            name: name ?? "",
            role: role ?? "",
            domain,
            compartmentScope,
            privacyMode,
            instructions: instructions ?? "",
            qualityRules,
            allowedTools,
            triggers,
            staleAfterDays,
            revisionNotes,
          },
          "local_offline"
        );
        if (created.ok) {
          broadcastStateChange("specialists");
        }
        sendJson(res, created.ok ? 201 : 400, created);
        return;
      }

      if (method === "POST" && pathname === "/api/specialists/route") {
        const body = await readJsonBody(req);
        const prompt = asString(body["prompt"]) ?? "";
        sendJson(
          res,
          200,
          orchestrator.specialists.routeRequest(prompt, "local_offline")
        );
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/specialists/") &&
        pathname.endsWith("/run")
      ) {
        const idOrSlug = decodeURIComponent(
          pathname.slice("/api/specialists/".length, -"/run".length)
        );
        const body = await readJsonBody(req);
        const prompt = asString(body["prompt"]) ?? "";
        const requestedTool = asString(body["requestedTool"]);
        const confirmedTools = Array.isArray(body["confirmedTools"])
          ? body["confirmedTools"].filter((x): x is string => typeof x === "string")
          : undefined;
        const toolArgs =
          body["toolArgs"] && typeof body["toolArgs"] === "object"
            ? (body["toolArgs"] as Record<string, unknown>)
            : undefined;
        const result = await orchestrator.specialists.runSpecialist(idOrSlug, {
          prompt,
          channel: "local_offline",
          requestedTool,
          confirmedTools,
          toolArgs,
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      if (method === "PATCH" && pathname.startsWith("/api/specialists/")) {
        const idOrSlug = decodeURIComponent(pathname.slice("/api/specialists/".length));
        const body = await readJsonBody(req);
        const updated = orchestrator.specialists.updateSpecialist(
          idOrSlug,
          {
            role: asString(body["role"]),
            domain: asString(body["domain"]),
            instructions: asString(body["instructions"]),
            qualityRules: Array.isArray(body["qualityRules"])
              ? body["qualityRules"].filter((x): x is string => typeof x === "string")
              : undefined,
            allowedTools: Array.isArray(body["allowedTools"])
              ? body["allowedTools"].filter((x): x is string => typeof x === "string")
              : undefined,
            triggers: Array.isArray(body["triggers"])
              ? body["triggers"].filter((x): x is string => typeof x === "string")
              : undefined,
            staleAfterDays: asNumber(body["staleAfterDays"]),
            active: typeof body["active"] === "boolean" ? body["active"] : undefined,
            revisionNotes: asString(body["revisionNotes"]),
          },
          "local_offline"
        );
        if (updated.ok) {
          broadcastStateChange("specialists");
        }
        sendJson(res, updated.ok ? 200 : 400, updated);
        return;
      }

      if (method === "DELETE" && pathname.startsWith("/api/specialists/")) {
        const id = decodeURIComponent(pathname.slice("/api/specialists/".length));
        const deleted = orchestrator.specialists.deleteSpecialist(id, "local_offline");
        if (deleted.ok) {
          broadcastStateChange("specialists");
        }
        sendJson(res, deleted.ok ? 200 : 400, deleted);
        return;
      }

      if (method === "GET" && pathname === "/api/team/jobs") {
        sendJson(res, 200, { ok: true, data: teamRunner.listJobs() });
        return;
      }

      if (method === "POST" && pathname === "/api/pc/open-folder") {
        const body = await readJsonBody(req);
        const pathOrName = asString(body["pathOrName"]);
        const opened = pcActions.openInExplorer(pathOrName);
        sendJson(res, 200, { ok: true, data: opened });
        return;
      }

      if (method === "POST" && pathname === "/api/team/run-project") {
        const body = await readJsonBody(req);
        const projectName = asString(body["projectName"]) ?? "";
        const objective = asString(body["objective"]) ?? "";
        const compartment = asCompartment(body["compartment"]) ?? "presenca_digital";
        const runAsync = body["async"] === true || url.searchParams.get("async") === "1";
        const rawSteps = Array.isArray(body["steps"]) ? body["steps"] : [];
        const steps: TeamTaskStep[] = rawSteps
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .map((item, idx) => ({
            specialistName: asString(item["specialistName"]) ?? `Especialista ${idx + 1}`,
            role: asString(item["role"]) ?? "Especialista sob demanda",
            domain: asString(item["domain"]),
            instructions: asString(item["instructions"]),
            qualityRules: Array.isArray(item["qualityRules"])
              ? item["qualityRules"].filter((x): x is string => typeof x === "string")
              : undefined,
            staleAfterDays: asNumber(item["staleAfterDays"]),
            forceRefresh: item["forceRefresh"] === true,
            taskPrompt: asString(item["taskPrompt"]) ?? objective,
            deliverableFilename: asString(item["deliverableFilename"]),
          }));

        if (runAsync) {
          const started = teamRunner.startProjectJob({
            projectName,
            objective,
            compartment,
            channel: "local_offline",
            autoRefreshOutdated: body["autoRefreshOutdated"] !== false,
            includeManualPostingChecklist:
              typeof body["includeManualPostingChecklist"] === "boolean"
                ? body["includeManualPostingChecklist"]
                : undefined,
            steps,
          });
          sendJson(res, started.ok ? 202 : 400, started);
          return;
        }

        const teamRes = await teamRunner.runProject({
          projectName,
          objective,
          compartment,
          channel: "local_offline",
          autoRefreshOutdated: body["autoRefreshOutdated"] !== false,
          includeManualPostingChecklist:
            typeof body["includeManualPostingChecklist"] === "boolean"
              ? body["includeManualPostingChecklist"]
              : undefined,
          steps,
        });

        sendJson(res, teamRes.ok ? 200 : 400, teamRes);
        return;
      }

      if (method === "GET" && pathname === "/api/items") {
        const compParam = url.searchParams.get("compartment");
        const query = url.searchParams.get("q") ?? undefined;
        const status = asStatus(url.searchParams.get("status"));
        if (!compParam || compParam === "all") {
          sendJson(
            res,
            200,
            gateway.listAllItemsLocal({ query, status, limit: 120 })
          );
          return;
        }
        const compartment = asCompartment(compParam);
        if (!compartment) {
          sendJson(res, 400, { ok: false, message: "Informe uma gaveta válida." });
          return;
        }
        sendJson(
          res,
          200,
          gateway.listItems(compartment, "local_offline", { query, status, limit: 100 })
        );
        return;
      }

      if (method === "POST" && pathname === "/api/capture/smart") {
        const body = await readJsonBody(req);
        const text = asString(body["text"]);
        if (!text) {
          sendJson(res, 400, { ok: false, message: "Texto obrigatório." });
          return;
        }
        const out = secretary.smartCapture(text, "local_offline", {
          compartment: asCompartment(body["compartment"]),
          dueDate: asString(body["dueDate"]) ?? null,
        });
        broadcastStateChange("smart_capture");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/items") {
        const body = await readJsonBody(req);
        const compartment = asCompartment(body["compartment"]);
        const kind = asKind(body["kind"]) ?? "note";
        const title = asString(body["title"]);
        const content = asString(body["content"]) ?? title;
        if (!compartment || !title || !content) {
          sendJson(res, 400, {
            ok: false,
            message: "Campos obrigatórios: compartment e title.",
          });
          return;
        }
        const out = gateway.captureItem(
          {
            compartment,
            kind,
            title,
            content,
            status: asStatus(body["status"]),
            priority: asPriority(body["priority"]),
            dueDate: asString(body["dueDate"]) ?? null,
          },
          "local_offline"
        );
        broadcastStateChange("item_created");
        sendJson(res, 200, out);
        return;
      }

      if (method === "PATCH" && pathname.startsWith("/api/items/")) {
        const id = pathname.slice("/api/items/".length);
        const body = await readJsonBody(req);
        const out = gateway.updateItem(
          {
            id,
            status: asStatus(body["status"]),
            priority: asPriority(body["priority"]),
            title: asString(body["title"]),
            content: asString(body["content"]),
          },
          "local_offline"
        );
        broadcastStateChange("item_updated");
        sendJson(res, 200, out);
        return;
      }

      if (method === "DELETE" && pathname.startsWith("/api/items/")) {
        const id = pathname.slice("/api/items/".length);
        const out = gateway.deleteItem(id, "local_offline");
        if (out.ok) {
          broadcastStateChange("item_deleted");
        }
        sendJson(res, out.ok ? 200 : 404, out);
        return;
      }

      if (method === "POST" && pathname === "/api/content/spark") {
        const body = await readJsonBody(req);
        const topic = asString(body["topic"]);
        if (!topic) {
          sendJson(res, 400, { ok: false, message: "Informe um tema." });
          return;
        }
        const out = producer.sparkContentAngles(topic, "local_offline", {
          saveAsDraft: body["saveAsDraft"] === true,
        });
        broadcastActivity({
          state: "done",
          assistant: "producer",
          message: `3 formatos de conteúdo gerados para "${truncateAtWord(out.data?.topicSanitized ?? topic, 55)}".`,
        });
        broadcastStateChange("content_spark");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/focus/start") {
        const body = await readJsonBody(req);
        const compartment = asCompartment(body["compartment"]) ?? "secretaria";
        const missionTitle = asString(body["missionTitle"]);
        if (!missionTitle) {
          sendJson(res, 400, { ok: false, message: "Informe o nome da missão." });
          return;
        }
        const out = focus.startSprint(
          {
            compartment,
            missionTitle,
            minutesPlanned: asNumber(body["minutesPlanned"]),
            itemId: asString(body["itemId"]) ?? null,
          },
          "local_offline"
        );
        broadcastActivity({
          state: "executing",
          assistant: "coach",
          message: `Bloco de foco iniciado: "${missionTitle}".`,
        });
        broadcastStateChange("focus_started");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/focus/finish") {
        const body = await readJsonBody(req);
        const id = asString(body["id"]);
        if (!id) {
          sendJson(res, 400, { ok: false, message: "ID obrigatório." });
          return;
        }
        const out = focus.finishSprint(
          {
            id,
            completed: body["completed"] !== false,
            minutesCompleted: asNumber(body["minutesCompleted"]) ?? 15,
            blockerNote: asString(body["blockerNote"]) ?? null,
          },
          "local_offline"
        );
        broadcastActivity({
          state: "done",
          assistant: "coach",
          message:
            body["completed"] !== false
              ? "Missão de foco concluída e ritmo registrado!"
              : "Bloco de foco pausado sem culpa.",
        });
        broadcastStateChange("focus_finished");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/opportunities") {
        const body = await readJsonBody(req);
        const compartment = asCompartment(body["compartment"]) ?? "design";
        const clientLabel = asString(body["clientLabel"]);
        const description = asString(body["description"]);
        const valueBrl = asNumber(body["valueBrl"]);
        if (!clientLabel || !description || valueBrl === undefined) {
          sendJson(res, 400, { ok: false, message: "Dados incompletos." });
          return;
        }
        const out = revenue.trackOpportunity(
          {
            compartment,
            clientLabel,
            description,
            valueBrl,
            estimatedHours: asNumber(body["estimatedHours"]),
            stage: asStage(body["stage"]),
            nextFollowupAt: asString(body["nextFollowupAt"]) ?? null,
          },
          "local_offline"
        );
        broadcastActivity({
          state: "done",
          assistant: "finance",
          message: `Proposta registrada: ${clientLabel} (R$ ${valueBrl.toLocaleString("pt-BR")}).`,
        });
        broadcastStateChange("opportunity_tracked");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/goals") {
        const body = await readJsonBody(req);
        const monthKey =
          asString(body["monthKey"]) ?? new Date().toISOString().slice(0, 7);
        const targetBrl = asNumber(body["targetBrl"]);
        if (targetBrl === undefined) {
          sendJson(res, 400, { ok: false, message: "Informe a meta." });
          return;
        }
        const out = revenue.setMonthlyGoal(monthKey, targetBrl, "local_offline");
        broadcastActivity({
          state: "done",
          assistant: "finance",
          message: `Meta do mês atualizada para R$ ${targetBrl.toLocaleString("pt-BR")}.`,
        });
        broadcastStateChange("goal_updated");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/privacy/offline") {
        const body = await readJsonBody(req);
        const enabled = body["enabled"] === true;
        const out = gateway.setAirGapMode(enabled, "local_offline");
        broadcastActivity({
          state: "done",
          assistant: "privacy",
          message: enabled
            ? "Escudo Offline Estrito LIGADO — zero saída para nuvem."
            : "Modo Híbrido restaurado (Veterinária continua 100% offline).",
          offlineOnly: enabled,
        });
        broadcastStateChange("privacy_changed");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/privacy/design-cloud") {
        const body = await readJsonBody(req);
        const out = gateway.setAllowCloudDesign(body["enabled"] === true, "local_offline");
        broadcastStateChange("privacy_changed");
        sendJson(res, 200, out);
        return;
      }

      if (method === "POST" && pathname === "/api/privacy/protect") {
        const body = await readJsonBody(req);
        const term = asString(body["term"]);
        if (!term) {
          sendJson(res, 400, { ok: false, message: "Informe o nome." });
          return;
        }
        const out = gateway.addProtectedTerm(term, "local_offline");
        broadcastStateChange("privacy_changed");
        sendJson(res, 200, out);
        return;
      }

      if (method === "GET" && pathname === "/api/privacy/audit") {
        const limitRaw = url.searchParams.get("limit");
        const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 30;
        sendJson(
          res,
          200,
          gateway.getAuditLog(Number.isNaN(limit) ? 30 : limit)
        );
        return;
      }

      sendJson(res, 404, { ok: false, message: "Rota não encontrada." });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro interno";
      sendJson(res, 400, { ok: false, message: msg });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/api/voice/live") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    const originAllowed =
      !origin ||
      ALLOWED_ORIGINS.has(origin) ||
      /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
    if (!originAllowed) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const ws = upgradeLocalWebSocket(req, socket, head);
    if (!ws) return;

    // Garante apenas 1 sessão de voz ao vivo ativa por vez para evitar execuções duplicadas entre abas
    for (const prevWs of activeLiveSockets) {
      try {
        prevWs.sendJson({
          type: "ended",
          code: 1000,
          reason: "Sessão substituída por uma nova conexão da J.E.N.",
        });
        prevWs.close(1000, "replaced_by_new_session");
      } catch {
        // ignore
      }
    }
    activeLiveSockets.clear();

    activeLiveSockets.add(ws);
    ws.on("close", () => {
      activeLiveSockets.delete(ws);
    });

    const modelOverride = reqUrl.searchParams.get("model") ?? undefined;
    const voiceOverride = reqUrl.searchParams.get("voice") ?? undefined;
    attachGeminiLiveSession(
      ws,
      {
        gateway,
        orchestrator,
        hybridBrain: chatAgent.getHybridBrain(),
        windowShield,
        actionGate,
        onActivity: (evt) => {
          broadcastActivity(evt);
        },
        onStateChange: broadcastStateChange,
      },
      { model: modelOverride, voice: voiceOverride }
    );
  });

  server.on("close", () => {
    clearInterval(heartbeat);
    for (const ws of activeLiveSockets) {
      try {
        ws.close(1001, "server_shutdown");
      } catch {
        // ignore
      }
    }
    activeLiveSockets.clear();
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
  });

  return server;
}
