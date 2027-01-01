import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJenLocalHttpServer } from "../src/api/local-server.js";
import { VaultCipher } from "../src/crypto/cipher.js";
import { PrivacyGateway } from "../src/gateway/privacy-gateway.js";
import { JenVault } from "../src/storage/vault.js";
import { LocalTtsEngine, wrapPcm16AsWav } from "../src/voice/local-tts.js";

test("wrapPcm16AsWav creates a valid RIFF/WAVE header for 24kHz mono PCM16", () => {
  const pcm = Buffer.alloc(4800, 0x12);
  const wav = wrapPcm16AsWav(pcm, 24000, 1);

  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(wav.readUInt16LE(20), 1); // PCM
  assert.equal(wav.readUInt16LE(22), 1); // mono
  assert.equal(wav.readUInt32LE(24), 24000); // sample rate
  assert.equal(wav.readUInt32LE(40), pcm.length); // data chunk size
});

test("Voice engine settings, catalog endpoint, TTS privacy locks, and Live WS bridge enforcement", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "jen-voice-test-"));
  const cipher = new VaultCipher(randomBytes(32));
  const vault = new JenVault(join(tempDir, "jen.db"), cipher);
  const gateway = new PrivacyGateway(vault);
  const ttsEngine = new LocalTtsEngine(tempDir);
  const server = createJenLocalHttpServer(gateway, {
    projectsRoot: join(tempDir, "projetos"),
    ttsEngine,
    enableHybridBrain: false,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Default voice config in PrivacyGateway
    const defaults = gateway.getAiBrainConfig();
    assert.equal(defaults.geminiTtsModel, "gemini-3.8-flash-tts");
    assert.equal(defaults.geminiLiveModel, "gemini-3.8-live");
    assert.equal(defaults.geminiVoiceName, "Aoede");

    // 2. Updating voice config persists cleanly
    const updated = gateway.setAiBrainConfig(
      {
        geminiTtsModel: "gemini-3.8-flash-lite-tts",
        geminiLiveModel: "gemini-4-live",
        geminiVoiceName: "Despina",
      },
      "local_offline"
    );
    assert.equal(updated.ok, true);
    assert.equal(updated.data?.geminiTtsModel, "gemini-3.8-flash-lite-tts");
    assert.equal(updated.data?.geminiLiveModel, "gemini-4-live");
    assert.equal(updated.data?.geminiVoiceName, "Despina");

    // 3. Catalog endpoint exposes modern Gemini speech options
    const catRes = await fetch(`${baseUrl}/api/voice/catalog`);
    const catJson = (await catRes.json()) as {
      ok: boolean;
      data?: {
        voices: Array<{ id: string }>;
        ttsModels: Array<{ id: string }>;
        liveModels: Array<{ id: string }>;
      };
    };
    assert.equal(catJson.ok, true);
    assert.ok(catJson.data?.voices.some((v) => v.id === "Aoede"));
    assert.ok(catJson.data?.ttsModels.some((m) => m.id === "gemini-3.8-flash-tts"));
    assert.ok(catJson.data?.liveModels.some((m) => m.id === "gemini-3.8-live"));

    // 4. TTS blocks Veterinaria content and Air-Gap mode strictly
    const vetSynth = await ttsEngine.synthesize(
      "Resumo do prontuário do paciente Thor",
      gateway,
      "veterinaria"
    );
    assert.equal(vetSynth.mode, "offline_blocked");

    gateway.setAirGapMode(true, "local_offline");
    const airGapSynth = await ttsEngine.synthesize("Olá mundo", gateway);
    assert.equal(airGapSynth.mode, "offline_blocked");

    // 5. Local WebSocket /api/voice/live handshake enforces Air-Gap privacy lock
    const wsAirGapMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/voice/live`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket air-gap test timed out"));
      }, 4000);
      ws.addEventListener("message", (ev) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(ev.data)) as Record<string, unknown>);
        ws.close();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("WebSocket failed to connect"));
      });
    });
    assert.equal(wsAirGapMsg["type"], "error");
    assert.equal(wsAirGapMsg["code"], "air_gap_blocked");

    // 6. Without Air-Gap and without key, Live WS returns missing_key cleanly
    gateway.setAirGapMode(false, "local_offline");
    const prevEnvKey = process.env["GEMINI_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    try {
      const wsNoKeyMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/voice/live`);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("WebSocket missing-key test timed out"));
        }, 4000);
        ws.addEventListener("message", (ev) => {
          clearTimeout(timer);
          resolve(JSON.parse(String(ev.data)) as Record<string, unknown>);
          ws.close();
        });
        ws.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("WebSocket failed to connect"));
        });
      });
      assert.equal(wsNoKeyMsg["type"], "error");
      assert.equal(wsNoKeyMsg["code"], "missing_key");
    } finally {
      if (prevEnvKey !== undefined) process.env["GEMINI_API_KEY"] = prevEnvKey;
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vault.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
