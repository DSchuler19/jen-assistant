import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type { Compartment, EgressChannel, ItemKind } from "../types.js";
import { COMPARTMENTS } from "../types.js";
import type { DirectoryEntryInfo, PcActionsEngine } from "./pc-actions.js";

export interface ManagedWorkspace {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly source: "jen_drawer" | "discovered_root" | "registered";
  readonly area: string;
  readonly offlineOnly: boolean;
  readonly tags: readonly string[];
  readonly notes: string;
  readonly nextActions: readonly string[];
  readonly stack: readonly string[];
  readonly isGitRepo: boolean;
  readonly updatedAt: string;
}

export interface WorkspaceGitStatus {
  readonly isGitRepo: boolean;
  readonly branch: string | null;
  readonly dirtyCount: number;
  readonly changedFiles: readonly string[];
  readonly recentCommits: readonly string[];
}

export interface WorkspacePackageSummary {
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly description?: string | undefined;
  readonly scripts?: readonly string[] | undefined;
}

export interface WorkspaceInspection {
  readonly ok: boolean;
  readonly blocked?: boolean;
  readonly offlineOnly?: boolean;
  readonly message?: string;
  readonly workspace?: ManagedWorkspace;
  readonly git?: WorkspaceGitStatus;
  readonly topEntries?: readonly DirectoryEntryInfo[];
  readonly keyFiles?: readonly string[];
  readonly readmeSummary?: string | null;
  readonly packageSummary?: WorkspacePackageSummary | null;
  readonly relatedVaultItems?: ReadonlyArray<{
    readonly id: string;
    readonly compartment: string;
    readonly title: string;
    readonly status: string;
    readonly kind: string;
  }>;
}

export interface WorkspaceManagerOptions {
  readonly registryPath?: string;
  readonly discoveryRoots?: readonly string[];
}

interface PersistedWorkspaceRecord {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly area: string;
  readonly tags: string[];
  readonly notes: string;
  readonly nextActions: string[];
  readonly updatedAt: string;
}

interface PersistedWorkspacesFile {
  readonly version: 1;
  readonly workspaces: PersistedWorkspaceRecord[];
  readonly updatedAt: string;
}

function normalizeSlug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "projeto";
}

function normalizeQuery(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function detectProjectStack(dirPath: string): string[] {
  const stack: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return stack;
  }
  const lowerSet = new Set(entries.map((e) => e.toLowerCase()));
  if (lowerSet.has("package.json")) stack.push("Node.js");
  if (lowerSet.has("tsconfig.json")) stack.push("TypeScript");
  if (lowerSet.has("pyproject.toml") || lowerSet.has("requirements.txt") || lowerSet.has(".venv")) {
    stack.push("Python");
  }
  if (lowerSet.has("cargo.toml")) stack.push("Rust");
  if (lowerSet.has("go.mod")) stack.push("Go");
  if (lowerSet.has("index.html") || lowerSet.has("vite.config.ts") || lowerSet.has("vite.config.js")) {
    stack.push("Web");
  }
  const hasDesignAssets = entries.some((name) =>
    [".psd", ".ai", ".fig", ".svg", ".png", ".jpg", ".jpeg"].includes(extname(name).toLowerCase())
  );
  if (hasDesignAssets) stack.push("Design/Mídia");
  if (entries.some((name) => extname(name).toLowerCase() === ".md")) {
    stack.push("Docs/Markdown");
  }
  return stack;
}

function readGitStatusSafe(dirPath: string): WorkspaceGitStatus {
  const gitMarker = join(dirPath, ".git");
  if (!existsSync(gitMarker)) {
    return {
      isGitRepo: false,
      branch: null,
      dirtyCount: 0,
      changedFiles: [],
      recentCommits: [],
    };
  }

  const runGit = (args: readonly string[]): string => {
    try {
      return execFileSync("git", [...args], {
        cwd: dirPath,
        timeout: 4000,
        windowsHide: true,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "";
    }
  };

  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]) || null;
  const statusRaw = runGit(["status", "--short"]);
  const changedFiles = statusRaw
    ? statusRaw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const logRaw = runGit(["log", "-n", "5", "--oneline"]);
  const recentCommits = logRaw
    ? logRaw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return {
    isGitRepo: true,
    branch,
    dirtyCount: changedFiles.length,
    changedFiles,
    recentCommits,
  };
}

function inferAreaFromPath(dirPath: string, fallback = "dev"): string {
  const lower = dirPath.toLowerCase();
  if (lower.includes("veterinaria") || /[\\/]vet(?:[\\/]|$)/.test(lower)) return "veterinaria";
  if (lower.includes("design") || lower.includes("logo")) return "design";
  if (lower.includes("presenca_digital") || lower.includes("instagram") || lower.includes("conteudo")) {
    return "presenca_digital";
  }
  if (lower.includes("secretaria")) return "secretaria";
  return fallback;
}

export class WorkspaceManager {
  private readonly pcActions: PcActionsEngine;
  private readonly gateway: PrivacyGateway;
  private readonly registryPath: string;
  private readonly customDiscoveryRoots: readonly string[] | undefined;

  public constructor(
    pcActions: PcActionsEngine,
    gateway: PrivacyGateway,
    options: WorkspaceManagerOptions = {}
  ) {
    this.pcActions = pcActions;
    this.gateway = gateway;
    this.registryPath = options.registryPath
      ? resolve(options.registryPath)
      : resolve(pcActions.getProjectsRoot(), "..", "data", "workspaces.json");
    this.customDiscoveryRoots = options.discoveryRoots?.map((r) => resolve(r));
  }

  private loadRegistry(): PersistedWorkspaceRecord[] {
    if (!existsSync(this.registryPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.registryPath, "utf8")) as Partial<PersistedWorkspacesFile>;
      if (!Array.isArray(parsed.workspaces)) return [];
      return parsed.workspaces.filter(
        (w): w is PersistedWorkspaceRecord =>
          Boolean(w && typeof w.path === "string" && typeof w.name === "string")
      );
    } catch {
      return [];
    }
  }

  private saveRegistry(records: readonly PersistedWorkspaceRecord[]): void {
    mkdirSync(dirname(this.registryPath), { recursive: true });
    const payload: PersistedWorkspacesFile = {
      version: 1,
      workspaces: [...records],
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(this.registryPath, JSON.stringify(payload, null, 2), "utf8");
  }

  private getDiscoveryContainerDirs(): string[] {
    if (this.customDiscoveryRoots) {
      return this.customDiscoveryRoots.filter((d) => existsSync(d));
    }
    const home = resolve(homedir());
    const homeLower = home.toLowerCase();
    const jenProjectsRoot = resolve(this.pcActions.getProjectsRoot()).toLowerCase();
    const containers: string[] = [];

    // Discover Antigravity scratch projects automatically (e.g. routine-gamifier / Taverna, face-swap-app, etc.)
    const antigravityScratch = join(home, ".gemini", "antigravity", "scratch");
    if (
      existsSync(antigravityScratch) &&
      this.pcActions.isPathAllowed(antigravityScratch)
    ) {
      containers.push(antigravityScratch);
    }

    for (const root of this.pcActions.getAllowedRoots()) {
      const norm = resolve(root);
      const lower = norm.toLowerCase();
      if (lower === homeLower || lower === jenProjectsRoot) continue;
      // If root is D:\Jobs and contains Jobs\, discover inside D:\Jobs\Jobs as well as siblings
      const nestedJobs = join(norm, "Jobs");
      if (existsSync(nestedJobs) && statSync(nestedJobs).isDirectory()) {
        containers.push(nestedJobs);
      }
      containers.push(norm);
    }

    return containers.filter((d, idx, arr) => {
      const lower = d.toLowerCase();
      return arr.findIndex((o) => o.toLowerCase() === lower) === idx && existsSync(d);
    });
  }

  public listWorkspaces(
    options: {
      readonly includeJenDrawers?: boolean | undefined;
      readonly area?: string | undefined;
      readonly query?: string | undefined;
    } = {}
  ): readonly ManagedWorkspace[] {
    const byPath = new Map<string, ManagedWorkspace>();

    const buildEntry = (
      dirPath: string,
      meta: {
        id?: string;
        name?: string;
        source: ManagedWorkspace["source"];
        area?: string;
        tags?: readonly string[];
        notes?: string;
        nextActions?: readonly string[];
        updatedAt?: string;
      }
    ): ManagedWorkspace | null => {
      const resolved = resolve(dirPath);
      if (!existsSync(resolved)) return null;
      let st;
      try {
        st = statSync(resolved);
      } catch {
        return null;
      }
      if (!st.isDirectory()) return null;

      const offlineOnly = this.pcActions.isSensitiveClinicalPath(resolved) || meta.area === "veterinaria";
      const name = meta.name?.trim() || basename(resolved);
      const area = offlineOnly ? "veterinaria" : meta.area?.trim() || inferAreaFromPath(resolved);

      return {
        id: meta.id?.trim() || normalizeSlug(name),
        name,
        path: resolved,
        source: meta.source,
        area,
        offlineOnly,
        tags: meta.tags ?? [],
        notes: meta.notes ?? "",
        nextActions: meta.nextActions ?? [],
        stack: detectProjectStack(resolved),
        isGitRepo: existsSync(join(resolved, ".git")),
        updatedAt: meta.updatedAt ?? st.mtime.toISOString(),
      };
    };

    // 1. Explicitly registered workspaces (highest priority metadata)
    for (const rec of this.loadRegistry()) {
      const entry = buildEntry(rec.path, {
        id: rec.id,
        name: rec.name,
        source: "registered",
        area: rec.area,
        tags: rec.tags,
        notes: rec.notes,
        nextActions: rec.nextActions,
        updatedAt: rec.updatedAt,
      });
      if (entry) {
        byPath.set(entry.path.toLowerCase(), entry);
      }
    }

    // 2. Jen's own drawer projects
    if (options.includeJenDrawers !== false) {
      for (const proj of this.pcActions.listProjects()) {
        const key = resolve(proj.fullPath).toLowerCase();
        if (byPath.has(key)) continue;
        const entry = buildEntry(proj.fullPath, {
          name: proj.name,
          source: "jen_drawer",
          area: proj.area,
        });
        if (entry) byPath.set(key, entry);
      }
    }

    // 3. Auto-discovered external workspaces in authorized project containers (e.g. D:\Jobs\Jobs)
    const jenAppRoot = resolve(this.pcActions.getProjectsRoot(), "..");
    if (existsSync(join(jenAppRoot, "package.json"))) {
      const key = jenAppRoot.toLowerCase();
      if (!byPath.has(key)) {
        const entry = buildEntry(jenAppRoot, {
          name: "Jen (Ativo)",
          source: "discovered_root",
          area: "dev",
          tags: ["jen", "principal"],
        });
        if (entry) byPath.set(key, entry);
      }
    }

    for (const container of this.getDiscoveryContainerDirs()) {
      let names: string[];
      try {
        names = readdirSync(container);
      } catch {
        continue;
      }
      for (const name of names) {
        if (name.startsWith(".") || name.toLowerCase() === "node_modules") continue;
        const fullPath = join(container, name);
        // Skip container folder "Jobs" itself when we already inspect D:\Jobs\Jobs children
        if (
          name.toLowerCase() === "jobs" &&
          existsSync(fullPath) &&
          this.getDiscoveryContainerDirs().some((c) => c.toLowerCase() === fullPath.toLowerCase())
        ) {
          continue;
        }
        const key = resolve(fullPath).toLowerCase();
        if (byPath.has(key)) continue;
        const extraTags: string[] = [];
        let displayName = name;
        if (name.toLowerCase() === "routine-gamifier") {
          displayName = "Taverna (routine-gamifier)";
          extraTags.push("taverna", "routine-gamifier", "rpg", "rotina");
        } else if (name.toLowerCase() === "face-swap-app") {
          displayName = "Reface Studio (face-swap-app)";
          extraTags.push("reface", "reface-studio", "face-swap-app");
        }
        const entry = buildEntry(fullPath, {
          name: displayName,
          source: "discovered_root",
          tags: extraTags,
        });
        if (entry) byPath.set(key, entry);
      }
    }

    let list = Array.from(byPath.values());

    if (options.area?.trim()) {
      const targetArea = normalizeQuery(options.area);
      list = list.filter((w) => normalizeQuery(w.area) === targetArea);
    }

    if (options.query?.trim()) {
      const q = normalizeQuery(options.query);
      list = list.filter(
        (w) =>
          normalizeQuery(w.name).includes(q) ||
          normalizeQuery(w.id).includes(q) ||
          normalizeQuery(w.path).includes(q) ||
          w.tags.some((t) => normalizeQuery(t).includes(q))
      );
    }

    list.sort((a, b) => {
      if (a.source === "registered" && b.source !== "registered") return -1;
      if (b.source === "registered" && a.source !== "registered") return 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return list;
  }

  public findWorkspace(nameOrPath: string): ManagedWorkspace | null {
    const raw = nameOrPath.trim();
    if (!raw) return null;
    const all = this.listWorkspaces();
    const resolvedLower = resolve(raw).toLowerCase();

    const byExactPath = all.find((w) => w.path.toLowerCase() === resolvedLower);
    if (byExactPath) return byExactPath;

    const q = normalizeQuery(raw);
    const exact = all.find(
      (w) => normalizeQuery(w.name) === q || normalizeQuery(w.id) === q
    );
    if (exact) return exact;

    const partial = all.find(
      (w) =>
        normalizeQuery(w.name).includes(q) ||
        q.includes(normalizeQuery(w.name)) ||
        normalizeQuery(w.id).includes(q)
    );
    if (partial) return partial;

    // Fallback: locate any matching folder inside authorized PC roots (Desktop, Documents, D:\Jobs, etc.)
    const folderMatches = this.pcActions.searchOnPc(raw, true, 1);
    const best = folderMatches[0];
    if (!best || !existsSync(best.fullPath)) return null;
    const offlineOnly = this.pcActions.isSensitiveClinicalPath(best.fullPath);
    let updatedAt = new Date().toISOString();
    try {
      updatedAt = statSync(best.fullPath).mtime.toISOString();
    } catch {
      // ignore
    }
    return {
      id: normalizeSlug(best.name),
      name: best.name,
      path: best.fullPath,
      source: "discovered_root",
      area: offlineOnly ? "veterinaria" : inferAreaFromPath(best.fullPath),
      offlineOnly,
      tags: [],
      notes: "",
      nextActions: [],
      stack: detectProjectStack(best.fullPath),
      isGitRepo: existsSync(join(best.fullPath, ".git")),
      updatedAt,
    };
  }

  public registerWorkspace(input: {
    readonly name?: string | undefined;
    readonly path: string;
    readonly area?: string | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly notes?: string | undefined;
    readonly nextActions?: readonly string[] | undefined;
  }): ManagedWorkspace {
    const resolvedPath = resolve(input.path.trim());
    if (!existsSync(resolvedPath) || !statSync(resolvedPath).isDirectory()) {
      throw new Error(`Diretório do projeto não encontrado: ${resolvedPath}`);
    }

    // Ensure root is authorized (respecting system-directory guards)
    if (!this.pcActions.isPathAllowed(resolvedPath)) {
      this.pcActions.authorizeRoot(resolvedPath);
    }

    const records = this.loadRegistry();
    const existingIdx = records.findIndex(
      (r) => resolve(r.path).toLowerCase() === resolvedPath.toLowerCase()
    );
    const existing = existingIdx >= 0 ? records[existingIdx] : undefined;
    const name = input.name?.trim() || existing?.name || basename(resolvedPath);
    const offlineOnly =
      this.pcActions.isSensitiveClinicalPath(resolvedPath) || input.area === "veterinaria";
    const area = offlineOnly
      ? "veterinaria"
      : input.area?.trim() || existing?.area || inferAreaFromPath(resolvedPath);

    const updatedRecord: PersistedWorkspaceRecord = {
      id: existing?.id ?? normalizeSlug(name),
      name,
      path: resolvedPath,
      area,
      tags: input.tags ? [...input.tags] : existing?.tags ?? [],
      notes: input.notes !== undefined ? input.notes : existing?.notes ?? "",
      nextActions: input.nextActions
        ? [...input.nextActions]
        : existing?.nextActions ?? [],
      updatedAt: new Date().toISOString(),
    };

    const nextRecords = [...records];
    if (existingIdx >= 0) {
      nextRecords[existingIdx] = updatedRecord;
    } else {
      nextRecords.push(updatedRecord);
    }
    this.saveRegistry(nextRecords);

    const found = this.findWorkspace(resolvedPath);
    if (!found) {
      throw new Error("Não foi possível carregar o workspace recém-registrado.");
    }
    return found;
  }

  public inspectWorkspace(
    nameOrPath: string,
    channel: EgressChannel = "local_offline"
  ): WorkspaceInspection {
    const workspace = this.findWorkspace(nameOrPath);
    if (!workspace) {
      return {
        ok: false,
        message: `Projeto/workspace "${nameOrPath}" não encontrado. Use list_managed_projects ou register_managed_project.`,
      };
    }

    if (workspace.offlineOnly && channel === "cloud_mcp") {
      return {
        ok: false,
        blocked: true,
        offlineOnly: true,
        workspace,
        message:
          "BLOCK_OFFLINE_ONLY: este projeto pertence à área clínica/veterinária (100% offline) e não pode ser inspecionado em canal de nuvem.",
      };
    }

    const dirListing = this.pcActions.listDirectory(workspace.path, 40);
    const git = readGitStatusSafe(workspace.path);

    const keyFileCandidates = [
      "README.md",
      "AGENTS.md",
      "DESIGN.md",
      "package.json",
      "tsconfig.json",
      "pyproject.toml",
      "Cargo.toml",
      "docker-compose.yml",
    ];
    const keyFiles = dirListing.entries
      .filter((e) => !e.isDirectory && keyFileCandidates.some((k) => k.toLowerCase() === e.name.toLowerCase()))
      .map((e) => e.name);

    let readmeSummary: string | null = null;
    const readmeEntry = dirListing.entries.find(
      (e) => !e.isDirectory && e.name.toLowerCase() === "readme.md"
    );
    if (readmeEntry) {
      try {
        const raw = readFileSync(readmeEntry.fullPath, "utf8").trim();
        readmeSummary = raw.length > 1200 ? `${raw.slice(0, 1200)}...` : raw;
      } catch {
        readmeSummary = null;
      }
    }

    let packageSummary: WorkspacePackageSummary | null = null;
    const pkgPath = join(workspace.path, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
          name?: string;
          version?: string;
          description?: string;
          scripts?: Record<string, string>;
        };
        packageSummary = {
          name: pkg.name,
          version: pkg.version,
          description: pkg.description,
          scripts: pkg.scripts ? Object.keys(pkg.scripts) : [],
        };
      } catch {
        packageSummary = null;
      }
    }

    // Cross-reference Jen's encrypted vault items related to this workspace
    const relatedVaultItems: Array<{
      id: string;
      compartment: string;
      title: string;
      status: string;
      kind: string;
    }> = [];
    const searchToken = workspace.name.split(/\s+/)[0] ?? workspace.name;
    const compartmentsToCheck: readonly Compartment[] =
      channel === "cloud_mcp"
        ? COMPARTMENTS.filter((c) => c !== "veterinaria")
        : COMPARTMENTS;

    for (const comp of compartmentsToCheck) {
      const res = this.gateway.listItems(comp, channel, { query: searchToken });
      if (!res.ok || !res.data) continue;
      for (const item of res.data.slice(0, 5)) {
        relatedVaultItems.push({
          id: item.id,
          compartment: item.compartment,
          title: item.title,
          status: item.status,
          kind: item.kind,
        });
      }
    }

    return {
      ok: true,
      workspace,
      git,
      topEntries: dirListing.entries,
      keyFiles,
      readmeSummary,
      packageSummary,
      relatedVaultItems: relatedVaultItems.slice(0, 12),
    };
  }

  public openWorkspace(
    nameOrPath: string,
    target: "antigravity" | "antigravity_ide" | "vscode" | "explorer" = "antigravity"
  ): {
    readonly workspace: ManagedWorkspace;
    readonly openedWith: string;
    readonly path: string;
  } {
    const workspace = this.findWorkspace(nameOrPath);
    if (!workspace) {
      throw new Error(`Projeto "${nameOrPath}" não encontrado nos workspaces gerenciados.`);
    }

    if (target === "explorer") {
      this.pcActions.openInExplorer(workspace.path);
      return { workspace, openedWith: "Explorador de Arquivos", path: workspace.path };
    }

    try {
      const launched = this.pcActions.launchApp(target, workspace.path);
      return { workspace, openedWith: launched.appName, path: workspace.path };
    } catch {
      this.pcActions.openInExplorer(workspace.path);
      return { workspace, openedWith: "Explorador de Arquivos (fallback)", path: workspace.path };
    }
  }

  public syncProjectUpdate(
    input: {
      readonly project: string;
      readonly summary: string;
      readonly compartment?: Compartment | undefined;
      readonly kind?: ItemKind | undefined;
      readonly nextAction?: string | undefined;
    },
    channel: EgressChannel
  ): {
    readonly ok: boolean;
    readonly blocked?: boolean | undefined;
    readonly message: string;
    readonly workspace?: ManagedWorkspace | undefined;
    readonly savedItemId?: string | undefined;
  } {
    const workspace = this.findWorkspace(input.project);
    const targetComp: Compartment =
      input.compartment ??
      (workspace && (COMPARTMENTS as readonly string[]).includes(workspace.area)
        ? (workspace.area as Compartment)
        : "secretaria");

    if (
      channel === "cloud_mcp" &&
      (targetComp === "veterinaria" || workspace?.offlineOnly)
    ) {
      return {
        ok: false,
        blocked: true,
        message:
          "BLOCK_OFFLINE_ONLY: atualizações clínicas/veterinárias são 100% offline e bloqueadas no canal de nuvem.",
      };
    }

    let updatedWorkspace = workspace ?? undefined;
    if (workspace) {
      const nextActions = input.nextAction?.trim()
        ? Array.from(new Set([...workspace.nextActions, input.nextAction.trim()])).slice(-8)
        : [...workspace.nextActions];
      const noteLine = `[${new Date().toISOString().slice(0, 10)}] ${input.summary.trim()}`;
      const combinedNotes = workspace.notes
        ? `${workspace.notes}\n${noteLine}`.slice(-2500)
        : noteLine;

      updatedWorkspace = this.registerWorkspace({
        name: workspace.name,
        path: workspace.path,
        area: workspace.area,
        tags: workspace.tags,
        notes: combinedNotes,
        nextActions,
      });
    }

    const title = `[${workspace?.name ?? input.project}] ${input.summary.trim().slice(0, 80)}`;
    const content = input.nextAction?.trim()
      ? `${input.summary.trim()}\nPróximo passo: ${input.nextAction.trim()}`
      : input.summary.trim();

    const captured = this.gateway.captureItem(
      {
        compartment: targetComp,
        title,
        content,
        kind: input.kind ?? "project",
        priority: "medium",
      },
      channel
    );

    if (!captured.ok) {
      return {
        ok: false,
        blocked: true,
        message: captured.message,
        workspace: updatedWorkspace,
      };
    }

    return {
      ok: true,
      message: `Atualização sincronizada na Jen (${targetComp}) para "${workspace?.name ?? input.project}".`,
      workspace: updatedWorkspace,
      savedItemId: captured.data?.id,
    };
  }
}
