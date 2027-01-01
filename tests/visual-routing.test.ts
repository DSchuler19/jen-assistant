import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { VaultCipher } from "../src/crypto/cipher.js";
import { JenChatAgent } from "../src/engines/chat-agent.js";
import { JenOrchestrator } from "../src/engines/orchestrator.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { JenVault } from "../src/storage/vault.js";

test("JenChatAgent distinguishes plain chat (empty toolsUsed) from concrete tool actions", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-routing-test-"));
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const orchestrator = new JenOrchestrator(gateway);
  const agent = new JenChatAgent(orchestrator, join(tempDir, "projetos"));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("Offline test stub: skip live Ollama call");
  }) as typeof fetch;

  try {
    // 1. Plain question with no LLM configured -> no tool executed
    const plainQuestion = await agent.handleMessage("O que você acha de usar azul e dourado?");
    assert.deepEqual(plainQuestion.toolsUsed, []);

    // 1b. Plain casual statement with no LLM configured -> no tool executed
    const plainGreeting = await agent.handleMessage("Oi Jen, tudo bem por aí");
    assert.deepEqual(plainGreeting.toolsUsed, []);

    // 2. Concrete focus mission tool -> records start_focus_mission
    const focusRes = await agent.handleMessage("Começa uma missão de 10 minutos chamada Revisar logo");
    assert.deepEqual(focusRes.toolsUsed, ["start_focus_mission"]);

    // 3. Concrete pause mission tool -> records pause_or_complete_mission
    const pauseRes = await agent.handleMessage("Pausa a missão agora");
    assert.deepEqual(pauseRes.toolsUsed, ["pause_or_complete_mission"]);

    // 4. Concrete revenue opportunity tool -> records track_revenue_opportunity
    const financeRes = await agent.handleMessage("Registra uma proposta para cliente Ana de R$ 1200");
    assert.deepEqual(financeRes.toolsUsed, ["track_revenue_opportunity"]);

    // 5. Concrete content generation tool -> records spark_content_ideas
    const contentRes = await agent.handleMessage("Cria pautas de reels sobre design minimalista");
    assert.deepEqual(contentRes.toolsUsed, ["spark_content_ideas"]);
  } finally {
    globalThis.fetch = originalFetch;
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
