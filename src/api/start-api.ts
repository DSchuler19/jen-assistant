import { type ChildProcess, execSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultCipher } from "../crypto/cipher.js";
import { LocalPdfReader } from "../engines/pdf-reader.js";
import { PrivacyGateway } from "../gateway/privacy-gateway.js";
import { JenVault } from "../storage/vault.js";
import { LocalTtsEngine } from "../voice/local-tts.js";
import { LocalVoiceEngine } from "../voice/local-voice.js";
import { createJenLocalHttpServer } from "./local-server.js";

const HOST = "127.0.0.1";
const PORT = Number.parseInt(process.env["JEN_PORT"] ?? "47831", 10);

function resolveProjectRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..", "..");
}

function startOllamaHeadlessIfNeeded(): void {
  const localAppData = process.env["LOCALAPPDATA"];
  if (!localAppData) return;
  const ollamaExe = join(localAppData, "Programs", "Ollama", "ollama.exe");
  if (!existsSync(ollamaExe)) return;

  // Launch headless ollama serve only if port 11434 isn't listening yet
  void fetch("http://127.0.0.1:11434/api/tags")
    .then((r) => {
      if (!r.ok) throw new Error("not ready");
    })
    .catch(() => {
      try {
        const proc = spawn(ollamaExe, ["serve"], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        proc.unref();
      } catch {
        // ignore if unavailable
      }
    });
}

function startGlobalHotkeyWatcher(root: string, port: number): ChildProcess | null {
  if (process.platform !== "win32") return null;
  const scriptPath = join(root, "scripts", "global_hotkey.py");
  if (!existsSync(scriptPath)) return null;

  const venvPythonW = join(root, ".venv", "Scripts", "pythonw.exe");
  const venvPython = join(root, ".venv", "Scripts", "python.exe");
  const pythonBin = existsSync(venvPythonW)
    ? venvPythonW
    : existsSync(venvPython)
      ? venvPython
      : "python";

  try {
    const proc = spawn(pythonBin, [scriptPath], {
      cwd: root,
      env: { ...process.env, JEN_API_PORT: String(port) },
      stdio: "ignore",
      windowsHide: true,
    });
    proc.on("error", () => undefined);
    return proc;
  } catch {
    return null;
  }
}

function stopOllamaCleanly(): void {
  if (process.platform !== "win32") return;
  try {
    execSync("taskkill /F /IM ollama.exe /T >nul 2>&1", { stdio: "ignore", windowsHide: true });
  } catch {
    // ignore if already closed
  }
  try {
    execSync('taskkill /F /IM "ollama app.exe" /T >nul 2>&1', { stdio: "ignore", windowsHide: true });
  } catch {
    // ignore if already closed
  }
}

function main(): void {
  const root = resolveProjectRoot();
  const dataDir = process.env["JEN_DATA_DIR"] ?? join(root, "data");
  const staticDir = join(root, "app", "dist");
  const projectsRoot = join(root, "projetos");

  const cipher = VaultCipher.loadOrCreate(join(dataDir, "master.key"));
  const vault = new JenVault(join(dataDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const voiceEngine = new LocalVoiceEngine(
    root,
    process.env["JEN_WHISPER_MODEL"] ?? "small"
  );
  if (voiceEngine.isInstalled()) {
    voiceEngine.warmup();
  }
  const ttsEngine = new LocalTtsEngine(root);
  const pdfReader = new LocalPdfReader(root);
  startOllamaHeadlessIfNeeded();
  const hotkeyProc = startGlobalHotkeyWatcher(root, PORT);

  const server = createJenLocalHttpServer(gateway, {
    staticDir,
    projectsRoot,
    voiceEngine,
    ttsEngine,
    pdfReader,
  });
  server.listen(PORT, HOST, () => {
    process.stdout.write(
      `J.E.N. ativa em http://${HOST}:${PORT} (somente neste computador)\n`
    );
  });

  const shutdown = (): void => {
    if (hotkeyProc && !hotkeyProc.killed) {
      hotkeyProc.kill();
    }
    voiceEngine.shutdown();
    stopOllamaCleanly();
    server.close(() => {
      vault.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main();
