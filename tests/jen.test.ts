import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJenLocalHttpServer } from "../src/api/local-server.js";
import { VaultCipher } from "../src/crypto/cipher.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { JenVault } from "../src/storage/vault.js";

test("Unified Jen Core server handles conversational missions, folder creation, and Veterinaria privacy lock", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-c-test-"));
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const projectsRoot = join(tempDir, "projetos");
  const server = createJenLocalHttpServer(gateway, {
    projectsRoot,
    enableHybridBrain: false,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Veterinaria stays 100% blocked on cloud_mcp
    const vetBlocked = gateway.captureItem(
      {
        compartment: "veterinaria",
        kind: "note",
        title: "Caso Thor",
        content: "Confidencial",
      },
      "cloud_mcp"
    );
    assert.equal(vetBlocked.ok, false);
    assert.equal(vetBlocked.decision, "BLOCK_OFFLINE_ONLY");

    // 2. Conversational mission starts a real 5-minute sprint
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "Jen, começa uma missão agora: jogar Valheim por 5 minutos",
      }),
    });
    const chatJson = (await chatRes.json()) as {
      ok: boolean;
      data?: { reply: string; delegatedTo: string[] };
    };
    assert.equal(chatJson.ok, true);
    assert.ok(chatJson.data?.reply.includes("Valheim"));

    const execRes = await fetch(`${baseUrl}/api/executive`);
    const execJson = (await execRes.json()) as {
      ok: boolean;
      data?: { activeSprint?: { missionTitle: string; minutesPlanned: number } };
    };
    assert.equal(execJson.ok, true);
    assert.equal(execJson.data?.activeSprint?.minutesPlanned, 5);

    // 3. Real local project folder creation
    const folderRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: 'Cria a pasta do projeto de design "Cafe Aurora"',
      }),
    });
    const folderJson = (await folderRes.json()) as { ok: boolean };
    assert.equal(folderJson.ok, true);
    assert.equal(
      existsSync(join(projectsRoot, "design", "Cafe_Aurora", "01_Briefing")),
      true
    );

    // 4. Content spark cleans filler and preserves word boundaries & formatting
    const sparkRes = await fetch(`${baseUrl}/api/content/spark`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic:
          "eu preciso que você faça um planejamento semanal pra mim para voltar a gravar conteúdo todo dia",
        saveAsDraft: true,
      }),
    });
    const sparkJson = (await sparkRes.json()) as {
      ok: boolean;
      data?: {
        topicSanitized: string;
        savedDraft?: { id: string; title: string; content: string };
      };
    };
    assert.equal(sparkJson.ok, true);
    assert.ok(sparkJson.data?.savedDraft);
    assert.equal(
      sparkJson.data!.savedDraft!.title.toLowerCase().includes("eu preciso"),
      false
    );
    assert.ok(sparkJson.data!.savedDraft!.content.includes("\n\n"));

    // 5. Persistent chat history returns saved turns
    const histRes = await fetch(`${baseUrl}/api/chat/history`);
    const histJson = (await histRes.json()) as {
      ok: boolean;
      data?: Array<{ sender: string; text: string }>;
    };
    assert.equal(histJson.ok, true);
    assert.ok((histJson.data?.length ?? 0) >= 4);

    // 6. Local DELETE removes item while cloud_mcp remains blocked on veterinaria
    const createdVet = gateway.captureItem(
      {
        compartment: "veterinaria",
        kind: "note",
        title: "Paciente Luna",
        content: "Retorno vacina",
      },
      "local_offline"
    );
    assert.equal(createdVet.ok, true);
    const vetCloudDel = gateway.deleteItem(createdVet.data!.id, "cloud_mcp");
    assert.equal(vetCloudDel.ok, false);
    assert.equal(vetCloudDel.decision, "BLOCK_OFFLINE_ONLY");

    const delRes = await fetch(
      `${baseUrl}/api/items/${sparkJson.data!.savedDraft!.id}`,
      { method: "DELETE" }
    );
    const delJson = (await delRes.json()) as { ok: boolean };
    assert.equal(delJson.ok, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
