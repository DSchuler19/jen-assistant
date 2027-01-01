import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";

const CLINICAL_BLOCK_MARKERS = [
  "paciente",
  "tutor",
  "prontuário",
  "prontuario",
  "veterinária",
  "veterinaria",
  "diagnóstico",
  "diagnostico",
  "exame",
  "receita",
  "crmv",
];

export interface VoiceOption {
  readonly id: string;
  readonly label: string;
  readonly style: string;
}

export const GEMINI_VOICE_CATALOG: readonly VoiceOption[] = [
  { id: "Aoede", label: "Aoede (Natural, fluida e calorosa — Recomendada)", style: "warm" },
  { id: "Despina", label: "Despina (Suave, realista e serena)", style: "smooth" },
  { id: "Kore", label: "Kore (Firme, executiva e clara)", style: "firm" },
  { id: "Leda", label: "Leda (Jovem, leve e expressiva)", style: "youthful" },
  { id: "Zephyr", label: "Zephyr (Brilhante e enérgica)", style: "bright" },
  { id: "Autonoe", label: "Autonoe (Voz clara de alta presença)", style: "bright" },
  { id: "Puck", label: "Puck (Masculina descontraída e ágil)", style: "upbeat" },
  { id: "Fenrir", label: "Fenrir (Masculina grave e imponente)", style: "excitable" },
];

export const GEMINI_TTS_MODELS: readonly { readonly id: string; readonly label: string }[] = [
  {
    id: "gemini-3.8-flash-tts",
    label: "Gemini 3.8 Flash TTS (Máximo realismo e expressividade — Recomendado)",
  },
  {
    id: "gemini-3.8-flash-lite-tts",
    label: "Gemini 3.8 Flash-Lite TTS (Ultra-rápido, baixa latência)",
  },
  {
    id: "gemini-2.5-flash-preview-tts",
    label: "Gemini 2.5 Flash TTS (Fallback estável)",
  },
  {
    id: "edge-tts",
    label: "Microsoft Edge Neural TTS (Backup clássico — Francisca)",
  },
];

export const GEMINI_LIVE_MODELS: readonly { readonly id: string; readonly label: string }[] = [
  {
    id: "gemini-3.8-live",
    label: "Gemini 3.8 Live (Full-Duplex realista e estável — Recomendado)",
  },
  {
    id: "gemini-4-live",
    label: "Gemini 4 Live (Geração 4 — Áudio nativo contínuo)",
  },
  {
    id: "gemini-3.1-flash-live-preview",
    label: "Gemini 3.1 Flash Live (Baixa latência)",
  },
  {
    id: "gemini-2.5-flash-native-audio-latest",
    label: "Gemini 2.5 Native Audio (Fallback clássico)",
  },
];

const GEMINI_TTS_FALLBACK_ORDER = [
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
  "gemini-2.5-flash-preview-tts",
] as const;

export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#<>]/g, " ")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/[A-Za-z]:\\Users\\\S+/gi, "pasta local")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function wrapPcm16AsWav(pcmData: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

function parseSampleRateFromMime(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/i);
  if (match?.[1]) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

export type TtsSynthesisResult =
  | {
      readonly mode: "neural_audio";
      readonly audio: Buffer;
      readonly mimeType: string;
      readonly provider: "gemini_tts" | "edge_tts";
      readonly model: string;
      readonly voice: string;
    }
  | { readonly mode: "offline_blocked"; readonly reason: string };

export class LocalTtsEngine {
  private readonly projectRoot: string;
  private readonly tmpDir: string;
  private readonly pythonExe: string;
  private readonly scriptPath: string;
  private readonly edgeVoiceName: string;

  public constructor(projectRoot: string, edgeVoiceName = "pt-BR-FranciscaNeural") {
    this.projectRoot = projectRoot;
    this.tmpDir = join(projectRoot, "data", "tmp-tts");
    const pythonW = join(projectRoot, ".venv", "Scripts", "pythonw.exe");
    this.pythonExe = existsSync(pythonW)
      ? pythonW
      : join(projectRoot, ".venv", "Scripts", "python.exe");
    this.scriptPath = join(projectRoot, "scripts", "speak_tts.py");
    this.edgeVoiceName = edgeVoiceName;
  }

  public isEdgeInstalled(): boolean {
    return existsSync(this.pythonExe) && existsSync(this.scriptPath);
  }

  public isInstalled(gateway?: PrivacyGateway): boolean {
    if (gateway?.getAiBrainConfig().hasGeminiKey) return true;
    return this.isEdgeInstalled();
  }

  private async tryGeminiTts(
    sanitizedText: string,
    apiKey: string,
    model: string,
    voiceName: string
  ): Promise<{ readonly audio: Buffer; readonly mimeType: string } | null> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 16000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: sanitizedText }],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(`Gemini TTS (${model}) erro ${response.status}: ${errBody.slice(0, 160)}`);
      }

      const json = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: {
                mimeType?: string;
                data?: string;
              };
            }>;
          };
        }>;
      };

      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        return null;
      }

      const rawBytes = Buffer.from(audioPart.inlineData.data, "base64");
      if (rawBytes.length === 0) return null;

      const rawMime = (audioPart.inlineData.mimeType ?? "audio/wav").toLowerCase();
      if (rawMime.includes("l16") || rawMime.includes("pcm")) {
        const rate = parseSampleRateFromMime(rawMime);
        return {
          audio: wrapPcm16AsWav(rawBytes, rate, 1),
          mimeType: "audio/wav",
        };
      }

      const normalizedMime = rawMime.split(";")[0]?.trim() || "audio/wav";
      return {
        audio: rawBytes,
        mimeType: normalizedMime,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async synthesizeWithEdge(sanitizedText: string): Promise<Buffer> {
    mkdirSync(this.tmpDir, { recursive: true });
    const outPath = join(this.tmpDir, `tts-${randomUUID()}.mp3`);

    try {
      await new Promise<void>((resolveDone, rejectDone) => {
        const proc = spawn(
          this.pythonExe,
          [this.scriptPath, outPath, this.edgeVoiceName],
          {
            cwd: this.projectRoot,
            windowsHide: true,
            env: { ...process.env, PYTHONIOENCODING: "utf-8" },
          }
        );

        let stderr = "";
        const timer = setTimeout(() => {
          proc.kill();
          rejectDone(new Error("Tempo limite ao gerar voz (Edge TTS)."));
        }, 15000);

        proc.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });

        proc.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0 && existsSync(outPath)) {
            resolveDone();
          } else {
            rejectDone(new Error(stderr.trim() || `Falha no Edge TTS (${String(code)})`));
          }
        });

        proc.stdin.write(sanitizedText, "utf8");
        proc.stdin.end();
      });

      return readFileSync(outPath);
    } finally {
      if (existsSync(outPath)) {
        try {
          unlinkSync(outPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  public async synthesize(
    rawText: string,
    gateway: PrivacyGateway,
    compartment?: string,
    overrides?: { readonly voiceName?: string | undefined; readonly ttsModel?: string | undefined }
  ): Promise<TtsSynthesisResult> {
    const overview = gateway.getStatusOverview();
    if (overview.settings.airGapMode) {
      return {
        mode: "offline_blocked",
        reason: "Modo Offline Estrito ativo — voz neural externa bloqueada por segurança.",
      };
    }

    const lower = rawText.toLowerCase();
    if (
      compartment === "veterinaria" ||
      CLINICAL_BLOCK_MARKERS.some((marker) => lower.includes(marker))
    ) {
      return {
        mode: "offline_blocked",
        reason: "Conteúdo protegido da área Veterinária — bloqueado para voz externa.",
      };
    }

    const cleaned = cleanForSpeech(rawText);
    if (!cleaned) {
      return {
        mode: "offline_blocked",
        reason: "Texto vazio.",
      };
    }

    // Scrub PII and user-protected vault terms before sending any text to cloud TTS
    const scrubbed = gateway.sanitizeText(cleaned, "cloud_mcp");
    if (!scrubbed.sanitized) {
      return {
        mode: "offline_blocked",
        reason: "Texto vazio após limpeza de privacidade.",
      };
    }

    const brainCfg = gateway.getAiBrainConfig();
    const apiKey = gateway.getGeminiApiKeyInternal();
    const selectedModel = overrides?.ttsModel ?? brainCfg.geminiTtsModel;
    const selectedVoice = overrides?.voiceName ?? brainCfg.geminiVoiceName;

    // 1. Primary path: Gemini 3.8 Flash TTS (with automatic failover across modern Gemini TTS models)
    if (apiKey && selectedModel !== "edge-tts") {
      const candidates = [selectedModel, ...GEMINI_TTS_FALLBACK_ORDER].filter(
        (m, idx, arr) => m !== "edge-tts" && arr.indexOf(m) === idx
      );

      let lastErr = "";
      for (const candidate of candidates) {
        try {
          const result = await this.tryGeminiTts(
            scrubbed.sanitized,
            apiKey,
            candidate,
            selectedVoice
          );
          if (result) {
            gateway.recordBrainAudit(
              "gemini_tts_speak",
              "cloud_mcp",
              "ALLOW_CLOUD_REDACTED",
              scrubbed.redactionCount,
              `TTS=${candidate}, voz=${selectedVoice}`
            );
            return {
              mode: "neural_audio",
              audio: result.audio,
              mimeType: result.mimeType,
              provider: "gemini_tts",
              model: candidate,
              voice: selectedVoice,
            };
          }
        } catch (err: unknown) {
          lastErr = err instanceof Error ? err.message : "Erro no Gemini TTS";
          gateway.recordBrainAudit(
            "gemini_tts_fallback",
            "cloud_mcp",
            "BLOCK_OFFLINE_ONLY",
            0,
            `${candidate}: ${lastErr.slice(0, 160)}`
          );
        }
      }
    }

    // 2. Fallback path: Microsoft Edge Neural TTS
    if (!this.isEdgeInstalled()) {
      return {
        mode: "offline_blocked",
        reason: apiKey
          ? "Gemini TTS temporariamente indisponível e backup local não instalado."
          : "Configure a chave do Google AI Studio ou instale o motor de voz.",
      };
    }

    const audio = await this.synthesizeWithEdge(scrubbed.sanitized);
    return {
      mode: "neural_audio",
      audio,
      mimeType: "audio/mpeg",
      provider: "edge_tts",
      model: "edge-tts",
      voice: this.edgeVoiceName,
    };
  }
}
