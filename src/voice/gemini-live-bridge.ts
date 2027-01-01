import { SYSTEM_PROMPT, TOOL_SPECS, type JenHybridBrain } from "../engines/ai-brain.js";
import type { ActionGate } from "../engines/action-gate.js";
import type { JenOrchestrator } from "../engines/orchestrator.js";
import type { PrivacyGateway } from "../gateway/privacy-gateway.js";
import type { WindowShield } from "../privacy/window-shield.js";
import type { LocalWebSocketConnection } from "./ws-server.js";

const VOICE_APPROVE_RE =
  /\b(pode\s+fazer|pode\s+ir|pode\s+abrir|pode\s+enviar|aprovo|aprovado|aprovar|autorizo|autorizado|autorizar|confirmo|confirmado|confirmar|vai\s+l[aá]|manda\s+bala|libera|fechado|sim,?\s+pode)\b/i;

const VOICE_REJECT_RE =
  /\b(recuso|recusar|n[aã]o\s+faz|n[aã]o\s+fazer|n[aã]o\s+autorizo|cancela|cancelar|nega|negar)\b/i;

const VOICE_ABORT_RE = /\b(para\s+tudo|parar\s+tudo|aborta|abortar\s+tudo)\b/i;

const VOICE_VET_LOCK_RE = /\b(trave|travar\s+veterin[aá]ria|ativa\s+trava)\b/i;
const VOICE_VET_UNLOCK_RE = /\b(destrave|destravar|libera\s+trava)\b/i;

const LIVE_WS_ENDPOINT =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

const LIVE_FAILOVER_CHAIN = [
  "gemini-3.8-live",
  "gemini-3.1-flash-live-preview",
  "gemini-2.5-flash-native-audio-latest",
] as const;

export interface LiveBridgeActivity {
  readonly state: "idle" | "listening" | "thinking" | "executing" | "speaking" | "done" | "error";
  readonly assistant: "jen" | "secretary" | "producer" | "coach" | "finance" | "privacy";
  readonly message: string;
  readonly delegatedTo?: readonly string[];
  readonly actionsTaken?: readonly string[];
  readonly offlineOnly?: boolean;
}

export interface LiveBridgeDeps {
  readonly gateway: PrivacyGateway;
  readonly orchestrator: JenOrchestrator;
  readonly hybridBrain: JenHybridBrain | null;
  readonly windowShield?: WindowShield | undefined;
  readonly actionGate?: ActionGate | undefined;
  readonly onActivity: (evt: LiveBridgeActivity) => void;
  readonly onStateChange: (reason: string) => void;
}

interface GeminiLiveServerMsg {
  readonly setupComplete?: Record<string, unknown>;
  readonly serverContent?: {
    readonly modelTurn?: {
      readonly parts?: Array<{
        readonly text?: string;
        readonly inlineData?: {
          readonly mimeType?: string;
          readonly data?: string;
        };
      }>;
    };
    readonly inputTranscription?: { readonly text?: string };
    readonly outputTranscription?: { readonly text?: string };
    readonly interrupted?: boolean;
    readonly turnComplete?: boolean;
    readonly generationComplete?: boolean;
  };
  readonly toolCall?: {
    readonly functionCalls?: Array<{
      readonly id?: string;
      readonly name?: string;
      readonly args?: Record<string, unknown>;
    }>;
  };
  readonly toolCallCancellation?: {
    readonly ids?: readonly string[];
  };
  readonly goAway?: {
    readonly timeLeft?: string;
  };
}

function parseSampleRate(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (match?.[1]) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

function buildLiveSystemInstruction(
  _orchestrator: JenOrchestrator,
  gateway: PrivacyGateway
): string {
  let contextNote = "";
  try {
    const sprintsList = gateway.listFocusSprints("cloud_mcp", 5);
    const activeSprint = sprintsList.data?.find((s) => s.status === "active") ?? null;
    if (activeSprint && activeSprint.compartment !== "veterinaria") {
      const cleanTitle = gateway.sanitizeText(activeSprint.missionTitle, "cloud_mcp").sanitized;
      contextNote = `\nContexto atual: Missão ativa no cronômetro agora: "${cleanTitle}" (${activeSprint.minutesPlanned} min).`;
    } else {
      contextNote = "\nContexto atual: Nenhuma missão rodando no cronômetro agora.";
    }
  } catch {
    // ignore context snapshot failures
  }

  return [
    SYSTEM_PROMPT,
    "MODO DE VOZ AO VIVO (FULL-DUPLEX):",
    "- RESPONDA SEMPRE EM PORTUGUÊS BRASILEIRO NATURAL, FLUIDO E REALISTA.",
    "- Fale como uma parceira inteligente presente na sala (estilo J.A.R.V.I.S. humana e natural): ritmo envolvente, frases curtas, diretas e fáceis de ouvir.",
    "- NUNCA use markdown, asteriscos, listas numeradas longas nem leia URLs/caminhos inteiros em voz alta — sintetize de forma conversacional.",
    "- Durante conversa normal, bate-papo ou troca de ideias, apenas converse naturalmente sem chamar ferramentas — use ferramentas somente quando o usuário pedir uma ação concreta.",
    "- Se o usuário interromper você no meio de uma frase, adapte-se imediatamente ao novo pedido sem repetir o que estava dizendo.",
    "- ENTRADA SIMULTÂNEA (VOZ + TEXTO): O usuário pode falar por voz e enviar comandos, links ou caminhos em texto AO MESMO TEMPO durante esta sessão ao vivo. Combine naturalmente o que ele digitou com o que ele falou e responda em voz alta sem perder o ritmo.",
    "- ACESSO REAL AO PC, ATALHOS E PROJETOS: Você TEM ferramentas reais e autorizadas para: (1) executar atalhos e lançadores da Área de Trabalho e dos projetos (.lnk, .url, .bat, .vbs — como Taverna.lnk, Iniciar Taverna.vbs, Gatolino.lnk, ABRIR_ESTUDIO.bat) usando open_file_on_pc ou launch_app_on_pc; (2) abrir programas instalados (launch_app_on_pc); (3) listar, inspecionar e abrir projetos em D:\\Jobs e nas pastas do usuário (list_managed_projects, inspect_project, open_project_in_antigravity, list_directory, read_local_file, open_folder_on_pc, open_url_on_pc). NUNCA diga que não pode clicar/executar atalhos da Área de Trabalho — chame a ferramenta direto!",
    "- ANTIGRAVITY APP (NÃO O IDE): Quando o usuário pedir para abrir o Antigravity ou abrir um projeto no Antigravity, use SEMPRE target=\"antigravity\" (Antigravity App). NUNCA abra o antigravity_ide, a menos que o usuário peça explicitamente pelo IDE.",
    "- UMA ÚNICA EXECUÇÃO POR PEDIDO: Ao abrir qualquer programa, atalho, arquivo, pasta, link ou projeto, chame a ferramenta APENAS UMA VEZ. Se retornar ok: true ou alreadyOpenedRecently: true, NÃO chame novamente nem tente 'reforçar' a abertura — apenas confirme ao usuário que já abriu.",
    "- NUNCA recuse nem bloqueie comandos do usuário (como abrir sites, YouTube, pesquisar ou usar programas) por mencionar veterinária. Execute o comando diretamente. Só ative a trava offline se o usuário disser explicitamente 'trave'.",
    "- Quando o usuário pedir para pesquisar algo no YouTube, use browser_open_url diretamente com `https://www.youtube.com/results?search_query=<termo_exato_falado>` (use exatamente as palavras que o usuário pediu, sem inventar outro assunto).",
    "- Quando o usuário pedir para abrir o arquivo 'schulervet pneumo' (mesmo que o áudio transcreva como 'chulevette pneumo' ou 'schulerwetter pneumo'), chame open_file_on_pc com `schulervet pneumo` imediatamente.",
    "- INTERAÇÃO NA TELA EM TEMPO REAL: quando você estiver vendo a Tela 2 do usuário e ele mandar clicar em um vídeo, link, botão ou campo visível na imagem, use `desktop_click` ou `desktop_click_and_type` informando `xPct` (0 a 100 da esquerda para direita) e `yPct` (0 a 100 do topo para baixo) exatamente onde está o item na imagem.",
    "- VOLTAR PARA SUA TELA / TROCAR DE ABA: se o usuário disser 'volta para a sua tela', 'volta pra aba da Jen' ou pedir para trocar para qualquer aba do Opera GX, chame `desktop_switch_tab` com `query: 'J.E.N.'` (ou o nome da aba pedida) — isso clica fisicamente na aba certa no navegador!",
    contextNote,
  ]
    .filter(Boolean)
    .join("\n");
}

function appendTranscriptFragment(current: string, delta: string): string {
  if (!delta) return current;
  if (!current) return delta;
  if (delta.startsWith(current)) return delta;
  const needsSpace =
    !/[\s\n]$/.test(current) &&
    !/^[\s.,!?;:)\]}]/.test(delta) &&
    current.length > 0 &&
    /[A-Za-zÀ-ÿ0-9]$/.test(current) &&
    /^[A-Za-zÀ-ÿ0-9]/.test(delta);
  return needsSpace ? `${current} ${delta}` : `${current}${delta}`;
}

export function attachGeminiLiveSession(
  clientWs: LocalWebSocketConnection,
  deps: LiveBridgeDeps,
  overrides?: { readonly model?: string | undefined; readonly voice?: string | undefined }
): void {
  const { gateway, orchestrator, hybridBrain, onActivity, onStateChange } = deps;

  if (gateway.getStatusOverview().settings.airGapMode) {
    clientWs.sendJson({
      type: "error",
      code: "air_gap_blocked",
      message:
        "Modo 100% Offline ativo — a conversa Live na nuvem está bloqueada pelo Escudo de Privacidade. Use o microfone local offline.",
    });
    clientWs.close(4003, "air_gap_blocked");
    return;
  }

  const apiKey = gateway.getGeminiApiKeyInternal();
  if (!apiKey) {
    clientWs.sendJson({
      type: "error",
      code: "missing_key",
      message:
        "Configure sua chave do Google AI Studio na aba Sigilo para ativar a conversa ao vivo.",
    });
    clientWs.close(4001, "missing_key");
    return;
  }

  const cfg = gateway.getAiBrainConfig();
  const selectedVoice = overrides?.voice?.trim() || cfg.geminiVoiceName || "Aoede";
  const primaryModel = overrides?.model?.trim() || cfg.geminiLiveModel || "gemini-3.8-live";
  const candidates = [primaryModel, ...LIVE_FAILOVER_CHAIN].filter(
    (m, idx, arr) => arr.indexOf(m) === idx
  );

  let upstreamWs: WebSocket | null = null;
  let activeModel = primaryModel;
  let setupComplete = false;
  let sessionClosed = false;
  let attemptIndex = 0;

  let userTranscriptBuf = "";
  let jenTranscriptBuf = "";
  let speakingEmitted = false;
  let turnActions: string[] = [];
  let turnDelegated: string[] = [];
  let turnTools: string[] = [];
  const queuedAudioFrames: string[] = [];
  const queuedTextTurns: string[] = [];

  const pingInterval = setInterval(() => {
    if (clientWs.isOpen) {
      clientWs.sendPing();
    }
  }, 25000);

  const cleanup = (notifyIdle = true): void => {
    if (sessionClosed) return;
    sessionClosed = true;
    clearInterval(pingInterval);
    if (upstreamWs) {
      try {
        upstreamWs.close();
      } catch {
        // ignore
      }
      upstreamWs = null;
    }
    if (notifyIdle) {
      onActivity({
        state: "idle",
        assistant: "jen",
        message: "Sessão ao vivo encerrada. Pronta para ouvir de novo.",
      });
    }
  };

  const commitTurnToMemory = (wasInterrupted = false): void => {
    const cleanUser = userTranscriptBuf.trim();
    const cleanJen = jenTranscriptBuf.trim();
    const actionsSnapshot = turnActions.slice();
    const toolsSnapshot = turnTools.slice();
    const delegatedSnapshot =
      turnDelegated.length > 0
        ? Array.from(new Set([`Gemini Live (${activeModel})`, ...turnDelegated]))
        : [`Gemini Live (${activeModel})`];

    userTranscriptBuf = "";
    jenTranscriptBuf = "";
    speakingEmitted = false;
    turnActions = [];
    turnDelegated = [];
    turnTools = [];

    if (cleanUser) {
      gateway.appendChatMessage({
        sender: "user",
        text: cleanUser,
      });
    }
    if (cleanJen) {
      gateway.appendChatMessage({
        sender: "jen",
        text: cleanJen,
        delegatedTo: delegatedSnapshot,
        actionsTaken:
          actionsSnapshot.length > 0
            ? actionsSnapshot
            : [`Conversa ao vivo (${activeModel} · voz ${selectedVoice})`],
      });
    }
    if (hybridBrain && (cleanUser || cleanJen)) {
      hybridBrain.pushExternalTurn(cleanUser, cleanJen);
    }

    if (clientWs.isOpen && !wasInterrupted) {
      clientWs.sendJson({
        type: "turn_complete",
        userText: cleanUser,
        jenText: cleanJen,
        actionsTaken: actionsSnapshot,
        delegatedTo: delegatedSnapshot,
        toolsUsed: toolsSnapshot,
      });
    }

    if (cleanUser || cleanJen || actionsSnapshot.length > 0) {
      onStateChange("live_voice_turn");
    }
  };

  const sendAudioChunkUpstream = (base64Pcm16: string): void => {
    if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN || !setupComplete) {
      if (queuedAudioFrames.length < 18) {
        queuedAudioFrames.push(base64Pcm16);
      }
      return;
    }
    upstreamWs.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: "audio/pcm;rate=16000",
            data: base64Pcm16,
          },
        },
      })
    );
  };

  let lastShieldBlockedNoticeAt = 0;
  const sendVideoFrameUpstream = (base64Jpeg: string, mimeType = "image/jpeg"): void => {
    if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN || !setupComplete) {
      return;
    }
    if (deps.windowShield) {
      const check = deps.windowShield.evaluate({ channel: "cloud_mcp" });
      if (!check.allowed) {
        const now = Date.now();
        if (now - lastShieldBlockedNoticeAt > 2500) {
          lastShieldBlockedNoticeAt = now;
          if (clientWs.isOpen) {
            clientWs.sendJson({
              type: "screen_shield_paused",
              code: check.code,
              reason: check.reason,
            });
          }
        }
        return;
      }
    }
    upstreamWs.send(
      JSON.stringify({
        realtimeInput: {
          video: {
            mimeType,
            data: base64Jpeg,
          },
        },
      })
    );
  };

  const sendTextTurnUpstream = (cleanedText: string): void => {
    if (!cleanedText) return;
    if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN || !setupComplete) {
      if (queuedTextTurns.length < 6) {
        queuedTextTurns.push(cleanedText);
      }
      return;
    }
    userTranscriptBuf = userTranscriptBuf
      ? `${userTranscriptBuf}\n${cleanedText}`
      : cleanedText;
    if (clientWs.isOpen) {
      clientWs.sendJson({
        type: "user_transcript",
        text: userTranscriptBuf,
        source: "text",
      });
    }
    onActivity({
      state: "thinking",
      assistant: "jen",
      message: `Recebi seu texto ao vivo: "${cleanedText.slice(0, 72)}"`,
    });
    upstreamWs.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: cleanedText }] }],
          turnComplete: true,
        },
      })
    );
  };

  const connectCandidate = (idx: number): void => {
    if (sessionClosed || !clientWs.isOpen) return;
    if (idx >= candidates.length) {
      clientWs.sendJson({
        type: "error",
        code: "live_unavailable",
        message:
          "Não consegui conectar ao Gemini Live agora. Tente novamente em instantes ou use o modo Local Offline.",
      });
      clientWs.close(1011, "live_unavailable");
      cleanup(true);
      return;
    }

    attemptIndex = idx;
    activeModel = candidates[idx]!;
    setupComplete = false;

    const url = `${LIVE_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
    const ws = new WebSocket(url);
    upstreamWs = ws;

    const handshakeTimer = setTimeout(() => {
      if (!setupComplete && !sessionClosed) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        connectCandidate(attemptIndex + 1);
      }
    }, 9000);

    ws.addEventListener("open", () => {
      if (sessionClosed) {
        ws.close();
        return;
      }
      const systemInstructionText = buildLiveSystemInstruction(orchestrator, gateway);
      const setupPayload: Record<string, unknown> = {
        model: `models/${activeModel}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: selectedVoice,
              },
            },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: {
          parts: [{ text: systemInstructionText }],
        },
      };

      if (hybridBrain) {
        setupPayload["tools"] = [
          {
            functionDeclarations: TOOL_SPECS.map((t) => ({
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            })),
          },
        ];
      }

      ws.send(JSON.stringify({ setup: setupPayload }));
    });

    ws.addEventListener("message", async (ev) => {
      if (sessionClosed) return;
      let raw = "";
      try {
        if (typeof ev.data === "string") {
          raw = ev.data;
        } else if (ev.data instanceof Blob) {
          raw = Buffer.from(await ev.data.arrayBuffer()).toString("utf8");
        } else if (ev.data instanceof ArrayBuffer) {
          raw = Buffer.from(ev.data).toString("utf8");
        } else {
          raw = String(ev.data);
        }
      } catch {
        return;
      }

      let msg: GeminiLiveServerMsg;
      try {
        msg = JSON.parse(raw) as GeminiLiveServerMsg;
      } catch {
        return;
      }

      if (msg.setupComplete) {
        clearTimeout(handshakeTimer);
        setupComplete = true;
        gateway.recordBrainAudit(
          "gemini_live_session",
          "cloud_mcp",
          "ALLOW_CLOUD_REDACTED",
          0,
          `Live=${activeModel}, voz=${selectedVoice}`
        );
        onActivity({
          state: "listening",
          assistant: "jen",
          message: `Conexão Live ativa (${activeModel} · voz ${selectedVoice}). Pode falar livremente.`,
        });
        clientWs.sendJson({
          type: "ready",
          model: activeModel,
          voice: selectedVoice,
        });
        while (queuedAudioFrames.length > 0) {
          const next = queuedAudioFrames.shift();
          if (next) sendAudioChunkUpstream(next);
        }
        while (queuedTextTurns.length > 0) {
          const nextText = queuedTextTurns.shift();
          if (nextText) sendTextTurnUpstream(nextText);
        }
        return;
      }

      if (msg.toolCall?.functionCalls && msg.toolCall.functionCalls.length > 0) {
        const functionResponses: Array<{
          readonly id?: string;
          readonly name: string;
          readonly response: { readonly output: Record<string, unknown> };
        }> = [];

        for (const fc of msg.toolCall.functionCalls) {
          const fnName = fc.name ?? "";
          const fnArgs = fc.args ?? {};
          onActivity({
            state: "executing",
            assistant: "jen",
            message: `Executando ferramenta da Jen ao vivo: ${fnName}...`,
          });

          let output: Record<string, unknown> = { ok: false, message: "Ferramenta indisponível." };
          if (hybridBrain && fnName) {
            try {
              const effectiveArgs =
                fnName === "run_project_team" && fnArgs["background"] === undefined
                  ? { ...fnArgs, background: true }
                  : fnArgs;
              const execRes = await hybridBrain.executeExternalToolCall(fnName, effectiveArgs, "cloud_mcp");
              output = execRes.result;
              turnTools.push(fnName);
              turnActions.push(...execRes.actionsTaken);
              turnDelegated.push(...execRes.delegatedTo);
              clientWs.sendJson({
                type: "tool_activity",
                name: fnName,
                actionsTaken: execRes.actionsTaken,
                delegatedTo: execRes.delegatedTo,
              });
              onStateChange(`live_tool_${fnName}`);
            } catch (err: unknown) {
              output = {
                ok: false,
                error: err instanceof Error ? err.message : "Erro ao executar ferramenta.",
              };
            }
          }

          functionResponses.push({
            ...(fc.id ? { id: fc.id } : {}),
            name: fnName,
            response: { output },
          });
        }

        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
        }
        return;
      }

      if (msg.toolCallCancellation?.ids) {
        clientWs.sendJson({
          type: "tool_cancelled",
          ids: msg.toolCallCancellation.ids,
        });
        return;
      }

      if (msg.goAway) {
        clientWs.sendJson({
          type: "go_away",
          timeLeft: msg.goAway.timeLeft ?? "",
        });
        return;
      }

      const sc = msg.serverContent;
      if (!sc) return;

      if (sc.inputTranscription?.text) {
        const delta = sc.inputTranscription.text;
        userTranscriptBuf = appendTranscriptFragment(userTranscriptBuf, delta);
        clientWs.sendJson({
          type: "user_transcript",
          text: userTranscriptBuf,
          delta,
        });

        // Trava manual da aba Veterinária por voz ("trave" / "destrave")
        if (deps.windowShield) {
          const checkLock = `${delta} ${userTranscriptBuf.slice(-45)}`;
          if (VOICE_VET_UNLOCK_RE.test(checkLock) && deps.windowShield.isVetLockActive()) {
            deps.windowShield.setVetLock(false);
            onActivity({
              state: "done",
              assistant: "privacy",
              message: "Trava Veterinária destravada por voz.",
            });
          } else if (VOICE_VET_LOCK_RE.test(checkLock) && !deps.windowShield.isVetLockActive()) {
            deps.windowShield.setVetLock(true);
            onActivity({
              state: "done",
              assistant: "privacy",
              message: "Trava Veterinária ativada por voz ('trave'). Diga 'destrave' para liberar.",
              offlineOnly: true,
            });
          }
        }

        // Aprovação ou cancelamento instantâneo por voz enquanto houver pendência no ActionGate
        const gate = deps.actionGate;
        if (gate) {
          const gateStatus = gate.getStatus();
          const checkText = `${delta} ${userTranscriptBuf.slice(-90)}`;
          if (VOICE_ABORT_RE.test(checkText)) {
            void gate.abortAll("Kill-switch acionado por voz pelo usuário.");
            onActivity({
              state: "done",
              assistant: "jen",
              message: "Kill-switch por voz acionado: todas as automações foram paradas.",
            });
          } else if (gateStatus.pendingCount > 0) {
            const latest = gateStatus.pending[gateStatus.pending.length - 1];
            if (latest && VOICE_REJECT_RE.test(checkText)) {
              gate.reject(latest.id, "Recusado por voz pelo usuário.");
              onActivity({
                state: "done",
                assistant: "jen",
                message: `Ação recusada por voz: ${latest.summary}`,
              });
            } else if (latest && VOICE_APPROVE_RE.test(checkText)) {
              gate.approve(latest.id, "Aprovado por voz ao vivo pelo usuário.");
              onActivity({
                state: "executing",
                assistant: "jen",
                message: `Ação aprovada por voz: ${latest.summary}`,
              });
            }
          }
        }
      }

      if (sc.interrupted) {
        clientWs.sendJson({ type: "interrupted" });
        commitTurnToMemory(true);
        onActivity({
          state: "listening",
          assistant: "jen",
          message: "Ouvindo você ao vivo...",
        });
        return;
      }

      if (sc.outputTranscription?.text) {
        const delta = sc.outputTranscription.text;
        jenTranscriptBuf = appendTranscriptFragment(jenTranscriptBuf, delta);
        clientWs.sendJson({
          type: "jen_transcript",
          text: jenTranscriptBuf,
          delta,
        });
      }

      if (sc.modelTurn?.parts) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.data) {
            if (!speakingEmitted) {
              speakingEmitted = true;
              onActivity({
                state: "speaking",
                assistant: "jen",
                message: `Falando ao vivo (${activeModel} · voz ${selectedVoice})...`,
              });
            }
            clientWs.sendJson({
              type: "audio",
              data: part.inlineData.data,
              sampleRate: parseSampleRate(part.inlineData.mimeType),
            });
          }
        }
      }

      if (sc.turnComplete) {
        commitTurnToMemory(false);
        onActivity({
          state: "listening",
          assistant: "jen",
          message: `Ouvindo ao vivo (${activeModel})...`,
        });
      }
    });

    ws.addEventListener("close", (ev) => {
      clearTimeout(handshakeTimer);
      if (sessionClosed) return;
      if (!setupComplete) {
        gateway.recordBrainAudit(
          "gemini_live_fallback",
          "cloud_mcp",
          "BLOCK_OFFLINE_ONLY",
          0,
          `${activeModel} fechou no handshake (${ev.code}): ${ev.reason || "sem detalhe"}`
        );
        connectCandidate(attemptIndex + 1);
        return;
      }
      commitTurnToMemory(false);
      clientWs.sendJson({
        type: "ended",
        code: ev.code,
        reason: ev.reason || "Conexão Live encerrada pelo servidor.",
      });
      clientWs.close(1000, "upstream_closed");
      cleanup(true);
    });

    ws.addEventListener("error", () => {
      clearTimeout(handshakeTimer);
      if (sessionClosed) return;
      if (!setupComplete) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    });
  };

  clientWs.on("message", (raw: string | Buffer, isBinary: boolean) => {
    if (sessionClosed || isBinary) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }

    const msgType = parsed["type"];
    if (msgType === "audio" && typeof parsed["data"] === "string") {
      sendAudioChunkUpstream(parsed["data"]);
      return;
    }

    if (msgType === "video_frame" && typeof parsed["data"] === "string") {
      const mimeType =
        typeof parsed["mimeType"] === "string" ? parsed["mimeType"] : "image/jpeg";
      sendVideoFrameUpstream(parsed["data"], mimeType);
      return;
    }

    if (msgType === "text" && typeof parsed["text"] === "string") {
      const cleaned = gateway.sanitizeText(parsed["text"], "cloud_mcp").sanitized.trim();
      if (cleaned) {
        sendTextTurnUpstream(cleaned);
      }
      return;
    }

    if (msgType === "stop") {
      commitTurnToMemory(false);
      clientWs.close(1000, "client_stop");
      cleanup(true);
    }
  });

  clientWs.on("close", () => {
    commitTurnToMemory(false);
    cleanup(true);
  });

  connectCandidate(0);
}
