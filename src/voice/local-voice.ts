import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

export interface VoiceStatus {
  readonly available: boolean;
  readonly ready: boolean;
  readonly loading: boolean;
  readonly model: string;
  readonly error: string | null;
}

export interface TranscribeResult {
  readonly text: string;
  readonly durationMs: number;
}

interface PendingRequest {
  readonly resolve: (value: TranscribeResult) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function sanitizeExt(contentType: string): string {
  const lower = contentType.toLowerCase();
  if (lower.includes("wav")) return ".wav";
  if (lower.includes("ogg")) return ".ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return ".m4a";
  if (lower.includes("mpeg") || lower.includes("mp3")) return ".mp3";
  return ".webm";
}

export class LocalVoiceEngine {
  private readonly projectRoot: string;
  private readonly tmpDir: string;
  private readonly modelDir: string;
  private readonly pythonExe: string;
  private readonly scriptPath: string;
  private readonly modelName: string;

  private worker: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private loading = false;
  private lastError: string | null = null;
  private readyWaiters: Array<() => void> = [];
  private readonly pending = new Map<string, PendingRequest>();
  private disposed = false;

  constructor(projectRoot: string, modelName = "base") {
    this.projectRoot = projectRoot;
    this.tmpDir = join(projectRoot, "data", "tmp-voice");
    this.modelDir = join(projectRoot, "data", "models");
    const pythonW = join(projectRoot, ".venv", "Scripts", "pythonw.exe");
    this.pythonExe = existsSync(pythonW)
      ? pythonW
      : join(projectRoot, ".venv", "Scripts", "python.exe");
    this.scriptPath = join(projectRoot, "scripts", "voice_worker.py");
    this.modelName = modelName;
  }

  isInstalled(): boolean {
    return existsSync(this.pythonExe) && existsSync(this.scriptPath);
  }

  getStatus(): VoiceStatus {
    return {
      available: this.isInstalled(),
      ready: this.ready,
      loading: this.loading,
      model: this.modelName,
      error: this.lastError,
    };
  }

  warmup(): void {
    if (this.disposed || this.worker || !this.isInstalled()) return;
    mkdirSync(this.tmpDir, { recursive: true });
    mkdirSync(this.modelDir, { recursive: true });

    this.loading = true;
    this.ready = false;
    this.lastError = null;

    const proc = spawn(this.pythonExe, ["-u", this.scriptPath], {
      cwd: this.projectRoot,
      env: {
        ...process.env,
        PYTHONIOENCODING: "utf-8",
        JEN_WHISPER_MODEL: this.modelName,
        JEN_MODEL_DIR: this.modelDir,
      },
      windowsHide: true,
    });

    this.worker = proc;

    const rl = createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      this.handleWorkerLine(line);
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text.includes("Error") || text.includes("Traceback")) {
        this.lastError = text.slice(0, 240);
      }
    });

    proc.on("exit", (code) => {
      this.worker = null;
      this.ready = false;
      this.loading = false;
      if (!this.disposed && code !== 0 && !this.lastError) {
        this.lastError = `Motor de voz offline encerrou (código ${String(code ?? "desconhecido")}).`;
      }
      for (const [id, req] of this.pending.entries()) {
        clearTimeout(req.timer);
        req.reject(new Error(this.lastError ?? "Ouvido offline reiniciou durante a transcrição."));
        this.pending.delete(id);
      }
      this.flushWaiters();
    });
  }

  private handleWorkerLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg["type"] === "status") {
      const stage = String(msg["stage"] ?? "");
      if (stage === "ready") {
        this.ready = true;
        this.loading = false;
        this.lastError = null;
        this.flushWaiters();
      } else if (stage === "loading_model") {
        this.loading = true;
        this.ready = false;
      } else if (stage === "error") {
        this.loading = false;
        this.ready = false;
        this.lastError = String(msg["error"] ?? "Falha ao carregar modelo de voz offline.");
        this.flushWaiters();
      }
      return;
    }

    const reqId = typeof msg["id"] === "string" ? msg["id"] : "";
    const pendingReq = this.pending.get(reqId);
    if (!pendingReq) return;

    clearTimeout(pendingReq.timer);
    this.pending.delete(reqId);

    if (msg["ok"] === true) {
      pendingReq.resolve({
        text: typeof msg["text"] === "string" ? msg["text"].trim() : "",
        durationMs: typeof msg["durationMs"] === "number" ? msg["durationMs"] : 0,
      });
    } else {
      pendingReq.reject(
        new Error(
          typeof msg["error"] === "string"
            ? msg["error"]
            : "Não consegui transcrever esse áudio."
        )
      );
    }
  }

  private flushWaiters(): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const wake of waiters) wake();
  }

  private async ensureReady(timeoutMs = 90000): Promise<void> {
    if (!this.isInstalled()) {
      throw new Error(
        "O ouvido offline (faster-whisper) ainda não está instalado neste computador."
      );
    }
    if (!this.worker) {
      this.warmup();
    }
    if (this.ready) return;

    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => {
        rejectReady(
          new Error("O ouvido offline ainda está terminando de carregar. Tente novamente em alguns segundos.")
        );
      }, timeoutMs);

      this.readyWaiters.push(() => {
        clearTimeout(timer);
        if (this.ready) {
          resolveReady();
        } else {
          rejectReady(new Error(this.lastError ?? "Ouvido offline indisponível."));
        }
      });
    });
  }

  async transcribeBuffer(
    audioBuffer: Buffer,
    contentType = "audio/webm"
  ): Promise<TranscribeResult> {
    if (audioBuffer.length < 400) {
      throw new Error("Áudio muito curto — segure e fale um pouco mais perto do microfone.");
    }

    await this.ensureReady();
    if (!this.worker) {
      throw new Error("Ouvido offline não respondeu.");
    }

    mkdirSync(this.tmpDir, { recursive: true });
    const reqId = randomUUID();
    const audioPath = join(this.tmpDir, `clip-${reqId}${sanitizeExt(contentType)}`);
    writeFileSync(audioPath, audioBuffer);

    try {
      return await new Promise<TranscribeResult>((resolveTx, rejectTx) => {
        const timer = setTimeout(() => {
          this.pending.delete(reqId);
          rejectTx(new Error("Tempo limite excedido na transcrição local."));
        }, 45000);

        this.pending.set(reqId, {
          resolve: resolveTx,
          reject: rejectTx,
          timer,
        });

        this.worker?.stdin.write(
          `${JSON.stringify({ id: reqId, audioPath, language: "pt" })}\n`
        );
      });
    } finally {
      // Zero raw voice clips kept on disk
      if (existsSync(audioPath)) {
        try {
          unlinkSync(audioPath);
        } catch {
          // ignore cleanup race
        }
      }
    }
  }

  shutdown(): void {
    this.disposed = true;
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error("Servidor encerrado."));
      this.pending.delete(id);
    }
    if (this.worker) {
      try {
        this.worker.kill();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }
}
