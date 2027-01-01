/**
 * Full-duplex Web Audio client for Jen's local Gemini Live API WebSocket bridge.
 *
 * Key audio reliability invariants:
 * 1. Creates and unlocks a SINGLE native-rate AudioContext SYNCHRONOUSLY inside
 *    the user click/key gesture (BEFORE awaiting getUserMedia), avoiding Chromium
 *    autoplay suspension and Windows WASAPI/Bluetooth dual-context silence.
 * 2. Captures microphone audio resampled to 16 kHz 16-bit mono PCM via AudioWorklet.
 * 3. Plays 24 kHz 16-bit mono PCM chunks via createBuffer(1, len, sampleRate) on
 *    the same unlocked native-rate AudioContext with gapless scheduling & instant barge-in.
 */

export type LiveClientState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "ended";

export interface LiveVoiceClientCallbacks {
  readonly audioLevelsRef: { current: number[] };
  readonly onReady?: (info: { model: string; voice: string }) => void;
  readonly onStateChange?: (state: LiveClientState) => void;
  readonly onUserTranscript?: (text: string) => void;
  readonly onJenTranscript?: (text: string) => void;
  readonly onToolActivity?: (info: {
    name: string;
    actionsTaken: string[];
    delegatedTo: string[];
  }) => void;
  readonly onTurnComplete?: (info: {
    userText: string;
    jenText: string;
    actionsTaken: string[];
    delegatedTo: string[];
    toolsUsed: string[];
  }) => void;
  readonly onGoAway?: (timeLeft?: string) => void;
  readonly onScreenShieldPaused?: (reason: string) => void;
  readonly onError?: (message: string, code?: string) => void;
  readonly onClose?: () => void;
}

const PCM_CAPTURE_WORKLET_CODE = `
class JenPcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.outChunk = new Int16Array(1024);
    this.outIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    const len = ch.length;

    while (this.phase < len) {
      const idx = Math.floor(this.phase);
      const frac = this.phase - idx;
      const s0 = ch[idx] || 0;
      const s1 = idx + 1 < len ? ch[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.outChunk[this.outIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

      if (this.outIndex >= this.outChunk.length) {
        const transfer = this.outChunk.buffer.slice(0);
        this.port.postMessage(transfer, [transfer]);
        this.outIndex = 0;
      }
      this.phase += this.ratio;
    }
    this.phase -= len;
    return true;
  }
}
registerProcessor("jen-pcm16-capture", JenPcm16CaptureProcessor);
`;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return window.btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export class JenLiveVoiceClient {
  private readonly callbacks: LiveVoiceClientCallbacks;
  private ws: WebSocket | null = null;
  private mediaStream: MediaStream | null = null;

  // Single unified native-rate AudioContext for both capture and playback
  private audioCtx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private playAnalyser: AnalyserNode | null = null;
  private playGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackScriptNode: ScriptProcessorNode | null = null;
  private workletBlobUrl: string | null = null;

  private nextPlayTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private leftoverByte: number | null = null;
  private rafId: number | null = null;

  private state: LiveClientState = "idle";
  private closed = false;
  private muted = false;

  public constructor(callbacks: LiveVoiceClientCallbacks) {
    this.callbacks = callbacks;
  }

  public get isActive(): boolean {
    return !this.closed && this.state !== "idle" && this.state !== "ended";
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
  }

  public setOutputVolume(volume: number): void {
    if (this.playGain) {
      this.playGain.gain.value = Math.max(0, Math.min(1.5, volume));
    }
  }

  public async start(options?: { model?: string; voice?: string }): Promise<void> {
    if (this.closed) return;
    this.setState("connecting");

    // 1. Create & unlock unified native-rate AudioContext SYNCHRONOUSLY inside user gesture
    const ctx = new window.AudioContext();
    this.audioCtx = ctx;
    this.playGain = ctx.createGain();
    this.playGain.gain.value = 1.0;
    this.playAnalyser = ctx.createAnalyser();
    this.playAnalyser.fftSize = 128;
    this.playAnalyser.smoothingTimeConstant = 0.72;
    this.playGain.connect(this.playAnalyser);
    this.playAnalyser.connect(ctx.destination);

    // Prime hardware audio output immediately while user gesture token is active
    try {
      const prime = ctx.createBuffer(1, 1, ctx.sampleRate);
      const primeSrc = ctx.createBufferSource();
      primeSrc.buffer = prime;
      primeSrc.connect(ctx.destination);
      primeSrc.start(0);
    } catch {
      // ignore
    }
    const resumePromise = ctx.state === "suspended" ? ctx.resume().catch(() => undefined) : Promise.resolve();

    if (!navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError?.(
        "Este navegador não liberou o microfone. Abra http://127.0.0.1:47831 no Chrome, Edge ou Opera.",
        "no_mic"
      );
      this.stop();
      return;
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : "";
      const msg =
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "O navegador bloqueou o microfone. Libere o acesso no cadeado ao lado do endereço."
          : name === "NotFoundError"
            ? "Nenhum microfone detectado no Windows."
            : "Não consegui ligar o microfone para a conversa ao vivo.";
      this.callbacks.onError?.(msg, "mic_error");
      this.stop();
      return;
    }

    await resumePromise;
    if (this.closed || !this.audioCtx) return;
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume().catch(() => undefined);
    }

    // Wire microphone capture into the same native-rate AudioContext
    const micSource = this.audioCtx.createMediaStreamSource(this.mediaStream);
    this.micAnalyser = this.audioCtx.createAnalyser();
    this.micAnalyser.fftSize = 128;
    this.micAnalyser.smoothingTimeConstant = 0.65;
    micSource.connect(this.micAnalyser);

    // Open local WebSocket bridge (never exposes API key to browser)
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams();
    if (options?.model) params.set("model", options.model);
    if (options?.voice) params.set("voice", options.voice);
    const qs = params.toString();
    const wsUrl = `${proto}//${window.location.host}/api/voice/live${qs ? `?${qs}` : ""}`;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    const sendPcmChunk = (buffer: ArrayBuffer): void => {
      if (this.closed || this.muted) return;
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          type: "audio",
          data: arrayBufferToBase64(buffer),
        })
      );
    };

    // Wire AudioWorklet (preferred) or ScriptProcessor fallback
    if (this.audioCtx.audioWorklet) {
      try {
        const blob = new Blob([PCM_CAPTURE_WORKLET_CODE], {
          type: "application/javascript",
        });
        this.workletBlobUrl = URL.createObjectURL(blob);
        await this.audioCtx.audioWorklet.addModule(this.workletBlobUrl);
        if (this.closed || !this.audioCtx) return;

        const worklet = new AudioWorkletNode(this.audioCtx, "jen-pcm16-capture");
        worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
          sendPcmChunk(ev.data);
        };
        const silentGain = this.audioCtx.createGain();
        silentGain.gain.value = 0;
        micSource.connect(worklet);
        worklet.connect(silentGain);
        silentGain.connect(this.audioCtx.destination);
        this.workletNode = worklet;
      } catch {
        this.attachScriptProcessorFallback(micSource, sendPcmChunk);
      }
    } else {
      this.attachScriptProcessorFallback(micSource, sendPcmChunk);
    }

    this.startSpectrumLoop();

    ws.onmessage = (ev) => {
      if (this.closed || typeof ev.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg["type"];
      if (type === "ready") {
        this.setState("listening");
        this.callbacks.onReady?.({
          model: String(msg["model"] ?? "gemini-3.8-live"),
          voice: String(msg["voice"] ?? "Aoede"),
        });
        return;
      }

      if (type === "audio" && typeof msg["data"] === "string") {
        const rate =
          typeof msg["sampleRate"] === "number" ? msg["sampleRate"] : 24000;
        void this.enqueuePcmPlayback(msg["data"], rate);
        return;
      }

      if (type === "interrupted") {
        this.flushPlayback();
        this.setState("listening");
        return;
      }

      if (type === "user_transcript" && typeof msg["text"] === "string") {
        this.callbacks.onUserTranscript?.(msg["text"]);
        return;
      }

      if (type === "jen_transcript" && typeof msg["text"] === "string") {
        this.callbacks.onJenTranscript?.(msg["text"]);
        return;
      }

      if (type === "screen_shield_paused" && typeof msg["reason"] === "string") {
        this.callbacks.onScreenShieldPaused?.(msg["reason"]);
        return;
      }

      if (type === "tool_activity") {
        this.callbacks.onToolActivity?.({
          name: String(msg["name"] ?? ""),
          actionsTaken: Array.isArray(msg["actionsTaken"])
            ? (msg["actionsTaken"] as string[])
            : [],
          delegatedTo: Array.isArray(msg["delegatedTo"])
            ? (msg["delegatedTo"] as string[])
            : [],
        });
        return;
      }

      if (type === "turn_complete") {
        this.leftoverByte = null;
        this.callbacks.onTurnComplete?.({
          userText: String(msg["userText"] ?? ""),
          jenText: String(msg["jenText"] ?? ""),
          actionsTaken: Array.isArray(msg["actionsTaken"])
            ? (msg["actionsTaken"] as string[])
            : [],
          delegatedTo: Array.isArray(msg["delegatedTo"])
            ? (msg["delegatedTo"] as string[])
            : [],
          toolsUsed: Array.isArray(msg["toolsUsed"])
            ? (msg["toolsUsed"] as string[])
            : [],
        });
        return;
      }

      if (type === "error") {
        this.callbacks.onError?.(
          String(msg["message"] ?? "Erro na conexão ao vivo."),
          typeof msg["code"] === "string" ? msg["code"] : undefined
        );
        this.stop();
        return;
      }

      if (type === "go_away") {
        this.callbacks.onGoAway?.(
          typeof msg["timeLeft"] === "string" ? msg["timeLeft"] : undefined
        );
        return;
      }

      if (type === "ended") {
        this.stop();
      }
    };

    ws.onerror = () => {
      if (!this.closed) {
        this.callbacks.onError?.(
          "Falha na conexão WebSocket local da Jen. Verifique se o servidor está ativo.",
          "ws_error"
        );
        this.stop();
      }
    };

    ws.onclose = () => {
      if (!this.closed) {
        this.stop();
      }
    };
  }

  public sendTextTurn(text: string): boolean {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (this.state === "speaking") {
      this.flushPlayback();
      this.setState("listening");
    }
    this.ws.send(JSON.stringify({ type: "text", text: trimmed }));
    return true;
  }

  public sendVideoFrame(base64Jpeg: string, mimeType = "image/jpeg"): boolean {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(
      JSON.stringify({
        type: "video_frame",
        mimeType,
        data: base64Jpeg,
      })
    );
    return true;
  }

  public flushPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
    this.leftoverByte = null;
  }

  public stop(): void {
    if (this.closed) return;
    this.closed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.flushPlayback();

    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: "stop" }));
        }
        this.ws.close(1000, "user_stop");
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.fallbackScriptNode) {
      try {
        this.fallbackScriptNode.disconnect();
      } catch {
        // ignore
      }
      this.fallbackScriptNode = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
      this.micAnalyser = null;
      this.playAnalyser = null;
      this.playGain = null;
    }

    this.callbacks.audioLevelsRef.current = Array(48).fill(0);
    this.setState("ended");
    this.callbacks.onClose?.();
  }

  private setState(next: LiveClientState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private attachScriptProcessorFallback(
    micSource: MediaStreamAudioSourceNode,
    onPcmChunk: (buf: ArrayBuffer) => void
  ): void {
    if (!this.audioCtx) return;
    const processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    const ratio = this.audioCtx.sampleRate / 16000;
    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      const outLen = Math.max(1, Math.floor(input.length / ratio));
      const out = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const srcIdx = Math.min(input.length - 1, Math.floor(i * ratio));
        const s = Math.max(-1, Math.min(1, input[srcIdx] ?? 0));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      onPcmChunk(out.buffer);
    };
    const silentGain = this.audioCtx.createGain();
    silentGain.gain.value = 0;
    micSource.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(this.audioCtx.destination);
    this.fallbackScriptNode = processor;
  }

  private async enqueuePcmPlayback(base64Pcm: string, sampleRate: number): Promise<void> {
    if (!this.audioCtx || !this.playGain || this.closed) return;
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume().catch(() => undefined);
      if (this.closed || !this.audioCtx || !this.playGain) return;
    }

    const incoming = base64ToBytes(base64Pcm);
    if (incoming.length === 0) return;

    let bytes: Uint8Array;
    if (this.leftoverByte !== null) {
      bytes = new Uint8Array(incoming.length + 1);
      bytes[0] = this.leftoverByte;
      bytes.set(incoming, 1);
      this.leftoverByte = null;
    } else {
      bytes = incoming;
    }

    if (bytes.length % 2 === 1) {
      this.leftoverByte = bytes[bytes.length - 1] ?? null;
      bytes = bytes.subarray(0, bytes.length - 1);
    }

    const sampleCount = Math.floor(bytes.length / 2);
    if (sampleCount === 0) return;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuffer = this.audioCtx.createBuffer(1, sampleCount, sampleRate);
    audioBuffer.copyToChannel(float32, 0);

    const source = this.audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playGain);

    const now = this.audioCtx.currentTime;
    const startAt =
      this.nextPlayTime > now + 0.005 ? this.nextPlayTime : now + 0.02;
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    this.setState("speaking");

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.closed && this.state === "speaking") {
        this.setState("listening");
      }
    };

    source.start(startAt);
  }

  private startSpectrumLoop(): void {
    const micBins = new Uint8Array(this.micAnalyser?.frequencyBinCount ?? 64);
    const playBins = new Uint8Array(this.playAnalyser?.frequencyBinCount ?? 64);

    const tick = () => {
      if (this.closed) return;
      const usePlay = this.activeSources.size > 0;
      const activeAnalyser = usePlay ? this.playAnalyser : this.micAnalyser;
      const targetBins = usePlay ? playBins : micBins;

      if (activeAnalyser) {
        activeAnalyser.getByteFrequencyData(targetBins);
        const bands: number[] = [];
        for (let i = 0; i < 48; i++) {
          const raw = targetBins[i % targetBins.length] ?? 0;
          bands.push(raw / 255);
        }
        this.callbacks.audioLevelsRef.current = bands;
      }

      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }
}
