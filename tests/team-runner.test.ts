import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJenLocalHttpServer } from "../src/api/local-server.js";
import { VaultCipher } from "../src/crypto/cipher.js";
import { JenHybridBrain } from "../src/engines/ai-brain.js";
import { JenOrchestrator } from "../src/engines/orchestrator.js";
import { TeamProjectRunner } from "../src/engines/team-runner.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { JenVault } from "../src/storage/vault.js";

test("Dynamic open-domain specialists, freshness/outdated detection, regeneration, and Veterinaria offline lock", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-team-freshness-"));
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const orchestrator = new JenOrchestrator(gateway);

  try {
    // 1. Open domain creation (arbitrary domain: "Arquitetura")
    const createdArch = orchestrator.specialists.createSpecialist(
      {
        name: "Consultor de Arquitetura",
        role: "Planejar layout funcional de ambientes",
        domain: "Arquitetura",
        compartmentScope: "design",
        instructions: "Propor plantas práticas e iluminação natural.",
        staleAfterDays: 14,
      },
      "local_offline"
    );
    assert.equal(createdArch.ok, true);
    assert.equal(createdArch.data?.domain, "arquitetura");
    assert.equal(createdArch.data?.version, 1);
    assert.equal(createdArch.data?.staleAfterDays, 14);
    assert.equal(createdArch.data?.isOutdated, false);

    // 2. Freshness check detects outdated specialist after staleAfterDays
    const futureDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    const futureList = orchestrator.specialists.listSpecialists("local_offline", futureDate);
    assert.equal(futureList.ok, true);
    const archFuture = futureList.data?.find((a) => a.id === createdArch.data?.id);
    assert.equal(archFuture?.isOutdated, true);

    // 3. Updating/regenerating specialist bumps version and refreshes instructions
    const refreshed = orchestrator.specialists.updateSpecialist(
      createdArch.data!.id,
      {
        instructions: "Propor plantas funcionais com ergonomia e normas 2027.",
        revisionNotes: "Revisão periódica de diretrizes.",
      },
      "local_offline"
    );
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.data?.version, 2);
    assert.equal(refreshed.data?.isOutdated, false);
    assert.equal(refreshed.data?.revisionNotes, "Revisão periódica de diretrizes.");

    // 4. Veterinaria team execution is strictly blocked on cloud_mcp
    const runner = new TeamProjectRunner(gateway, orchestrator, join(tempDir, "projetos"));
    const blockedTeam = await runner.runProject({
      projectName: "Prontuario Clinica",
      objective: "Revisar protocolos",
      compartment: "veterinaria",
      channel: "cloud_mcp",
      steps: [
        {
          specialistName: "Apoio Clinico",
          role: "Resumo clínico",
          domain: "veterinaria",
          taskPrompt: "Resumir protocolos",
        },
      ],
    });
    assert.equal(blockedTeam.ok, false);
    assert.equal(blockedTeam.decision, "BLOCK_OFFLINE_ONLY");
  } finally {
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("TeamProjectRunner coordinates multi-agent Instagram campaign with context handoff and manual-only posting", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-campaign-team-"));
  const projectsRoot = join(tempDir, "projetos");
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const orchestrator = new JenOrchestrator(gateway);

  const capturedPrompts: Array<{ name: string; systemPrompt: string; userPrompt: string; forceOffline: boolean }> = [];
  orchestrator.specialists.setLlmRunner(async (input) => {
    capturedPrompts.push({
      name: input.specialist.name,
      systemPrompt: input.systemPrompt,
      userPrompt: input.userPrompt,
      forceOffline: input.forceOffline,
    });
    return {
      text: `Entrega real de ${input.specialist.name}: plano prático focado em ${input.specialist.domain}.`,
      modelName: "gemini-test-mock",
      engineUsed: "gemini_hybrid",
    };
  });

  const runner = new TeamProjectRunner(gateway, orchestrator, projectsRoot);

  try {
    const firstRun = await runner.runProject({
      projectName: "Campanha Instagram Maio",
      objective: "Gerar autoridade e leads orgânicos em 3 posts semanais",
      compartment: "presenca_digital",
      channel: "cloud_mcp",
      steps: [
        {
          specialistName: "Estrategista de Instagram",
          role: "Definir pilares editoriais e calendário semanal",
          domain: "instagram",
          taskPrompt: "Monte o calendário semanal de 3 posts para autoridade.",
        },
        {
          specialistName: "Copywriter de Carrossel",
          role: "Escrever carrossel slide a slide sem clichê",
          domain: "copy",
          taskPrompt: "Escreva o carrossel principal baseado na estratégia definida.",
        },
        {
          specialistName: "Roteirista de Reels",
          role: "Criar roteiro curto com gancho forte e CTA",
          domain: "video",
          taskPrompt: "Crie 1 roteiro de Reels de 35s alinhado com a estratégia e copy.",
        },
      ],
    });

    assert.equal(firstRun.ok, true);
    assert.ok(firstRun.data);
    assert.equal(firstRun.data.manualPostingOnly, true);
    assert.equal(firstRun.data.steps.length, 3);
    assert.deepEqual(
      firstRun.data.steps.map((s) => s.lifecycle),
      ["created", "created", "created"]
    );

    // Verify manual-posting guardrail in system prompt + context handoff from Step 1 -> Step 2
    assert.equal(capturedPrompts.length, 3);
    assert.ok(capturedPrompts[0]!.systemPrompt.includes("NUNCA tente publicar automaticamente"));
    assert.ok(capturedPrompts[1]!.userPrompt.includes("Entrega real de Estrategista de Instagram"));
    assert.ok(capturedPrompts[2]!.userPrompt.includes("Entrega real de Copywriter de Carrossel"));

    // Verify disk artifacts & manual checklist
    assert.ok(firstRun.data.finalPackagePath);
    assert.equal(existsSync(firstRun.data.finalPackagePath), true);
    const finalDoc = readFileSync(firstRun.data.finalPackagePath, "utf8");
    assert.ok(finalDoc.includes("Checklist de Revisão e Publicação Manual"));
    assert.ok(finalDoc.includes("Estrategista de Instagram"));
    assert.ok(finalDoc.includes("Roteirista de Reels"));

    // Verify saved in Vault under presenca_digital
    assert.ok(firstRun.data.vaultItemId);
    const vaultItems = gateway.listItems("presenca_digital", "local_offline");
    assert.ok(vaultItems.data?.some((i) => i.id === firstRun.data?.vaultItemId));

    // Re-running reuses the fresh specialists instead of duplicating them
    const secondRun = await runner.runProject({
      projectName: "Campanha Instagram Junho",
      objective: "Continuidade editorial",
      compartment: "presenca_digital",
      channel: "cloud_mcp",
      steps: [
        {
          specialistName: "Estrategista de Instagram",
          role: "Definir pilares editoriais e calendário semanal",
          domain: "instagram",
          taskPrompt: "Monte o calendário de junho.",
        },
      ],
    });
    assert.equal(secondRun.ok, true);
    assert.equal(secondRun.data?.steps[0]?.lifecycle, "reused");
  } finally {
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("JenHybridBrain external tools & HTTP API expose create/update/run specialists and team projects", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-brain-team-api-"));
  const projectsRoot = join(tempDir, "projetos");
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const orchestrator = new JenOrchestrator(gateway);
  const brain = new JenHybridBrain(gateway, orchestrator, projectsRoot);

  // Stub LLM runner so tests never hit external network/Ollama
  orchestrator.specialists.setLlmRunner(async (input) => ({
    text: `Output mock de ${input.specialist.name}`,
    modelName: "mock-llm",
    engineUsed: input.forceOffline ? "ollama_offline" : "gemini_hybrid",
  }));

  const server = createJenLocalHttpServer(gateway, {
    projectsRoot,
    enableHybridBrain: false,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Brain tool: create_or_update_specialist (open domain)
    const createdTool = await brain.executeExternalToolCall(
      "create_or_update_specialist",
      {
        name: "Especialista em Copy Direta",
        role: "Escrever legendas persuasivas",
        domain: "copy_instagram",
        compartmentScope: "presenca_digital",
        instructions: "Foco em clareza e gancho nos 2 primeiros segundos.",
        staleAfterDays: 14,
      },
      "cloud_mcp"
    );
    assert.equal(createdTool.result["ok"], true);
    assert.equal(createdTool.result["lifecycle"], "created");

    // 2. Brain tool: run_specialist
    const runTool = await brain.executeExternalToolCall(
      "run_specialist",
      {
        specialistName: "Especialista em Copy Direta",
        taskPrompt: "Crie 2 legendas de bastidores.",
        saveDeliverableToDrawer: true,
      },
      "cloud_mcp"
    );
    assert.equal(runTool.result["ok"], true);
    assert.equal(runTool.result["manualPostingOnly"], true);
    assert.ok(String(runTool.result["output"]).includes("Especialista em Copy Direta"));

    // 3. Brain tool: run_project_team
    const teamTool = await brain.executeExternalToolCall(
      "run_project_team",
      {
        projectName: "Lançamento Identidade",
        objective: "Campanha de 1 semana para apresentação de portfólio",
        compartment: "presenca_digital",
        stepsJson: JSON.stringify([
          {
            specialistName: "Especialista em Copy Direta",
            role: "Escrever legendas persuasivas",
            domain: "copy_instagram",
            taskPrompt: "Escreva 3 legendas de portfólio.",
          },
          {
            specialistName: "Diretor de Prompts Visuais",
            role: "Criar direções de arte e prompts visuais para o designer",
            domain: "direcao_arte",
            taskPrompt: "Sugira direções visuais para cada uma das 3 legendas.",
          },
        ]),
      },
      "cloud_mcp"
    );
    assert.equal(teamTool.result["ok"], true);
    assert.equal(teamTool.result["manualPostingOnly"], true);
    assert.ok(teamTool.result["finalPackagePath"]);

    // 4. HTTP API: POST /api/specialists (open domain) + PATCH /api/specialists/:id + POST /api/team/run-project
    const createRes = await fetch(`${baseUrl}/api/specialists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Analista de Arquitetura",
        role: "Avaliar plantas e fluxos",
        domain: "arquitetura",
        compartmentScope: "design",
        instructions: "Foco em ergonomia.",
        staleAfterDays: 21,
      }),
    });
    const createJson = (await createRes.json()) as { ok: boolean; data?: { id: string; version: number } };
    assert.equal(createRes.status, 201);
    assert.equal(createJson.ok, true);
    assert.equal(createJson.data?.version, 1);

    const patchRes = await fetch(`${baseUrl}/api/specialists/${encodeURIComponent(createJson.data!.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instructions: "Foco em ergonomia e sustentabilidade.",
        revisionNotes: "Atualização manual via API",
      }),
    });
    const patchJson = (await patchRes.json()) as { ok: boolean; data?: { version: number } };
    assert.equal(patchRes.status, 200);
    assert.equal(patchJson.ok, true);
    assert.equal(patchJson.data?.version, 2);

    const runProjRes = await fetch(`${baseUrl}/api/team/run-project`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectName: "Projeto API Teste",
        objective: "Validar execução via endpoint",
        compartment: "presenca_digital",
        steps: [
          {
            specialistName: "Planejador Editorial",
            role: "Organizar pauta",
            domain: "instagram",
            taskPrompt: "Montar 3 ideias de posts.",
          },
        ],
      }),
    });
    const runProjJson = (await runProjRes.json()) as { ok: boolean; data?: { manualPostingOnly: boolean } };
    assert.equal(runProjRes.status, 200);
    assert.equal(runProjJson.ok, true);
    assert.equal(runProjJson.data?.manualPostingOnly, true);

    // 5. Async background job endpoint + GET /api/team/jobs
    const asyncRes = await fetch(`${baseUrl}/api/team/run-project`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectName: "Projeto Async Teste",
        objective: "Validar job em segundo plano",
        compartment: "presenca_digital",
        async: true,
        steps: [
          {
            specialistName: "Planejador Editorial",
            role: "Organizar pauta",
            domain: "instagram",
            taskPrompt: "Montar calendário rápido.",
          },
        ],
      }),
    });
    const asyncJson = (await asyncRes.json()) as { ok: boolean; data?: { id: string; status: string } };
    assert.equal(asyncRes.status, 202);
    assert.equal(asyncJson.ok, true);
    assert.ok(asyncJson.data?.id);

    // Poll briefly until the local deterministic job finishes and verify GET /api/team/jobs
    await new Promise((r) => setTimeout(r, 120));
    const jobsRes = await fetch(`${baseUrl}/api/team/jobs`);
    const jobsJson = (await jobsRes.json()) as {
      ok: boolean;
      data?: Array<{ id: string; status: string }>;
    };
    assert.equal(jobsRes.status, 200);
    assert.equal(jobsJson.ok, true);
    assert.ok(jobsJson.data?.some((j) => j.id === asyncJson.data?.id && j.status === "completed"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
