import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { EgressChannel } from "../types.js";
import type { LocalPdfReader } from "./pdf-reader.js";

export interface ProjectFolderInfo {
  readonly area: string;
  readonly name: string;
  readonly fullPath: string;
  readonly looseFileCount: number;
  readonly totalEntries: number;
}

export interface OrganizeMovePlan {
  readonly fileName: string;
  readonly from: string;
  readonly toSubfolder: "01_Briefing" | "02_Referencias" | "03_Entregas";
  readonly to: string;
}

export interface PcSearchMatch {
  readonly name: string;
  readonly fullPath: string;
  readonly isDirectory: boolean;
  readonly extension?: string;
  readonly sizeBytes?: number;
  readonly modifiedAt?: string;
}

export interface DirectoryEntryInfo {
  readonly name: string;
  readonly fullPath: string;
  readonly isDirectory: boolean;
  readonly extension: string;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
}

export interface LocalFileReadOutput {
  readonly ok: boolean;
  readonly fullPath?: string;
  readonly fileName?: string;
  readonly extension?: string;
  readonly sizeBytes?: number;
  readonly pageCount?: number;
  readonly charCount?: number;
  readonly truncated?: boolean;
  readonly content?: string;
  readonly highlights?: readonly string[];
  readonly blocked?: boolean;
  readonly offlineOnly?: boolean;
  readonly message?: string;
}

export interface AllowedAppInfo {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "design" | "browser" | "notes" | "system";
  readonly installed: boolean;
  readonly executablePath: string | null;
}

export interface OpenWindowInfo {
  readonly pid: number;
  readonly processName: string;
  readonly title: string;
}

export type WorkModeId = "design" | "dev" | "conteudo" | "foco";

export type ProcessLauncher = (command: string, args: readonly string[]) => void;

export interface PcActionsOptions {
  readonly allowedRoots?: readonly string[];
  readonly configPath?: string;
  readonly includeDefaultUserRoots?: boolean;
  readonly launcher?: ProcessLauncher;
  readonly trustedLauncherDirs?: readonly string[];
  readonly launchCooldownMs?: number;
}

interface PersistedPcAccessConfig {
  readonly version: 1;
  readonly extraRoots: string[];
  readonly updatedAt: string;
}

const SKIP_DIRS = new Set<string>([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "dist",
  "build",
  "appdata",
  ".cache",
  "$recycle.bin",
  "__pycache__",
  ".next",
  ".turbo",
  "target",
]);

const ALWAYS_BLOCKED_OPEN_EXTENSIONS = new Set<string>([
  ".msi",
  ".ps1",
  ".psm1",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".scr",
  ".com",
  ".pif",
  ".reg",
  ".dll",
  ".sys",
  ".cpl",
  ".msc",
  ".hta",
]);

const TRUSTED_LAUNCHER_EXTENSIONS = new Set<string>([
  ".lnk",
  ".url",
  ".bat",
  ".cmd",
  ".vbs",
]);

const READABLE_TEXT_EXTENSIONS = new Set<string>([
  ".md",
  ".txt",
  ".json",
  ".csv",
  ".tsv",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rs",
  ".go",
  ".html",
  ".css",
  ".scss",
  ".yml",
  ".yaml",
  ".toml",
  ".xml",
  ".sql",
  ".log",
  ".ini",
  ".cfg",
  ".sh",
  ".ps1",
  ".bat",
  ".svg",
]);

const CLINICAL_PATH_SEGMENTS = new Set<string>([
  "veterinaria",
  "vet",
  "prontuario",
  "prontuarios",
  "clinica",
  "clinica_vet",
  "pacientes",
  "exames_vet",
]);

const BLOCKED_SECRET_SEGMENTS = new Set<string>([
  ".ssh",
  ".aws",
  ".gnupg",
]);

const BLOCKED_SECRET_FILENAMES = new Set<string>([
  "master.key",
  "jen.db",
  "jen.db-wal",
  "jen.db-shm",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "known_hosts",
]);

const BLOCKED_SECRET_EXTENSIONS = new Set<string>([
  ".pem",
  ".key",
  ".pfx",
  ".p12",
  ".kdbx",
]);

const BLOCKED_SYSTEM_ROOTS_LOWER = [
  "c:\\windows",
  "c:\\program files",
  "c:\\program files (x86)",
  "c:\\programdata",
  "c:\\$recycle.bin",
];

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeSegment(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function isSubPath(root: string, candidate: string): boolean {
  const normRoot = resolve(root).toLowerCase();
  const normCandidate = resolve(candidate).toLowerCase();
  const rel = relative(normRoot, normCandidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isSystemProtectedRoot(dirPath: string): boolean {
  const resolved = resolve(dirPath);
  // Block raw drive roots like C:\ or D:\ so only explicit folders are authorized
  if (dirname(resolved) === resolved) {
    return true;
  }
  const lower = resolved.toLowerCase();
  return BLOCKED_SYSTEM_ROOTS_LOWER.some((blocked) => isSubPath(blocked, lower));
}

function isSecretFilePath(filePath: string): boolean {
  const resolved = resolve(filePath);
  const segments = resolved.split(/[\\/]+/).map((s) => s.toLowerCase());
  for (const seg of segments) {
    if (BLOCKED_SECRET_SEGMENTS.has(seg)) return true;
  }
  const name = basename(resolved).toLowerCase();
  const ext = extname(name).toLowerCase();
  if (BLOCKED_SECRET_FILENAMES.has(name)) return true;
  if (BLOCKED_SECRET_EXTENSIONS.has(ext)) return true;
  if (name === ".env" || name.startsWith(".env.")) return true;
  if (/(?:secret|credential|private[_-]?key)/i.test(name) && (ext === ".json" || ext === ".txt" || ext === ".yaml" || ext === ".yml")) {
    return true;
  }
  return false;
}

function defaultDetachedLauncher(command: string, args: readonly string[]): void {
  const child = spawn(command, [...args], {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();
}

function classifyLooseFile(
  fileName: string
): "01_Briefing" | "02_Referencias" | "03_Entregas" {
  const lower = fileName.toLowerCase();
  const ext = extname(lower);
  if (
    /(?:final|entrega|aprovad|export|render)/i.test(lower) ||
    [".zip", ".rar", ".7z", ".mp4", ".mov"].includes(ext)
  ) {
    return "03_Entregas";
  }
  if (
    [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".psd", ".ai", ".fig"].includes(
      ext
    )
  ) {
    return "02_Referencias";
  }
  return "01_Briefing";
}

function findFirstExistingAdobeExe(productPrefix: string, relativeExePath: string): string | null {
  const baseDirs = [
    process.env["ProgramFiles"] ? join(process.env["ProgramFiles"], "Adobe") : "",
    process.env["ProgramFiles(x86)"] ? join(process.env["ProgramFiles(x86)"], "Adobe") : "",
  ].filter((d) => d.length > 0 && existsSync(d));

  for (const adobeDir of baseDirs) {
    let entries: string[];
    try {
      entries = readdirSync(adobeDir);
    } catch {
      continue;
    }
    const matchingDirs = entries
      .filter((name) => name.toLowerCase().startsWith(productPrefix.toLowerCase()))
      .sort()
      .reverse();
    for (const dirName of matchingDirs) {
      const candidate = join(adobeDir, dirName, relativeExePath);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function detectAllowedApps(): AllowedAppInfo[] {
  const localAppData = process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData", "Local");
  const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
  const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const winDir = process.env["WINDIR"] ?? "C:\\Windows";

  const pickFirst = (candidates: readonly (string | null | undefined)[]): string | null => {
    for (const item of candidates) {
      if (item && existsSync(item)) return item;
    }
    return null;
  };

  const specs: Array<{
    id: string;
    name: string;
    category: AllowedAppInfo["category"];
    executablePath: string | null;
  }> = [
    {
      id: "antigravity",
      name: "Antigravity",
      category: "ide",
      executablePath: pickFirst([
        join(localAppData, "Programs", "Antigravity", "Antigravity.exe"),
      ]),
    },
    {
      id: "antigravity_ide",
      name: "Antigravity IDE",
      category: "ide",
      executablePath: pickFirst([
        join(localAppData, "Programs", "Antigravity IDE", "Antigravity IDE.exe"),
      ]),
    },
    {
      id: "vscode",
      name: "Visual Studio Code",
      category: "ide",
      executablePath: pickFirst([
        join(localAppData, "Programs", "Microsoft VS Code", "Code.exe"),
        join(programFiles, "Microsoft VS Code", "Code.exe"),
      ]),
    },
    {
      id: "photoshop",
      name: "Adobe Photoshop",
      category: "design",
      executablePath: findFirstExistingAdobeExe("Adobe Photoshop", "Photoshop.exe"),
    },
    {
      id: "illustrator",
      name: "Adobe Illustrator",
      category: "design",
      executablePath: findFirstExistingAdobeExe(
        "Adobe Illustrator",
        join("Support Files", "Contents", "Windows", "Illustrator.exe")
      ),
    },
    {
      id: "figma",
      name: "Figma",
      category: "design",
      executablePath: pickFirst([join(localAppData, "Figma", "Figma.exe")]),
    },
    {
      id: "opera_gx",
      name: "Opera GX",
      category: "browser",
      executablePath: pickFirst([
        join(localAppData, "Programs", "Opera GX", "opera.exe"),
        join(localAppData, "Programs", "Opera", "opera.exe"),
        join(programFiles, "Opera GX", "opera.exe"),
      ]),
    },
    {
      id: "chrome",
      name: "Google Chrome",
      category: "browser",
      executablePath: pickFirst([
        join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
        join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
        join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      ]),
    },
    {
      id: "edge",
      name: "Microsoft Edge",
      category: "browser",
      executablePath: pickFirst([
        join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
        join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      ]),
    },
    {
      id: "obsidian",
      name: "Obsidian",
      category: "notes",
      executablePath: pickFirst([join(localAppData, "Obsidian", "Obsidian.exe")]),
    },
    {
      id: "acrobat",
      name: "Adobe Acrobat",
      category: "notes",
      executablePath: pickFirst([
        join(programFiles, "Adobe", "Acrobat DC", "Acrobat", "Acrobat.exe"),
        join(programFilesX86, "Adobe", "Acrobat Reader DC", "Reader", "AcroRd32.exe"),
      ]),
    },
    {
      id: "explorer",
      name: "Explorador de Arquivos",
      category: "system",
      executablePath: pickFirst([join(winDir, "explorer.exe")]),
    },
    {
      id: "notepad",
      name: "Bloco de Notas",
      category: "notes",
      executablePath: pickFirst([join(winDir, "System32", "notepad.exe")]),
    },
    {
      id: "terminal",
      name: "Windows Terminal",
      category: "system",
      executablePath: pickFirst([
        join(localAppData, "Microsoft", "WindowsApps", "wt.exe"),
        join(winDir, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ]),
    },
  ];

  const curated: AllowedAppInfo[] = specs.map((spec) => ({
    ...spec,
    installed: Boolean(spec.executablePath),
  }));

  // Also discover legitimate installed apps from Windows Start Menu shortcuts (.lnk)
  const startMenuDirs = [
    process.env["ProgramData"]
      ? join(process.env["ProgramData"], "Microsoft", "Windows", "Start Menu", "Programs")
      : "",
    process.env["APPDATA"]
      ? join(process.env["APPDATA"], "Microsoft", "Windows", "Start Menu", "Programs")
      : "",
  ].filter((d) => d.length > 0 && existsSync(d));

  const seenNames = new Set(curated.filter((a) => a.installed).map((a) => normalizeSearch(a.name)));
  const seenIds = new Set(curated.map((a) => a.id));
  const skipShortcutPattern = /(?:uninstall|desinstalar|help|ajuda|readme|manual|updater|atualizador|error reporter|recovery|release notes|install additional)/i;

  const walkStartMenu = (dir: string, depth: number): void => {
    if (depth > 3) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walkStartMenu(fullPath, depth + 1);
        continue;
      }
      if (extname(entry).toLowerCase() !== ".lnk") continue;
      const baseName = entry.slice(0, -4).trim();
      if (!baseName || skipShortcutPattern.test(baseName)) continue;
      const normName = normalizeSearch(baseName);
      if (!normName || seenNames.has(normName)) continue;
      const id = `app_${normName.replace(/\s+/g, "_")}`;
      if (seenIds.has(id)) continue;
      seenNames.add(normName);
      seenIds.add(id);
      curated.push({
        id,
        name: baseName,
        category: "system",
        installed: true,
        executablePath: fullPath,
      });
    }
  };

  for (const smDir of startMenuDirs) {
    walkStartMenu(smDir, 0);
  }

  // Also discover user Desktop shortcuts and launchers (.lnk, .url, .bat, .vbs)
  const home = homedir();
  const desktopDirs = [
    join(home, "OneDrive", "Área de Trabalho"),
    join(home, "Desktop"),
    join(home, "OneDrive", "Desktop"),
  ].filter((d, idx, arr) => arr.indexOf(d) === idx && existsSync(d));

  for (const deskDir of desktopDirs) {
    let entries: string[];
    try {
      entries = readdirSync(deskDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const ext = extname(entry).toLowerCase();
      if (!TRUSTED_LAUNCHER_EXTENSIONS.has(ext)) continue;
      const fullPath = join(deskDir, entry);
      try {
        if (!statSync(fullPath).isFile()) continue;
      } catch {
        continue;
      }
      const baseName = entry.slice(0, -ext.length).trim();
      if (!baseName || skipShortcutPattern.test(baseName)) continue;
      const normName = normalizeSearch(baseName);
      if (!normName || seenNames.has(normName)) continue;
      const id = `desktop_${normName.replace(/\s+/g, "_")}`;
      if (seenIds.has(id)) continue;
      seenNames.add(normName);
      seenIds.add(id);
      curated.push({
        id,
        name: baseName,
        category: "system",
        installed: true,
        executablePath: fullPath,
      });
    }
  }

  return curated;
}

function canonicalLaunchKey(kind: "file" | "folder" | "app" | "url", rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (kind === "url") {
    return `url:${trimmed.toLowerCase()}`;
  }
  if (kind === "folder") {
    return `folder:${resolve(trimmed).toLowerCase()}`;
  }
  const base = basename(trimmed);
  const ext = extname(base).toLowerCase();
  const stem = ext ? base.slice(0, -ext.length) : base;
  const cleaned = normalizeSearch(stem)
    .replace(/^(?:iniciar|abrir|executar|rodar|start|launch)\s+/i, "")
    .replace(/\s+(?:atalho|shortcut|app|launcher)$/i, "")
    .trim();
  if (cleaned.length >= 2) {
    return `launch:${cleaned}`;
  }
  return `${kind}:${resolve(trimmed).toLowerCase()}`;
}

export class PcActionsEngine {
  private readonly projectsRoot: string;
  private readonly configPath: string;
  private readonly includeDefaultUserRoots: boolean;
  private readonly explicitAllowedRoots: readonly string[];
  private readonly explicitTrustedLauncherDirs: readonly string[];
  private readonly launcher: ProcessLauncher;
  private readonly usesCustomLauncher: boolean;
  private readonly launchCooldownMs: number;
  private readonly recentLaunches = new Map<string, number>();

  public constructor(projectsRoot: string, options: PcActionsOptions = {}) {
    this.projectsRoot = resolve(projectsRoot);
    this.configPath = options.configPath
      ? resolve(options.configPath)
      : resolve(this.projectsRoot, "..", "data", "pc-access.json");
    this.includeDefaultUserRoots = options.includeDefaultUserRoots !== false;
    this.explicitAllowedRoots = (options.allowedRoots ?? []).map((r) => resolve(r));
    this.explicitTrustedLauncherDirs = (options.trustedLauncherDirs ?? []).map((r) => resolve(r));
    this.usesCustomLauncher = Boolean(options.launcher);
    this.launcher = options.launcher ?? defaultDetachedLauncher;
    this.launchCooldownMs =
      typeof options.launchCooldownMs === "number" ? Math.max(0, options.launchCooldownMs) : 15000;
  }

  public listOpenWindows(): readonly OpenWindowInfo[] {
    if (process.platform !== "win32") return [];
    try {
      const psScript =
        "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object @{n='pid';e={$_.Id}}, @{n='processName';e={$_.ProcessName}}, @{n='title';e={$_.MainWindowTitle}} | ConvertTo-Json -Compress";
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript],
        { timeout: 4000, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      if (!out) return [];
      const parsed = JSON.parse(out) as OpenWindowInfo | OpenWindowInfo[];
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }

  public focusWindow(query: string): {
    readonly focused: boolean;
    readonly window: OpenWindowInfo | null;
  } {
    if (process.platform !== "win32") return { focused: false, window: null };
    const needle = normalizeSearch(query)
      .replace(/^(?:iniciar|abrir|executar|rodar)\s+/i, "")
      .trim();
    if (needle.length < 2) return { focused: false, window: null };

    const windows = this.listOpenWindows();
    // Avoid matching Antigravity IDE when user asked for Antigravity App
    const wantsIde = needle.includes("ide");
    const match = windows.find((w) => {
      const titleNorm = normalizeSearch(w.title);
      const procNorm = normalizeSearch(w.processName);
      if (needle === "antigravity" && !wantsIde && titleNorm.includes("antigravity ide")) {
        return false;
      }
      return titleNorm.includes(needle) || procNorm.includes(needle);
    });

    if (!match) return { focused: false, window: null };

    try {
      const focusScript = [
        "param([int]$targetPid)",
        "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class WinFocus { [DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd); }'",
        "$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue",
        "if ($p -and $p.MainWindowHandle -ne 0) { [WinFocus]::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null; [WinFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Write-Output 'OK' }",
      ].join("; ");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-WindowStyle", "Hidden", "-Command", focusScript, String(match.pid)],
        { timeout: 4000, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      return { focused: out.includes("OK"), window: match };
    } catch {
      return { focused: false, window: match };
    }
  }

  private tryClaimLaunchSlot(key: string): boolean {
    if (this.launchCooldownMs <= 0) return true;
    const now = Date.now();
    const last = this.recentLaunches.get(key);
    if (last !== undefined && now - last < this.launchCooldownMs) {
      return false;
    }
    this.recentLaunches.set(key, now);
    // Prune stale keys periodically
    if (this.recentLaunches.size > 64) {
      for (const [k, ts] of this.recentLaunches.entries()) {
        if (now - ts >= this.launchCooldownMs) {
          this.recentLaunches.delete(k);
        }
      }
    }
    return true;
  }

  private isTrustedLauncherPath(fullPath: string): boolean {
    const resolved = resolve(fullPath);
    const segmentsLower = resolved.split(/[\\/]+/).map((s) => s.toLowerCase());
    // Never auto-run scripts/shortcuts directly from Downloads
    if (segmentsLower.includes("downloads")) {
      return false;
    }
    const trustedDirs: string[] = [...this.explicitTrustedLauncherDirs];
    if (this.includeDefaultUserRoots) {
      const home = resolve(homedir());
      trustedDirs.push(
        join(home, "Desktop"),
        join(home, "OneDrive", "Desktop"),
        join(home, "OneDrive", "Área de Trabalho"),
        resolve(this.projectsRoot, "..")
      );
      if (existsSync("D:\\Jobs")) {
        trustedDirs.push(resolve("D:\\Jobs"));
      }
    }
    return trustedDirs.some((dir) => isSubPath(dir, resolved));
  }

  public getProjectsRoot(): string {
    mkdirSync(this.projectsRoot, { recursive: true });
    return this.projectsRoot;
  }

  private loadPersistedExtraRoots(): string[] {
    if (!existsSync(this.configPath)) return [];
    try {
      const raw = JSON.parse(readFileSync(this.configPath, "utf8")) as Partial<PersistedPcAccessConfig>;
      if (!Array.isArray(raw.extraRoots)) return [];
      return raw.extraRoots
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => resolve(item));
    } catch {
      return [];
    }
  }

  private savePersistedExtraRoots(extraRoots: readonly string[]): void {
    mkdirSync(dirname(this.configPath), { recursive: true });
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const root of extraRoots) {
      const resolved = resolve(root);
      const key = resolved.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(resolved);
      }
    }
    const payload: PersistedPcAccessConfig = {
      version: 1,
      extraRoots: deduped,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(this.configPath, JSON.stringify(payload, null, 2), "utf8");
  }

  public getAllowedRoots(): readonly string[] {
    const candidates: string[] = [this.projectsRoot, ...this.explicitAllowedRoots];

    if (this.includeDefaultUserRoots) {
      candidates.push(resolve(homedir()));
      const envRoots = (process.env["JEN_ALLOWED_ROOTS"] ?? "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      candidates.push(...envRoots.map((r) => resolve(r)));

      // Default workspace roots approved on user's machine (e.g. D:\Jobs)
      const defaultExtraDiskRoots = ["D:\\Jobs"];
      for (const extra of defaultExtraDiskRoots) {
        if (existsSync(extra)) {
          candidates.push(resolve(extra));
        }
      }
    }

    candidates.push(...this.loadPersistedExtraRoots());

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of candidates) {
      const resolved = resolve(item);
      const key = resolved.toLowerCase();
      if (!seen.has(key) && !isSystemProtectedRoot(resolved)) {
        seen.add(key);
        unique.push(resolved);
      }
    }
    return unique;
  }

  public authorizeRoot(dirPath: string): {
    readonly added: boolean;
    readonly path: string;
    readonly roots: readonly string[];
  } {
    const trimmed = dirPath.trim();
    if (!trimmed) {
      throw new Error("Informe o caminho da pasta a autorizar.");
    }
    const resolved = resolve(trimmed);
    if (isSystemProtectedRoot(resolved)) {
      throw new Error(
        "Por segurança, não é permitido autorizar a raiz inteira do disco ou pastas do sistema do Windows. Escolha uma pasta específica (ex.: D:\\Jobs)."
      );
    }
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      throw new Error(`Pasta não encontrada: ${resolved}`);
    }

    const existing = this.getAllowedRoots();
    const alreadyAllowed = existing.some((root) => isSubPath(root, resolved));
    if (!alreadyAllowed) {
      const persisted = this.loadPersistedExtraRoots();
      this.savePersistedExtraRoots([...persisted, resolved]);
    }
    return {
      added: !alreadyAllowed,
      path: resolved,
      roots: this.getAllowedRoots(),
    };
  }

  public isPathAllowed(candidatePath: string): boolean {
    const resolved = resolve(candidatePath);
    if (isSystemProtectedRoot(resolved)) return false;
    return this.getAllowedRoots().some((root) => isSubPath(root, resolved));
  }

  public isSensitiveClinicalPath(candidatePath: string): boolean {
    const resolved = resolve(candidatePath);
    const segments = resolved.split(/[\\/]+/).map(normalizeSegment);
    return segments.some((seg) => CLINICAL_PATH_SEGMENTS.has(seg));
  }

  public listProjects(): ProjectFolderInfo[] {
    const root = this.getProjectsRoot();
    const areas = ["design", "presenca_digital", "veterinaria", "secretaria"];
    const results: ProjectFolderInfo[] = [];

    for (const area of areas) {
      const areaDir = join(root, area);
      if (!existsSync(areaDir)) continue;
      for (const entry of readdirSync(areaDir)) {
        const fullPath = join(areaDir, entry);
        let st;
        try {
          st = statSync(fullPath);
        } catch {
          continue;
        }
        if (!st.isDirectory()) continue;
        const children = readdirSync(fullPath);
        const loose = children.filter((name) => {
          if (name.toLowerCase() === "readme.md") return false;
          try {
            return statSync(join(fullPath, name)).isFile();
          } catch {
            return false;
          }
        });
        results.push({
          area,
          name: entry,
          fullPath,
          looseFileCount: loose.length,
          totalEntries: children.length,
        });
      }
    }

    return results;
  }

  public findProject(query: string): ProjectFolderInfo | null {
    const q = normalizeSearch(query);
    const all = this.listProjects();
    if (!q) return all[0] ?? null;

    const exact = all.find((p) => normalizeSearch(p.name) === q);
    if (exact) return exact;

    const partial = all.find(
      (p) => normalizeSearch(p.name).includes(q) || q.includes(normalizeSearch(p.name))
    );
    return partial ?? null;
  }

  public resolveTargetPath(
    pathOrQuery: string,
    options: { readonly onlyFolders?: boolean; readonly onlyFiles?: boolean } = {}
  ): {
    readonly fullPath: string;
    readonly matchedLabel: string | null;
    readonly isDirectory: boolean;
  } | null {
    const raw = pathOrQuery.trim();
    if (!raw) return null;

    const looksLikeExplicitPath = isAbsolute(raw) || raw.includes("\\") || raw.includes("/");
    if (looksLikeExplicitPath) {
      const candidate = resolve(raw);
      if (!this.isPathAllowed(candidate)) {
        throw new Error(
          `Acesso bloqueado fora das pastas autorizadas (${candidate}). Autorize essa pasta primeiro se desejar liberá-la.`
        );
      }
      if (!existsSync(candidate)) {
        return null;
      }
      const st = statSync(candidate);
      if (options.onlyFolders && !st.isDirectory()) return null;
      if (options.onlyFiles && st.isDirectory()) return null;
      return {
        fullPath: candidate,
        matchedLabel: basename(candidate),
        isDirectory: st.isDirectory(),
      };
    }

    if (!options.onlyFiles) {
      const foundProject = this.findProject(raw);
      if (foundProject && existsSync(foundProject.fullPath)) {
        return {
          fullPath: foundProject.fullPath,
          matchedLabel: foundProject.name,
          isDirectory: true,
        };
      }
    }

    const pcMatches = this.searchOnPc(raw, options.onlyFolders === true, 10);
    const filtered = options.onlyFiles
      ? pcMatches.filter((m) => !m.isDirectory)
      : pcMatches;
    const match = filtered[0];
    if (!match) return null;
    return {
      fullPath: match.fullPath,
      matchedLabel: match.name,
      isDirectory: match.isDirectory,
    };
  }

  public openInExplorer(projectQuery?: string): {
    readonly openedPath: string;
    readonly matchedProject: string | null;
    readonly alreadyOpenedRecently?: boolean;
  } {
    const root = this.getProjectsRoot();
    let targetPath = root;
    let matchedProject: string | null = null;
    let targetIsFile = false;

    if (projectQuery && projectQuery.trim().length > 0) {
      const resolved = this.resolveTargetPath(projectQuery);
      if (resolved) {
        targetPath = resolved.fullPath;
        matchedProject = resolved.matchedLabel;
        targetIsFile = !resolved.isDirectory;
      }
    }

    const resolvedTarget = resolve(targetPath);
    if (!this.isPathAllowed(resolvedTarget)) {
      throw new Error("Acesso bloqueado fora das pastas autorizadas do usuário.");
    }

    const key = canonicalLaunchKey("folder", resolvedTarget);
    if (!this.tryClaimLaunchSlot(key)) {
      return { openedPath: resolvedTarget, matchedProject, alreadyOpenedRecently: true };
    }

    if (targetIsFile) {
      this.launcher("explorer.exe", [`/select,${resolvedTarget}`]);
    } else {
      this.launcher("explorer.exe", [resolvedTarget]);
    }

    return { openedPath: resolvedTarget, matchedProject, alreadyOpenedRecently: false };
  }

  public openFileOnPc(pathOrQuery: string): {
    readonly openedPath: string;
    readonly fileName: string;
    readonly extension: string;
    readonly mode: "default_app";
    readonly alreadyOpenedRecently?: boolean;
  } {
    const resolved = this.resolveTargetPath(pathOrQuery, { onlyFiles: true });
    if (!resolved) {
      throw new Error(`Não encontrei o arquivo "${pathOrQuery}" nas pastas autorizadas.`);
    }
    if (!this.isPathAllowed(resolved.fullPath)) {
      throw new Error("Acesso bloqueado fora das pastas autorizadas do usuário.");
    }
    if (isSecretFilePath(resolved.fullPath)) {
      throw new Error("Por segurança, a Jen não abre arquivos sensíveis de chaves, credenciais ou cofre.");
    }
    const ext = extname(resolved.fullPath).toLowerCase();
    if (ALWAYS_BLOCKED_OPEN_EXTENSIONS.has(ext)) {
      throw new Error(
        `Por segurança, abrir arquivos de sistema ou instaladores (${ext}) diretamente está bloqueado.`
      );
    }
    if (ext === ".exe") {
      throw new Error(
        "Por segurança, não executo arquivos .exe soltos. Peça para abrir o programa pelo nome (launch_app_on_pc) se estiver instalado."
      );
    }
    if (TRUSTED_LAUNCHER_EXTENSIONS.has(ext) && !this.isTrustedLauncherPath(resolved.fullPath)) {
      throw new Error(
        `Por segurança, atalhos e scripts (${ext}) só podem ser executados a partir da Área de Trabalho ou das suas pastas de projetos autorizadas (nunca direto de Downloads).`
      );
    }

    const launchKey = canonicalLaunchKey("file", resolved.fullPath);
    if (!this.tryClaimLaunchSlot(launchKey)) {
      return {
        openedPath: resolved.fullPath,
        fileName: basename(resolved.fullPath),
        extension: ext,
        mode: "default_app",
        alreadyOpenedRecently: true,
      };
    }

    if (!this.usesCustomLauncher && TRUSTED_LAUNCHER_EXTENSIONS.has(ext)) {
      const stem = basename(resolved.fullPath, ext);
      const focused = this.focusWindow(stem);
      if (focused.focused && focused.window) {
        return {
          openedPath: resolved.fullPath,
          fileName: basename(resolved.fullPath),
          extension: ext,
          mode: "default_app",
          alreadyOpenedRecently: true,
        };
      }
    }

    this.launcher("explorer.exe", [resolved.fullPath]);
    return {
      openedPath: resolved.fullPath,
      fileName: basename(resolved.fullPath),
      extension: ext,
      mode: "default_app",
      alreadyOpenedRecently: false,
    };
  }

  public openUrlOnPc(rawUrl: string): {
    readonly url: string;
    readonly openedWith: string;
    readonly alreadyOpenedRecently?: boolean;
  } {
    const trimmed = rawUrl.trim();
    const hasScheme =
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) &&
      !/^(?:localhost|127\.0\.0\.1):\d+/i.test(trimmed);
    const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withScheme);
    } catch {
      throw new Error(`Link inválido: "${rawUrl}".`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Por segurança, a Jen só abre links http:// ou https:// no navegador.");
    }
    const safeUrl = parsed.toString();
    const urlKey = canonicalLaunchKey("url", safeUrl);
    if (!this.tryClaimLaunchSlot(urlKey)) {
      return { url: safeUrl, openedWith: "Navegador (já aberto há instantes)", alreadyOpenedRecently: true };
    }
    const apps = this.listAllowedApps();
    const browser =
      apps.find((a) => a.id === "opera_gx" && a.installed && a.executablePath) ??
      apps.find((a) => a.id === "chrome" && a.installed && a.executablePath) ??
      apps.find((a) => a.id === "edge" && a.installed && a.executablePath);
    if (browser?.executablePath) {
      this.launcher(browser.executablePath, [safeUrl]);
      return { url: safeUrl, openedWith: browser.name };
    }
    this.launcher("explorer.exe", [safeUrl]);
    return { url: safeUrl, openedWith: "Navegador padrão" };
  }

  public listDirectory(
    pathOrQuery?: string,
    maxEntries = 60
  ): {
    readonly directoryPath: string;
    readonly entries: readonly DirectoryEntryInfo[];
    readonly totalEntries: number;
    readonly truncated: boolean;
  } {
    const target = pathOrQuery?.trim()
      ? this.resolveTargetPath(pathOrQuery, { onlyFolders: true })
      : {
          fullPath: this.getProjectsRoot(),
          matchedLabel: "projetos",
          isDirectory: true,
        };

    if (!target) {
      throw new Error(`Pasta não encontrada nas raízes autorizadas: ${pathOrQuery ?? ""}`);
    }
    if (!this.isPathAllowed(target.fullPath)) {
      throw new Error("Acesso bloqueado fora das pastas autorizadas.");
    }

    const rawNames = readdirSync(target.fullPath);
    const items: DirectoryEntryInfo[] = [];

    for (const name of rawNames) {
      const fullPath = join(target.fullPath, name);
      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }
      items.push({
        name,
        fullPath,
        isDirectory: st.isDirectory(),
        extension: st.isDirectory() ? "" : extname(name).toLowerCase(),
        sizeBytes: st.isDirectory() ? 0 : st.size,
        modifiedAt: st.mtime.toISOString(),
      });
    }

    items.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, "pt-BR");
    });

    const capped = Math.max(1, Math.min(200, maxEntries));
    return {
      directoryPath: target.fullPath,
      entries: items.slice(0, capped),
      totalEntries: items.length,
      truncated: items.length > capped,
    };
  }

  public async readLocalFile(
    pathOrQuery: string,
    options: {
      readonly maxChars?: number | undefined;
      readonly pdfReader?: LocalPdfReader | undefined;
      readonly channel?: EgressChannel | undefined;
    } = {}
  ): Promise<LocalFileReadOutput> {
    const channel = options.channel ?? "local_offline";
    const resolved = this.resolveTargetPath(pathOrQuery, { onlyFiles: true });
    if (!resolved) {
      return {
        ok: false,
        message: `Arquivo não encontrado nas pastas autorizadas: "${pathOrQuery}".`,
      };
    }

    const fullPath = resolved.fullPath;
    if (!this.isPathAllowed(fullPath)) {
      return {
        ok: false,
        blocked: true,
        message: "Acesso bloqueado fora das pastas autorizadas.",
      };
    }

    if (isSecretFilePath(fullPath)) {
      return {
        ok: false,
        blocked: true,
        message: "Arquivo sensível (credenciais, chave ou cofre) bloqueado por segurança.",
      };
    }

    if (channel === "cloud_mcp" && this.isSensitiveClinicalPath(fullPath)) {
      return {
        ok: false,
        blocked: true,
        offlineOnly: true,
        message:
          "BLOCK_OFFLINE_ONLY: arquivos clínicos/veterinários são 100% offline e bloqueados em canais de nuvem.",
      };
    }

    const st = statSync(fullPath);
    const maxBytes = 15 * 1024 * 1024;
    if (st.size > maxBytes) {
      return {
        ok: false,
        fullPath,
        fileName: basename(fullPath),
        sizeBytes: st.size,
        message: "Arquivo grande demais para leitura direta (limite de 15 MB).",
      };
    }

    const ext = extname(fullPath).toLowerCase();
    const maxChars = Math.max(500, Math.min(24000, options.maxChars ?? 12000));

    if (ext === ".pdf") {
      if (!options.pdfReader) {
        return {
          ok: false,
          fullPath,
          fileName: basename(fullPath),
          extension: ext,
          sizeBytes: st.size,
          message: "Leitor local de PDF não configurado neste contexto.",
        };
      }
      const buf = readFileSync(fullPath);
      const parsed = await options.pdfReader.readBuffer(buf, basename(fullPath));
      const truncated = parsed.preview.length > maxChars;
      return {
        ok: true,
        fullPath,
        fileName: parsed.fileName,
        extension: ext,
        sizeBytes: st.size,
        pageCount: parsed.pageCount,
        charCount: parsed.charCount,
        truncated,
        content: truncated ? parsed.preview.slice(0, maxChars) : parsed.preview,
        highlights: parsed.highlights,
        offlineOnly: this.isSensitiveClinicalPath(fullPath),
      };
    }

    if (!READABLE_TEXT_EXTENSIONS.has(ext) && ext !== "") {
      return {
        ok: false,
        fullPath,
        fileName: basename(fullPath),
        extension: ext,
        sizeBytes: st.size,
        message: `O arquivo "${basename(fullPath)}" (${ext}) não é texto/PDF legível diretamente. Posso abri-lo no programa padrão do Windows se quiser.`,
      };
    }

    const rawText = readFileSync(fullPath, "utf8");
    const truncated = rawText.length > maxChars;
    return {
      ok: true,
      fullPath,
      fileName: basename(fullPath),
      extension: ext,
      sizeBytes: st.size,
      charCount: rawText.length,
      truncated,
      content: truncated ? rawText.slice(0, maxChars) : rawText,
      offlineOnly: this.isSensitiveClinicalPath(fullPath),
    };
  }

  public listAllowedApps(): readonly AllowedAppInfo[] {
    return detectAllowedApps();
  }

  public launchApp(
    appIdOrName: string,
    targetPathOrQuery?: string
  ): {
    readonly appId: string;
    readonly appName: string;
    readonly executablePath: string;
    readonly targetPath: string | null;
    readonly alreadyOpenedRecently?: boolean;
  } {
    const query = normalizeSearch(appIdOrName);
    const apps = this.listAllowedApps();

    const aliases: Record<string, string> = {
      "antigravity ide": "antigravity_ide",
      "ide do antigravity": "antigravity_ide",
      "antigravity app": "antigravity",
      "antigravity": "antigravity",
      "antigravidade": "antigravity",
      "vs code": "vscode",
      "vscode": "vscode",
      "code": "vscode",
      "photoshop": "photoshop",
      "ps": "photoshop",
      "illustrator": "illustrator",
      "ai": "illustrator",
      "figma": "figma",
      "opera": "opera_gx",
      "opera gx": "opera_gx",
      "operagx": "opera_gx",
      "navegador": "opera_gx",
      "chrome": "chrome",
      "google chrome": "chrome",
      "edge": "edge",
      "obsidian": "obsidian",
      "acrobat": "acrobat",
      "explorer": "explorer",
      "explorador": "explorer",
      "notepad": "notepad",
      "bloco de notas": "notepad",
      "terminal": "terminal",
      "powershell": "terminal",
    };

    const mappedId = aliases[query] ?? query.replace(/\s+/g, "_");
    const app =
      apps.find((a) => a.id === mappedId) ??
      apps.find((a) => normalizeSearch(a.name).includes(query));

    if (!app) {
      throw new Error(
        `Aplicativo "${appIdOrName}" não está na lista segura da Jen. Disponíveis: ${apps
          .filter((a) => a.installed)
          .map((a) => a.name)
          .join(", ")}.`
      );
    }
    if (!app.installed || !app.executablePath) {
      throw new Error(`O aplicativo "${app.name}" não foi encontrado instalado neste computador.`);
    }

    let resolvedTarget: string | null = null;
    if (targetPathOrQuery && targetPathOrQuery.trim().length > 0) {
      const target = this.resolveTargetPath(targetPathOrQuery);
      if (!target) {
        throw new Error(`Caminho alvo não encontrado nas pastas autorizadas: "${targetPathOrQuery}".`);
      }
      if (!this.isPathAllowed(target.fullPath)) {
        throw new Error("Caminho alvo fora das pastas autorizadas.");
      }
      resolvedTarget = target.fullPath;
    }

    const appKey = canonicalLaunchKey("app", app.name);
    if (!this.tryClaimLaunchSlot(appKey)) {
      return {
        appId: app.id,
        appName: app.name,
        executablePath: app.executablePath,
        targetPath: resolvedTarget,
        alreadyOpenedRecently: true,
      };
    }

    if (!this.usesCustomLauncher && !resolvedTarget) {
      const focused = this.focusWindow(app.name);
      if (focused.focused && focused.window) {
        return {
          appId: app.id,
          appName: app.name,
          executablePath: app.executablePath,
          targetPath: resolvedTarget,
          alreadyOpenedRecently: true,
        };
      }
    }

    const exeExt = extname(app.executablePath).toLowerCase();
    if (TRUSTED_LAUNCHER_EXTENSIONS.has(exeExt)) {
      this.launcher("explorer.exe", [app.executablePath]);
    } else {
      this.launcher(app.executablePath, resolvedTarget ? [resolvedTarget] : []);
    }
    return {
      appId: app.id,
      appName: app.name,
      executablePath: app.executablePath,
      targetPath: resolvedTarget,
      alreadyOpenedRecently: false,
    };
  }

  public activateWorkMode(
    mode: WorkModeId,
    projectQuery?: string
  ): {
    readonly mode: WorkModeId;
    readonly openedFolder: string | null;
    readonly launchedApps: readonly string[];
    readonly skippedApps: readonly string[];
    readonly summary: string;
  } {
    const apps = this.listAllowedApps();
    const byId = new Map(apps.map((a) => [a.id, a]));
    const launchedApps: string[] = [];
    const skippedApps: string[] = [];
    let openedFolder: string | null = null;

    if (projectQuery && projectQuery.trim().length > 0) {
      const target = this.resolveTargetPath(projectQuery, { onlyFolders: true });
      if (target) {
        openedFolder = target.fullPath;
      }
    }

    const desiredApps: Record<WorkModeId, readonly string[]> = {
      design: ["photoshop", "figma"],
      dev: ["antigravity"],
      conteudo: ["opera_gx", "obsidian"],
      foco: ["obsidian"],
    };

    for (const appId of desiredApps[mode]) {
      const info = byId.get(appId);
      if (info?.installed && info.executablePath) {
        const argPath =
          (appId === "antigravity_ide" || appId === "vscode") && openedFolder
            ? [openedFolder]
            : [];
        this.launcher(info.executablePath, argPath);
        launchedApps.push(info.name);
        if (mode === "dev") break; // Avoid opening both Antigravity IDE and App simultaneously unless needed
      } else if (info) {
        skippedApps.push(info.name);
      }
    }

    if (openedFolder && mode !== "dev") {
      this.launcher("explorer.exe", [openedFolder]);
    } else if (!openedFolder && mode === "design") {
      const designRoot = join(this.getProjectsRoot(), "design");
      mkdirSync(designRoot, { recursive: true });
      openedFolder = designRoot;
      this.launcher("explorer.exe", [designRoot]);
    }

    const parts: string[] = [`Modo ${mode} ativado.`];
    if (launchedApps.length > 0) parts.push(`Apps abertos: ${launchedApps.join(", ")}.`);
    if (openedFolder) parts.push(`Pasta aberta: ${openedFolder}.`);
    if (skippedApps.length > 0) parts.push(`Não instalados: ${skippedApps.join(", ")}.`);

    return {
      mode,
      openedFolder,
      launchedApps,
      skippedApps,
      summary: parts.join(" "),
    };
  }

  public planOrganizeProject(projectQuery: string): {
    readonly project: ProjectFolderInfo | null;
    readonly moves: readonly OrganizeMovePlan[];
  } {
    const project = this.findProject(projectQuery);
    if (!project) {
      return { project: null, moves: [] };
    }

    const entries = readdirSync(project.fullPath);
    const moves: OrganizeMovePlan[] = [];

    for (const fileName of entries) {
      if (fileName.toLowerCase() === "readme.md") continue;
      const full = join(project.fullPath, fileName);
      try {
        if (!statSync(full).isFile()) continue;
      } catch {
        continue;
      }
      const toSubfolder = classifyLooseFile(fileName);
      const destDir = join(project.fullPath, toSubfolder);
      const destPath = join(destDir, fileName);
      if (!existsSync(destPath)) {
        moves.push({
          fileName,
          from: full,
          toSubfolder,
          to: destPath,
        });
      }
    }

    return { project, moves };
  }

  public executeOrganizeProject(projectQuery: string): {
    readonly project: ProjectFolderInfo | null;
    readonly movedCount: number;
    readonly details: readonly string[];
  } {
    const { project, moves } = this.planOrganizeProject(projectQuery);
    if (!project) {
      return { project: null, movedCount: 0, details: [] };
    }

    const details: string[] = [];
    for (const move of moves) {
      mkdirSync(join(project.fullPath, move.toSubfolder), { recursive: true });
      renameSync(move.from, move.to);
      details.push(`${move.fileName} -> ${move.toSubfolder}/`);
    }

    return { project, movedCount: details.length, details };
  }

  /**
   * Read-only search across the user's primary folders and all authorized roots (including D:\Jobs).
   * Never modifies or deletes files; strictly local.
   */
  public searchOnPc(
    query: string,
    onlyFolders = false,
    maxResults = 10
  ): PcSearchMatch[] {
    const needle = normalizeSearch(query);
    if (needle.length < 2) return [];

    const home = resolve(homedir());
    const searchRoots: string[] = [
      join(home, "OneDrive", "Área de Trabalho"),
      join(home, "OneDrive", "Desktop"),
      join(home, "Desktop"),
      this.getProjectsRoot(),
    ];

    for (const allowedRoot of this.getAllowedRoots()) {
      if (allowedRoot.toLowerCase() === home.toLowerCase()) {
        // For user home, scan Desktop first, then primary user libraries
        searchRoots.push(
          join(home, "OneDrive", "Área de Trabalho"),
          join(home, "OneDrive", "Desktop"),
          join(home, "Desktop"),
          join(home, "OneDrive", "Documentos"),
          join(home, "OneDrive", "Documents"),
          join(home, "Documents"),
          join(home, "Downloads"),
          join(home, "Pictures")
        );
      } else {
        searchRoots.push(allowedRoot);
      }
    }

    const roots = searchRoots.filter((dir, idx, arr) => {
      const lower = dir.toLowerCase();
      return (
        arr.findIndex((other) => other.toLowerCase() === lower) === idx &&
        existsSync(dir)
      );
    });

    const scored: Array<{ score: number; match: PcSearchMatch }> = [];
    const seen = new Set<string>();
    const maxVisited = 4000;
    const capCandidates = Math.max(maxResults * 3, 24);
    let visited = 0;

    const walk = (dir: string, depth: number): void => {
      if (depth > 4 || scored.length >= capCandidates || visited >= maxVisited) return;
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }

      for (const name of entries) {
        if (scored.length >= capCandidates || visited >= maxVisited) return;
        if (name.startsWith(".") && name !== ".gemini") continue;
        if (SKIP_DIRS.has(name.toLowerCase())) continue;

        const fullPath = join(dir, name);
        let st;
        try {
          st = statSync(fullPath);
        } catch {
          continue;
        }
        visited += 1;
        const isDirectory = st.isDirectory();
        const normName = normalizeSearch(name);
        const cleanName = normName.replace(/[_.-]+/g, " ").replace(/\s+/g, " ").trim();
        const cleanNeedle = needle.replace(/[_.-]+/g, " ").replace(/\s+/g, " ").trim();
        const cleanRelPath = normalizeSearch(fullPath).replace(/[\\/ _.-]+/g, " ").trim();

        const needleTokens = cleanNeedle.split(" ").filter((t) => t.length >= 2);
        const tokenHits = needleTokens.filter(
          (t) =>
            cleanName.includes(t) ||
            cleanRelPath.includes(t) ||
            (t.length >= 4 && cleanName.includes(t.slice(0, 4)))
        ).length;
        const allTokensMatch = needleTokens.length > 0 && tokenHits === needleTokens.length;
        const strongPartialMatch =
          needleTokens.length >= 2 &&
          tokenHits >= needleTokens.length - 1 &&
          needleTokens.some((t) => t.length >= 4 && cleanName.includes(t));

        if (
          (!onlyFolders || isDirectory) &&
          normName.length >= 2 &&
          (normName.includes(needle) ||
            needle.includes(normName) ||
            cleanName.includes(cleanNeedle) ||
            allTokensMatch ||
            strongPartialMatch) &&
          !seen.has(fullPath.toLowerCase())
        ) {
          seen.add(fullPath.toLowerCase());
          let score = 1;
          if (normName === needle || cleanName === cleanNeedle) score = 100;
          else if (cleanName.includes(cleanNeedle)) score = 85;
          else if (allTokensMatch) score = 75;
          else if (strongPartialMatch) score = 55;
          else if (normName.startsWith(needle)) score = 60;
          else if (normName.includes(needle)) score = 30;
          else score = 10;
          scored.push({
            score,
            match: {
              name,
              fullPath,
              isDirectory,
              extension: isDirectory ? "" : extname(name).toLowerCase(),
              sizeBytes: isDirectory ? 0 : st.size,
              modifiedAt: st.mtime.toISOString(),
            },
          });
        }

        if (isDirectory && depth < 4) {
          walk(fullPath, depth + 1);
        }
      }
    };

    for (const rootDir of roots) {
      walk(rootDir, 0);
      if (scored.length >= capCandidates) break;
    }

    scored.sort((a, b) => b.score - a.score || a.match.fullPath.length - b.match.fullPath.length);
    return scored.slice(0, maxResults).map((s) => s.match);
  }
}
