import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJenLocalHttpServer } from "../src/api/local-server.js";
import { VaultCipher } from "../src/crypto/cipher.js";
import { JenHybridBrain } from "../src/engines/ai-brain.js";
import { JenOrchestrator } from "../src/engines/orchestrator.js";
import { PcActionsEngine } from "../src/engines/pc-actions.js";
import { WorkspaceManager } from "../src/engines/workspace-manager.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { createJenMcpServer } from "../src/mcp/server.js";
import { JenVault } from "../src/storage/vault.js";

function setupSandbox() {
  const base = mkdtempSync(join(tmpdir(), "jen-pc-ws-test-"));
  const dataDir = join(base, "data");
  const projectsRoot = join(base, "projetos");
  const externalJobs = join(base, "DiskD_Jobs");
  const jobsContainer = join(externalJobs, "Jobs");
  const studioDir = join(jobsContainer, "StudioEditor");
  const vetDir = join(externalJobs, "Vet");
  const unauthDir = join(base, "DiskD_Jobs2"); // tests prefix-traversal protection
  const desktopDir = join(base, "Desktop");
  const downloadsDir = join(base, "Downloads");

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(projectsRoot, "design", "Marca_Solar"), { recursive: true });
  mkdirSync(studioDir, { recursive: true });
  mkdirSync(vetDir, { recursive: true });
  mkdirSync(unauthDir, { recursive: true });
  mkdirSync(desktopDir, { recursive: true });
  mkdirSync(downloadsDir, { recursive: true });

  writeFileSync(
    join(studioDir, "package.json"),
    JSON.stringify({
      name: "studio-editor",
      version: "0.4.0",
      description: "Editor visual de mídia",
      scripts: { dev: "vite", build: "tsc && vite build" },
    }),
    "utf8"
  );
  writeFileSync(
    join(studioDir, "README.md"),
    "# StudioEditor\n\nEditor local de vídeo e layouts.",
    "utf8"
  );
  writeFileSync(join(studioDir, "tsconfig.json"), "{}", "utf8");
  writeFileSync(join(studioDir, "script.bat"), "@echo off\necho launcher", "utf8");
  writeFileSync(join(studioDir, "danger.ps1"), "Write-Host danger", "utf8");
  writeFileSync(join(desktopDir, "Taverna.lnk"), "shortcut", "utf8");
  writeFileSync(join(desktopDir, "Iniciar Taverna.vbs"), "' launcher", "utf8");
  writeFileSync(join(downloadsDir, "untrusted.bat"), "@echo off\necho nope", "utf8");
  writeFileSync(join(studioDir, ".env"), "SECRET_TOKEN=topsecret", "utf8");
  writeFileSync(join(vetDir, "prontuario_thor.txt"), "Paciente Thor, exame clínico privado.", "utf8");
  writeFileSync(join(unauthDir, "privado.txt"), "fora da raiz", "utf8");

  const cipher = VaultCipher.loadOrCreate(join(dataDir, "master.key"));
  const vault = new JenVault(join(dataDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const launched: Array<{ command: string; args: readonly string[] }> = [];

  const pcActions = new PcActionsEngine(projectsRoot, {
    configPath: join(dataDir, "pc-access.json"),
    allowedRoots: [desktopDir, downloadsDir],
    trustedLauncherDirs: [desktopDir, externalJobs],
    includeDefaultUserRoots: false,
    launcher: (command, args) => {
      launched.push({ command, args });
    },
  });

  return {
    base,
    dataDir,
    projectsRoot,
    externalJobs,
    jobsContainer,
    studioDir,
    vetDir,
    unauthDir,
    desktopDir,
    downloadsDir,
    vault,
    gateway,
    pcActions,
    launched,
    cleanup: () => {
      vault.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

test("PcActionsEngine enforces authorized roots, prefix boundaries, safe file open/read, and Veterinaria cloud lock", async () => {
  const ctx = setupSandbox();
  try {
    // Initially StudioEditor is outside allowed roots
    assert.equal(ctx.pcActions.isPathAllowed(ctx.studioDir), false);
    assert.throws(() => ctx.pcActions.listDirectory(ctx.studioDir), /bloqueado/i);

    // Block raw drive roots & system directories
    assert.throws(() => ctx.pcActions.authorizeRoot("C:\\"), /segurança/i);
    assert.throws(() => ctx.pcActions.authorizeRoot("C:\\Windows"), /segurança/i);

    // Authorize external jobs root and verify persistence + prefix safety
    const authRes = ctx.pcActions.authorizeRoot(ctx.externalJobs);
    assert.equal(authRes.added, true);
    assert.equal(ctx.pcActions.isPathAllowed(ctx.studioDir), true);
    // Sibling folder sharing the same string prefix must remain blocked
    assert.equal(ctx.pcActions.isPathAllowed(ctx.unauthDir), false);

    // Re-instantiating PcActionsEngine loads persisted extraRoots
    const reloaded = new PcActionsEngine(ctx.projectsRoot, {
      configPath: join(ctx.dataDir, "pc-access.json"),
      includeDefaultUserRoots: false,
    });
    assert.equal(reloaded.isPathAllowed(ctx.studioDir), true);

    // Search and directory listing work inside newly authorized root
    const matches = ctx.pcActions.searchOnPc("StudioEditor", false, 10);
    assert.ok(matches.some((m) => m.fullPath.toLowerCase() === ctx.studioDir.toLowerCase()));

    const dir = ctx.pcActions.listDirectory(ctx.studioDir, 20);
    assert.ok(dir.entries.some((e) => e.name === "README.md"));

    // Open folder & open safe file via injected launcher
    const folderOpen = ctx.pcActions.openInExplorer(ctx.studioDir);
    assert.equal(folderOpen.openedPath, ctx.studioDir);
    assert.equal(ctx.launched.at(-1)?.command, "explorer.exe");

    const fileOpen = ctx.pcActions.openFileOnPc(join(ctx.studioDir, "README.md"));
    assert.equal(fileOpen.fileName, "README.md");
    assert.equal(ctx.launched.at(-1)?.args[0], join(ctx.studioDir, "README.md"));

    // Desktop shortcuts (.lnk / .vbs) and trusted project launchers (.bat) succeed,
    // and duplicate launches of the same target ("Taverna.lnk" + "Iniciar Taverna.vbs") are deduplicated!
    const launchesBeforeTaverna = ctx.launched.length;
    const lnkOpen = ctx.pcActions.openFileOnPc(join(ctx.desktopDir, "Taverna.lnk"));
    assert.equal(lnkOpen.fileName, "Taverna.lnk");
    assert.equal(lnkOpen.alreadyOpenedRecently, false);
    assert.equal(ctx.launched.length, launchesBeforeTaverna + 1);

    const vbsOpenDup = ctx.pcActions.openFileOnPc(join(ctx.desktopDir, "Iniciar Taverna.vbs"));
    assert.equal(vbsOpenDup.fileName, "Iniciar Taverna.vbs");
    assert.equal(vbsOpenDup.alreadyOpenedRecently, true);
    assert.equal(ctx.launched.length, launchesBeforeTaverna + 1);

    const projBatOpen = ctx.pcActions.openFileOnPc(join(ctx.studioDir, "script.bat"));
    assert.equal(projBatOpen.fileName, "script.bat");
    assert.equal(projBatOpen.alreadyOpenedRecently, false);

    // Untrusted Downloads scripts, system scripts (.ps1), and secret files remain blocked
    assert.throws(() => ctx.pcActions.openFileOnPc(join(ctx.downloadsDir, "untrusted.bat")), /Downloads|Área de Trabalho/i);
    assert.throws(() => ctx.pcActions.openFileOnPc(join(ctx.studioDir, "danger.ps1")), /sistema|instaladores/i);
    assert.throws(() => ctx.pcActions.openFileOnPc(join(ctx.studioDir, ".env")), /sensíveis/i);

    // Safe http/https URL opening succeeds, unsafe protocols are blocked
    const openedUrl = ctx.pcActions.openUrlOnPc("https://github.com/google");
    assert.equal(openedUrl.url, "https://github.com/google");
    assert.throws(() => ctx.pcActions.openUrlOnPc("javascript:alert(1)"), /http:\/\/ ou https:\/\//i);
    assert.throws(() => ctx.pcActions.openUrlOnPc("file:///C:/Windows/win.ini"), /http:\/\/ ou https:\/\//i);

    // Read normal file succeeds, .env is blocked
    const readmeRead = await ctx.pcActions.readLocalFile(join(ctx.studioDir, "README.md"), {
      channel: "cloud_mcp",
    });
    assert.equal(readmeRead.ok, true);
    assert.match(readmeRead.content ?? "", /StudioEditor/);

    const envRead = await ctx.pcActions.readLocalFile(join(ctx.studioDir, ".env"), {
      channel: "local_offline",
    });
    assert.equal(envRead.ok, false);
    assert.equal(envRead.blocked, true);

    // Clinical/Vet path is strictly blocked on cloud_mcp, allowed on local_offline
    const vetCloud = await ctx.pcActions.readLocalFile(join(ctx.vetDir, "prontuario_thor.txt"), {
      channel: "cloud_mcp",
    });
    assert.equal(vetCloud.ok, false);
    assert.equal(vetCloud.blocked, true);
    assert.equal(vetCloud.offlineOnly, true);

    const vetLocal = await ctx.pcActions.readLocalFile(join(ctx.vetDir, "prontuario_thor.txt"), {
      channel: "local_offline",
    });
    assert.equal(vetLocal.ok, true);
    assert.equal(vetLocal.offlineOnly, true);
    assert.match(vetLocal.content ?? "", /Paciente Thor/);
  } finally {
    ctx.cleanup();
  }
});

test("WorkspaceManager, JenHybridBrain tools, HTTP API, and MCP server manage multi-disk projects safely", async () => {
  const ctx = setupSandbox();
  try {
    ctx.pcActions.authorizeRoot(ctx.externalJobs);
    const workspaceManager = new WorkspaceManager(ctx.pcActions, ctx.gateway, {
      registryPath: join(ctx.dataDir, "workspaces.json"),
    });

    // Discovers StudioEditor (under DiskD_Jobs/Jobs), Vet (marked offlineOnly), and Jen drawer project
    const list = workspaceManager.listWorkspaces();
    const studio = list.find((w) => w.name === "StudioEditor");
    const vet = list.find((w) => w.name === "Vet");
    const solar = list.find((w) => w.name === "Marca_Solar");
    assert.ok(studio, "StudioEditor should be discovered");
    assert.ok(studio.stack.includes("Node.js") && studio.stack.includes("TypeScript"));
    assert.ok(vet, "Vet folder should be discovered");
    assert.equal(vet.offlineOnly, true);
    assert.equal(vet.area, "veterinaria");
    assert.ok(solar, "Jen drawer project should be listed");

    // Sync update to hybrid drawer (secretaria) over cloud_mcp succeeds & links in vault
    const synced = workspaceManager.syncProjectUpdate(
      {
        project: "StudioEditor",
        summary: "Integração de timeline concluída",
        nextAction: "Testar exportação em 1080p",
        compartment: "secretaria",
      },
      "cloud_mcp"
    );
    assert.equal(synced.ok, true);
    assert.ok(synced.savedItemId);

    // Sync update to design over cloud_mcp respects LOCAL_DEFAULT consent lock until enabled
    const designBlocked = workspaceManager.syncProjectUpdate(
      {
        project: "StudioEditor",
        summary: "Ajuste visual de design",
        compartment: "design",
      },
      "cloud_mcp"
    );
    assert.equal(designBlocked.ok, false);
    assert.equal(designBlocked.blocked, true);

    // Same design update over local_offline succeeds cleanly
    const designLocal = workspaceManager.syncProjectUpdate(
      {
        project: "StudioEditor",
        summary: "Ajuste visual de design local",
        compartment: "design",
      },
      "local_offline"
    );
    assert.equal(designLocal.ok, true);

    // Inspect StudioEditor finds packageSummary, README, and linked vault item
    const inspected = workspaceManager.inspectWorkspace("StudioEditor", "cloud_mcp");
    assert.equal(inspected.ok, true);
    assert.equal(inspected.packageSummary?.name, "studio-editor");
    assert.match(inspected.readmeSummary ?? "", /Editor local de vídeo/);
    assert.ok((inspected.relatedVaultItems?.length ?? 0) >= 1);

    // Vet workspace inspection & sync are strictly blocked on cloud_mcp
    const vetInspectCloud = workspaceManager.inspectWorkspace("Vet", "cloud_mcp");
    assert.equal(vetInspectCloud.ok, false);
    assert.equal(vetInspectCloud.blocked, true);

    const vetSyncCloud = workspaceManager.syncProjectUpdate(
      { project: "Vet", summary: "Nota clínica" },
      "cloud_mcp"
    );
    assert.equal(vetSyncCloud.ok, false);
    assert.equal(vetSyncCloud.blocked, true);

    // JenHybridBrain external tool calls work end-to-end
    const orchestrator = new JenOrchestrator(ctx.gateway);
    const brain = new JenHybridBrain(ctx.gateway, orchestrator, ctx.projectsRoot, {
      pcActions: ctx.pcActions,
      workspaceManager,
    });

    const listTool = await brain.executeExternalToolCall("list_managed_projects", {}, "local_offline");
    assert.equal(listTool.result["ok"], true);
    assert.ok(Number(listTool.result["count"]) >= 3);

    const readTool = await brain.executeExternalToolCall(
      "read_local_file",
      { pathOrName: join(ctx.studioDir, "README.md") },
      "cloud_mcp"
    );
    assert.equal(readTool.result["ok"], true);

    const openFileTool = await brain.executeExternalToolCall(
      "open_file_on_pc",
      { pathOrName: join(ctx.studioDir, "README.md") },
      "local_offline"
    );
    assert.equal(openFileTool.result["ok"], true);

    // Local HTTP API endpoints respond cleanly
    const server = createJenLocalHttpServer(ctx.gateway, {
      projectsRoot: ctx.projectsRoot,
      enableHybridBrain: false,
      pcActions: ctx.pcActions,
      workspaceManager,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const wsRes = await fetch(`${baseUrl}/api/workspaces`);
      assert.equal(wsRes.status, 200);
      const wsJson = (await wsRes.json()) as { ok: boolean; data: Array<{ name: string }> };
      assert.equal(wsJson.ok, true);
      assert.ok(wsJson.data.some((w) => w.name === "StudioEditor"));

      const inspectRes = await fetch(`${baseUrl}/api/workspaces/inspect?project=StudioEditor`);
      assert.equal(inspectRes.status, 200);

      const vetBlockedRes = await fetch(`${baseUrl}/api/workspaces/inspect?project=Vet&channel=cloud_mcp`);
      assert.equal(vetBlockedRes.status, 403);

      const readRes = await fetch(`${baseUrl}/api/pc/read-file`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: join(ctx.studioDir, "README.md") }),
      });
      assert.equal(readRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // MCP server initializes cleanly with expanded tools
    const mcpServer = createJenMcpServer(ctx.gateway, {
      projectsRoot: ctx.projectsRoot,
      pcActions: ctx.pcActions,
      workspaceManager,
    });
    assert.ok(mcpServer);
  } finally {
    ctx.cleanup();
  }
});
