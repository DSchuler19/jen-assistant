import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { VaultCipher } from "../src/crypto/cipher.js";
import { JenOrchestrator } from "../src/engines/orchestrator.js";
import { MAX_TOOLS_PER_SPECIALIST } from "../src/engines/specialist-factory.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { JenVault } from "../src/storage/vault.js";

function createTestContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jen-spec-test-"));
  const dbPath = path.join(tmpDir, "vault.sqlite");
  const cipher = VaultCipher.fromPassphrase(
    "test-secret-passphrase-2026",
    Buffer.from("0123456789abcdef")
  );
  const vault = new JenVault(dbPath, cipher);
  const gateway = new PrivacyGateway(vault);
  const orchestrator = new JenOrchestrator(gateway);
  return {
    tmpDir,
    orchestrator,
    cleanup: () => {
      vault.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test("SpecialistFactory creates, routes, enforces Veterinaria offline lock, tool cap, and sensitive confirmation", async () => {
  const ctx = createTestContext();
  try {
    const { specialists } = ctx.orchestrator;

    // 1. Bloqueio 100% offline para Veterinária em canal de nuvem
    const blockedVet = specialists.createSpecialist(
      {
        name: "Assistente Clínico Vet",
        role: "Apoio clínico veterinário",
        compartmentScope: "veterinaria",
        instructions: "Organizar prontuários locais.",
      },
      "cloud_mcp"
    );
    assert.equal(blockedVet.ok, false);
    assert.equal(blockedVet.decision, "BLOCK_OFFLINE_ONLY");

    // 2. Criação offline permitida para Veterinária, forçando privacyMode = offline_only
    const createdVet = specialists.createSpecialist(
      {
        name: "Assistente Clínico Vet",
        role: "Apoio clínico veterinário",
        compartmentScope: "veterinaria",
        instructions: "Organizar prontuários locais.",
        triggers: ["prontuario", "clinica vet"],
      },
      "local_offline"
    );
    assert.equal(createdVet.ok, true);
    assert.equal(createdVet.data?.privacyMode, "offline_only");

    // Não aparece no canal de nuvem
    const cloudList = specialists.listSpecialists("cloud_mcp");
    assert.equal(cloudList.ok, true);
    assert.equal(
      cloudList.data?.some((a) => a.id === createdVet.data?.id),
      false
    );

    // 3. Limite máximo de ferramentas por especialista (máx. 8)
    const tooManyTools = specialists.createSpecialist(
      {
        name: "Agente Exagerado",
        role: "Teste de limite",
        compartmentScope: "secretaria",
        instructions: "Teste",
        allowedTools: Array.from(
          { length: MAX_TOOLS_PER_SPECIALIST + 1 },
          (_, i) => `tool_${i}`
        ),
      },
      "local_offline"
    );
    assert.equal(tooManyTools.ok, false);

    // 4. Especialista personalizado com ferramenta sensível exige confirmação
    const custom = specialists.createSpecialist(
      {
        name: "Especialista em Copy",
        role: "Escrever roteiros e ganchos sem clichê",
        domain: "copy",
        compartmentScope: "presenca_digital",
        instructions: "Aplicar guia de voz e revisão anti-clichê.",
        qualityRules: ["Zero clichê de IA", "Frases curtas e diretas"],
        allowedTools: ["vault_capture_item", "pc_open_path"],
        triggers: ["copy", "roteiro de vendas", "gancho"],
      },
      "local_offline"
    );
    assert.equal(custom.ok, true);
    assert.ok(custom.data?.id);

    // Roteamento rápido Camada 1 encontra o especialista criado
    const routed = specialists.routeRequest(
      "Preciso de um roteiro de vendas direto ao ponto",
      "local_offline"
    );
    assert.equal(routed.ok, true);
    assert.equal(routed.data?.specialist.id, custom.data?.id);

    // Ferramenta sensível sem confirmação retorna pendingConfirmation
    const pendingRun = await specialists.runSpecialist(custom.data.id, {
      prompt: "Abrir pasta de entregas",
      requestedTool: "pc_open_path",
    });
    assert.equal(pendingRun.ok, true);
    assert.equal(pendingRun.data?.pendingConfirmation?.toolId, "pc_open_path");
    assert.equal(pendingRun.data?.usedTools.length, 0);

    // Ferramenta de escrita permitida executa normalmente
    const writeRun = await specialists.runSpecialist(custom.data.id, {
      prompt: "Salvar rascunho de gancho",
      requestedTool: "vault_capture_item",
      toolArgs: {
        title: "Gancho teste",
        content: "Texto direto sem clichê.",
      },
    });
    assert.equal(writeRun.ok, true);
    assert.deepEqual(writeRun.data?.usedTools, ["vault_capture_item"]);

    // Exclusão limpa de especialista personalizado
    const removed = specialists.deleteSpecialist(custom.data.id, "local_offline");
    assert.equal(removed.ok, true);
  } finally {
    ctx.cleanup();
  }
});
