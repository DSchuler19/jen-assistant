import {
  ArrowLeft,
  ArrowUpRight,
  Mic,
  Paperclip,
  ScrollText,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jenApi } from "./api";
import {
  ArtificerBottomDock,
  SystemStatusFooter,
  ViewportCornerFrame,
} from "./components/ArtificerOrnament";
import { AgentsTeamView } from "./components/AgentsTeamView";
import { JarvisLeftWing, JarvisRightWing } from "./components/JarvisWings";
import { JenRadialCore } from "./components/JenRadialCore";
import { PrivacyBrainView } from "./components/PrivacyBrainView";
import {
  ProjectionStage,
  type ProjectionKind,
} from "./components/ProjectionStage";
import { ProjectsDrawersView } from "./components/ProjectsDrawersView";
import { RichText } from "./components/RichText";
import type {
  AuditEntry,
  BrainStatusData,
  ChatMessage,
  Compartment,
  ContentAngle,
  CoreVisualState,
  DeliveryStageItem,
  DrawerFilter,
  ExecutiveReportData,
  JenActivityEvent,
  LocalFileReadData,
  SpecialistAgentData,
  StatusOverview,
  TeamJobSnapshotData,
  VaultItem,
  VoiceCatalogData,
} from "./types";
import { playHudTone } from "./utils/hudSound";
import {
  COMPARTMENT_META,
  formatTimer,
  stripEmojis,
} from "./utils/humanize";
import { JenLiveVoiceClient } from "./utils/liveVoiceClient";
import { ActionApprovalCard } from "./components/ActionApprovalCard";
import { resolveVisualRoute, type ModeId } from "./utils/visualRouting";

const DEFAULT_VOICE_CATALOG: VoiceCatalogData = {
  voices: [
    { id: "Aoede", label: "Aoede (Natural, fluida e calorosa — Recomendada)", style: "warm" },
    { id: "Despina", label: "Despina (Suave, realista e serena)", style: "smooth" },
    { id: "Kore", label: "Kore (Firme, executiva e clara)", style: "firm" },
    { id: "Leda", label: "Leda (Jovem, leve e expressiva)", style: "youthful" },
    { id: "Zephyr", label: "Zephyr (Brilhante e enérgica)", style: "bright" },
    { id: "Autonoe", label: "Autonoe (Voz clara de alta presença)", style: "bright" },
    { id: "Puck", label: "Puck (Masculina descontraída e ágil)", style: "upbeat" },
    { id: "Fenrir", label: "Fenrir (Masculina grave e imponente)", style: "excitable" },
  ],
  ttsModels: [
    { id: "gemini-3.8-flash-tts", label: "Gemini 3.8 Flash TTS (Máximo realismo — Recomendado)" },
    { id: "gemini-3.8-flash-lite-tts", label: "Gemini 3.8 Flash-Lite TTS (Ultra-rápido)" },
    { id: "gemini-2.5-flash-preview-tts", label: "Gemini 2.5 Flash TTS (Fallback estável)" },
    { id: "edge-tts", label: "Microsoft Edge Neural TTS (Backup clássico)" },
  ],
  liveModels: [
    { id: "gemini-3.8-live", label: "Gemini 3.8 Live (Full-Duplex realista — Recomendado)" },
    { id: "gemini-4-live", label: "Gemini 4 Live (Geração 4 — Áudio nativo contínuo)" },
    { id: "gemini-3.1-flash-live-preview", label: "Gemini 3.1 Flash Live (Baixa latência)" },
    { id: "gemini-2.5-flash-native-audio-latest", label: "Gemini 2.5 Native Audio (Fallback clássico)" },
  ],
};

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "audio/webm";
}

function inferCompartmentFromText(
  text: string,
  actionsTaken?: string[]
): Compartment | undefined {
  const combined = `${text} ${(actionsTaken ?? []).join(" ")}`.toLowerCase();
  if (combined.includes("veterin")) return "veterinaria";
  if (combined.includes("presen") || combined.includes("pauta")) {
    return "presenca_digital";
  }
  if (combined.includes("design") || combined.includes("pasta")) return "design";
  if (combined.includes("secret")) return "secretaria";
  return undefined;
}

function buildDeliveryTitle(
  reply: string,
  actionsTaken?: string[],
  fallback = "Projeção da J.E.N."
): string {
  if (actionsTaken && actionsTaken.length > 0 && actionsTaken[0].length <= 68) {
    return stripEmojis(actionsTaken[0]);
  }
  const firstLine = stripEmojis(reply)
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim())
    .find(Boolean);
  if (!firstLine) return fallback;
  if (firstLine.length <= 64) return firstLine;
  const slice = firstLine.slice(0, 64);
  const space = slice.lastIndexOf(" ");
  return `${(space > 32 ? slice.slice(0, space) : slice).trim()}...`;
}

function vaultItemToDelivery(item: VaultItem): DeliveryStageItem {
  return {
    id: `vault-${item.id}`,
    title: stripEmojis(item.title),
    body: item.content || item.title,
    sourceLabel: COMPARTMENT_META[item.compartment].label,
    compartment: item.compartment,
    vaultItemId: item.id,
    vaultItemStatus: item.status,
    timestamp: item.updatedAt,
  };
}

function parseContentAnglesFromText(text: string): ContentAngle[] | null {
  const clean = text
    .replace(/\[reels_curto\]/gi, "Reels Curto")
    .replace(/\[carrossel_educativo\]/gi, "Carrossel Educativo")
    .replace(/\[bastidor_rapido\]/gi, "Bastidor Rápido");

  const specs: Array<{ format: ContentAngle["format"]; regex: RegExp }> = [
    { format: "reels_curto", regex: /(?:\d+\.\s*)?Reels Curto/i },
    { format: "carrossel_educativo", regex: /(?:\d+\.\s*)?Carrossel Educativo/i },
    { format: "bastidor_rapido", regex: /(?:\d+\.\s*)?Bastidor Rápido/i },
  ];

  const indices = specs
    .map((s) => {
      const m = clean.match(s.regex);
      return m && m.index !== undefined
        ? { format: s.format, start: m.index, len: m[0].length }
        : null;
    })
    .filter(
      (x): x is { format: ContentAngle["format"]; start: number; len: number } =>
        x !== null
    )
    .sort((a, b) => a.start - b.start);

  if (indices.length < 2) return null;

  const parsed: ContentAngle[] = [];
  for (let i = 0; i < indices.length; i++) {
    const cur = indices[i];
    const nextStart = indices[i + 1]?.start ?? clean.length;
    const chunk = clean.slice(cur.start + cur.len, nextStart).trim();
    const lines = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    let hook = "";
    let cta = "";
    const outline: string[] = [];
    for (const line of lines) {
      if (/^Gancho:/i.test(line)) {
        hook = line.replace(/^Gancho:\s*/i, "").trim();
      } else if (/^(?:Chamada final|CTA):/i.test(line)) {
        cta = line.replace(/^(?:Chamada final|CTA):\s*/i, "").trim();
      } else if (/^Roteiro:?$/i.test(line)) {
        continue;
      } else {
        outline.push(line.replace(/^(?:•|-|\*)\s*/, "").trim());
      }
    }
    parsed.push({
      format: cur.format,
      hook: hook || outline[0] || "Direção pronta para gravar",
      outline:
        outline.length > 0
          ? outline
          : ["Desenvolver ponto principal com clareza."],
      cta: cta || "Convite direto para interação.",
    });
  }
  return parsed;
}

export function App() {
  const [mode, setMode] = useState<ModeId>("presence");
  const [projectionKind, setProjectionKind] = useState<ProjectionKind>("none");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const commandInputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState<StatusOverview | null>(null);
  const [executive, setExecutive] = useState<ExecutiveReportData | null>(null);
  const [allItems, setAllItems] = useState<VaultItem[]>([]);
  const [selectedDrawer, setSelectedDrawer] = useState<DrawerFilter>("all");
  const [drawerItems, setDrawerItems] = useState<VaultItem[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState("");
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [specialists, setSpecialists] = useState<SpecialistAgentData[]>([]);
  const [teamJobs, setTeamJobs] = useState<TeamJobSnapshotData[]>([]);

  const [commandInput, setCommandInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [memoryLog, setMemoryLog] = useState<ChatMessage[]>([]);
  const [spokenLine, setSpokenLine] = useState<string>(
    "Núcleo pronto. Aperte Pause/Break em qualquer tela ou clique no reator para falar comigo."
  );

  const [activeDelivery, setActiveDelivery] = useState<DeliveryStageItem | null>(
    null
  );
  const [recentDeliveries, setRecentDeliveries] = useState<DeliveryStageItem[]>(
    []
  );
  const [projectedAngles, setProjectedAngles] = useState<ContentAngle[]>([]);
  const projectedAnglesCountRef = useRef(0);
  projectedAnglesCountRef.current = projectedAngles.length;
  const [projectedTopic, setProjectedTopic] = useState("");
  const [projectedDoc, setProjectedDoc] = useState<LocalFileReadData | null>(
    null
  );

  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [hudSoundEnabled] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [livePreferred, setLivePreferred] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("jen_live_voice_mode") !== "local";
    } catch {
      return true;
    }
  });
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveConnecting, setLiveConnecting] = useState(false);

  const [brainStatus, setBrainStatus] = useState<BrainStatusData | null>(null);
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [geminiModelSelect, setGeminiModelSelect] = useState("gemini-4-helium");
  const [geminiTtsModelSelect, setGeminiTtsModelSelect] = useState("gemini-3.8-flash-tts");
  const [geminiLiveModelSelect, setGeminiLiveModelSelect] = useState("gemini-3.8-live");
  const [geminiVoiceSelect, setGeminiVoiceSelect] = useState("Aoede");
  const [voiceCatalog, setVoiceCatalog] = useState<VoiceCatalogData>(DEFAULT_VOICE_CATALOG);
  const [availableModels, setAvailableModels] = useState<
    Array<{ id: string; label: string }>
  >([
    { id: "gemini-4-helium", label: "Gemini 4 Helium (Recomendado)" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Rápido)" },
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (Estável)" },
  ]);

  const [sparkTopic, setSparkTopic] = useState("");
  const [protectInput, setProtectInput] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const [activeSprintId, setActiveSprintId] = useState<string | null>(null);
  const [activeSprintTitle, setActiveSprintTitle] = useState<string>("");
  const [activeSprintMinutes, setActiveSprintMinutes] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioCtxRef = useRef<AudioContext | null>(null);
  const ttsRafRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const cancelRecRef = useRef<boolean>(false);
  const audioLevelsRef = useRef<number[]>(Array(48).fill(0));
  const liveClientRef = useRef<JenLiveVoiceClient | null>(null);
  const voiceConfigInitRef = useRef<boolean>(false);
  const voiceMicActionRef = useRef<() => Promise<void>>(async () => undefined);
  const lastHotkeyTriggerRef = useRef<number>(0);
  const drawerSeqRef = useRef<number>(0);
  const stageInitializedRef = useRef<boolean>(false);
  const refreshCoreRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshDrawerRef = useRef<() => Promise<void>>(async () => undefined);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const promoteDelivery = useCallback(
    (item: DeliveryStageItem, openNow = true) => {
      setActiveDelivery(item);
      setRecentDeliveries((prev) =>
        [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 6)
      );
      if (openNow) {
        setMode("presence");
        setProjectionKind("delivery");
      }
    },
    []
  );

  // Visual projection & navigation: stay on Core during normal chat;
  // only switch tabs when explicitly requested or when a concrete tool ran.
  const routeVisualProjection = useCallback(
    (
      userText: string,
      replyText: string,
      delegatedTo: string[],
      actionsTaken: string[],
      toolsUsed: string[] = []
    ) => {
      const parsedAngles = parseContentAnglesFromText(replyText);
      const hasParsedContentAngles = Boolean(
        parsedAngles && parsedAngles.length >= 2
      );
      const decision = resolveVisualRoute({
        userText,
        replyText,
        delegatedTo,
        actionsTaken,
        toolsUsed,
        hasParsedContentAngles,
        hasExistingProjectedAngles: projectedAnglesCountRef.current > 0,
      });

      if (!decision) return;

      if (decision.selectedDrawer) {
        setSelectedDrawer(decision.selectedDrawer);
      }
      if (decision.useParsedContentAngles && parsedAngles) {
        setProjectedAngles(parsedAngles);
        setProjectedTopic(buildDeliveryTitle(replyText, actionsTaken, userText));
      }
      setMode(decision.mode);
      setProjectionKind(decision.projectionKind);
    },
    []
  );

  const refreshDrawerItems = useCallback(async () => {
    const seq = ++drawerSeqRef.current;
    setDrawerLoading(true);
    try {
      const res = await jenApi.getItems(selectedDrawer, drawerSearch);
      if (seq !== drawerSeqRef.current) return;
      setDrawerItems(res.data ?? []);
    } catch {
      if (seq === drawerSeqRef.current) {
        setDrawerItems([]);
      }
    } finally {
      if (seq === drawerSeqRef.current) {
        setDrawerLoading(false);
      }
    }
  }, [selectedDrawer, drawerSearch]);

  const refreshCore = useCallback(async () => {
    try {
      const [statusData, execRes, allRes, auditData, bStatus, mRes, vCat, specRes, jobsRes] =
        await Promise.all([
          jenApi.getStatus(),
          jenApi.getExecutive(),
          jenApi.getItems("all"),
          jenApi.getAudit(),
          jenApi.getBrainStatus().catch(() => null),
          jenApi.getBrainModels().catch(() => null),
          jenApi.getVoiceCatalog().catch(() => null),
          jenApi.getSpecialists().catch(() => null),
          jenApi.getTeamJobs().catch(() => null),
        ]);

      setStatus(statusData);
      setExecutive(execRes.data ?? null);
      const fetchedAll = allRes.data ?? [];
      setAllItems(fetchedAll);
      setAudit(auditData);
      if (specRes?.data) {
        setSpecialists(specRes.data);
      }
      if (jobsRes?.data) {
        setTeamJobs(jobsRes.data);
      }
      if (mRes?.data && mRes.data.length > 0) {
        setAvailableModels(mRes.data);
      }
      if (vCat?.data) {
        setVoiceCatalog(vCat.data);
      }
      if (bStatus?.data) {
        setBrainStatus(bStatus.data);
        if (!voiceConfigInitRef.current) {
          voiceConfigInitRef.current = true;
          setGeminiModelSelect(bStatus.data.geminiModel);
          if (bStatus.data.geminiTtsModel) {
            setGeminiTtsModelSelect(bStatus.data.geminiTtsModel);
          }
          if (bStatus.data.geminiLiveModel) {
            setGeminiLiveModelSelect(bStatus.data.geminiLiveModel);
          }
          if (bStatus.data.geminiVoiceName) {
            setGeminiVoiceSelect(bStatus.data.geminiVoiceName);
          }
        }
      }

      const remoteSprint = execRes.data?.activeSprint ?? null;
      if (remoteSprint && remoteSprint.status === "active") {
        const startedMs = Date.parse(remoteSprint.startedAt);
        const totalSecs = remoteSprint.minutesPlanned * 60;
        const elapsed = Number.isNaN(startedMs)
          ? 0
          : Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
        setActiveSprintId(remoteSprint.id);
        setActiveSprintTitle(remoteSprint.missionTitle);
        setActiveSprintMinutes(remoteSprint.minutesPlanned);
        setSecondsLeft(Math.max(0, totalSecs - elapsed));
      } else {
        setActiveSprintId(null);
      }

      setActiveDelivery((prev) => {
        if (!prev?.vaultItemId) return prev;
        const updated = fetchedAll.find((i) => i.id === prev.vaultItemId);
        if (!updated) return prev;
        return {
          ...prev,
          title: stripEmojis(updated.title),
          body: updated.content || updated.title,
          vaultItemStatus: updated.status,
        };
      });

      if (!stageInitializedRef.current && fetchedAll.length > 0) {
        const richItems = fetchedAll
          .filter((i) => i.status !== "archived")
          .slice(0, 5)
          .map(vaultItemToDelivery);
        if (richItems.length > 0) {
          stageInitializedRef.current = true;
          setRecentDeliveries((prev) => (prev.length > 0 ? prev : richItems));
          setActiveDelivery((prev) => prev ?? richItems[0]);
          const firstDraft = fetchedAll.find((i) => i.kind === "content_draft");
          if (firstDraft) {
            const angles = parseContentAnglesFromText(firstDraft.content);
            if (angles) {
              setProjectedAngles(angles);
              setProjectedTopic(stripEmojis(firstDraft.title));
            }
          }
        }
      }
    } catch {
      // Keep UI responsive
    }
  }, []);

  refreshCoreRef.current = refreshCore;
  refreshDrawerRef.current = refreshDrawerItems;

  const refreshEverything = useCallback(async () => {
    await Promise.all([refreshCoreRef.current(), refreshDrawerRef.current()]);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const hist = await jenApi.getChatHistory(60);
        if (hist.ok && hist.data && hist.data.length > 0) {
          setMemoryLog(hist.data);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  useEffect(() => {
    const delay = drawerSearch ? 180 : 0;
    const t = window.setTimeout(() => {
      void refreshDrawerItems();
    }, delay);
    return () => window.clearTimeout(t);
  }, [refreshDrawerItems, drawerSearch]);

  // Single stable SSE connection
  useEffect(() => {
    void refreshCoreRef.current();
    const ev = new EventSource("/api/events");

    const onState = () => {
      void refreshCoreRef.current();
      void refreshDrawerRef.current();
    };

    const onActivity = (raw: MessageEvent) => {
      try {
        const evt = JSON.parse(raw.data) as JenActivityEvent;
        setSpokenLine(stripEmojis(evt.message));
      } catch {
        // ignore
      }
    };

    const onVoiceTrigger = () => {
      const now = Date.now();
      if (now - lastHotkeyTriggerRef.current < 450) return;
      lastHotkeyTriggerRef.current = now;
      void voiceMicActionRef.current();
    };

    const onTeamJob = (raw: MessageEvent) => {
      try {
        const job = JSON.parse(raw.data) as TeamJobSnapshotData;
        setTeamJobs((prev) => {
          const exists = prev.some((j) => j.id === job.id);
          const next = exists
            ? prev.map((j) => (j.id === job.id ? job : j))
            : [job, ...prev];
          return next.slice(0, 12);
        });
      } catch {
        // ignore
      }
    };

    ev.addEventListener("state", onState);
    ev.addEventListener("activity", onActivity);
    ev.addEventListener("voice_trigger", onVoiceTrigger);
    ev.addEventListener("team_job", onTeamJob);

    const poll = window.setInterval(() => {
      void refreshCoreRef.current();
    }, 20000);

    return () => {
      ev.removeEventListener("state", onState);
      ev.removeEventListener("activity", onActivity);
      ev.removeEventListener("voice_trigger", onVoiceTrigger);
      ev.removeEventListener("team_job", onTeamJob);
      ev.close();
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (!listening && !liveConnected) {
      setRecSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [listening, liveConnected]);

  useEffect(() => {
    if (!activeSprintId || secondsLeft <= 0) return;
    const t = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [activeSprintId, secondsLeft]);

  const cleanupTtsVisualizer = useCallback(() => {
    if (ttsRafRef.current !== null) {
      window.cancelAnimationFrame(ttsRafRef.current);
      ttsRafRef.current = null;
    }
    if (ttsAudioCtxRef.current) {
      void ttsAudioCtxRef.current.close().catch(() => undefined);
      ttsAudioCtxRef.current = null;
    }
    audioLevelsRef.current = Array(48).fill(0);
  }, []);

  const playJenVoice = useCallback(
    async (
      text: string,
      force = false,
      overrides?: { voiceName?: string; ttsModel?: string }
    ) => {
      if (!force && !voiceReplyEnabled) return;
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      cleanupTtsVisualizer();

      try {
        setSpeaking(true);
        const blob = await jenApi.speakText(
          stripEmojis(text),
          undefined,
          overrides
        );
        if (!blob) {
          setSpeaking(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = 1.0;
        audio.muted = false;
        audioPlayerRef.current = audio;

        try {
          const ctx = new window.AudioContext();
          if (ctx.state === "suspended") {
            await ctx.resume().catch(() => undefined);
          }
          if (ctx.state === "running") {
            ttsAudioCtxRef.current = ctx;
            const src = ctx.createMediaElementSource(audio);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.72;
            src.connect(analyser);
            analyser.connect(ctx.destination);

            const bins = new Uint8Array(analyser.frequencyBinCount);
            const tick = () => {
              analyser.getByteFrequencyData(bins);
              const next: number[] = [];
              for (let i = 0; i < 48; i++) {
                const raw = bins[i % bins.length] ?? 0;
                next.push(raw / 255);
              }
              audioLevelsRef.current = next;
              ttsRafRef.current = window.requestAnimationFrame(tick);
            };
            ttsRafRef.current = window.requestAnimationFrame(tick);
          } else {
            void ctx.close().catch(() => undefined);
          }
        } catch {
          // fallback: let <audio> play directly to speakers
        }

        audio.onended = () => {
          URL.revokeObjectURL(url);
          cleanupTtsVisualizer();
          setSpeaking(false);
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          cleanupTtsVisualizer();
          setSpeaking(false);
        };
        await audio.play();
      } catch {
        cleanupTtsVisualizer();
        setSpeaking(false);
      }
    },
    [voiceReplyEnabled, cleanupTtsVisualizer]
  );

  const handleFileUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file || chatBusy) return;

    setChatBusy(true);
    playHudTone("confirm", hudSoundEnabled);
    setSpokenLine(`Analisando "${file.name}" localmente...`);

    try {
      const res = await jenApi.readLocalFile(file);
      const doc = res.data;
      if (doc) {
        setProjectedDoc(doc);
        setMode("presence");
        setProjectionKind("document");
        const bullets = doc.highlights
          .slice(0, 6)
          .map((h) => `• ${h}`)
          .join("\n");
        promoteDelivery(
          {
            id: doc.savedItemId
              ? `vault-${doc.savedItemId}`
              : `file-${Date.now()}`,
            title: `Leitura: ${doc.fileName}`,
            body: bullets || doc.preview || "Documento lido localmente.",
            sourceLabel: "Leitura local",
            compartment: doc.savedCompartment,
            vaultItemId: doc.savedItemId ?? undefined,
            vaultItemStatus: "inbox",
            timestamp: new Date().toISOString(),
          },
          false
        );
        setMemoryLog((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, sender: "user", text: `Arquivo local: ${doc.fileName}` },
          {
            id: `j-${Date.now() + 1}`,
            sender: "jen",
            text: `Li "${doc.fileName}" (${doc.pageCount} página(s)) e projetei os pontos principais.`,
          },
        ]);
        setSpokenLine(`Projetei "${doc.fileName}" na sua tela.`);
        playHudTone(
          doc.savedCompartment === "veterinaria" ? "offline" : "done",
          hudSoundEnabled
        );
        if (doc.savedCompartment !== "veterinaria") {
          if (liveConnected && liveClientRef.current?.isActive) {
            const topHighlights = doc.highlights.slice(0, 4).join(" | ");
            liveClientRef.current.sendTextTurn(
              `Acabei de enviar o arquivo local "${doc.fileName}" (${doc.pageCount} página(s)). Pontos principais: ${topHighlights || doc.preview.slice(0, 320)}`
            );
          } else {
            void playJenVoice(
              `Li ${doc.fileName} localmente e já projetei os pontos principais.`
            );
          }
        }
        await refreshEverything();
      }
    } catch (err: unknown) {
      playHudTone("error", hudSoundEnabled);
      const msg =
        err instanceof Error ? err.message : "Não consegui ler este arquivo.";
      setSpokenLine(msg);
      showToast(msg);
    } finally {
      setChatBusy(false);
    }
  };

  const sendCommandToJen = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || chatBusy) return;

    // Entrada simultânea Voz + Texto: envia direto para a sessão Gemini Live ativa sem cortar o microfone
    if ((liveConnected || liveConnecting) && liveClientRef.current?.isActive) {
      const sentLive = liveClientRef.current.sendTextTurn(trimmed);
      if (sentLive) {
        setCommandInput("");
        playHudTone("confirm", hudSoundEnabled);
        setSpokenLine(
          trimmed.length > 105
            ? `Você (texto): ${trimmed.slice(0, 102)}...`
            : `Você (texto): ${trimmed}`
        );
        window.setTimeout(() => commandInputRef.current?.focus(), 10);
        return;
      }
    }

    setCommandInput("");
    setChatBusy(true);
    playHudTone("confirm", hudSoundEnabled);
    setSpokenLine(`Processando: "${trimmed}"...`);

    setMemoryLog((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "user", text: trimmed },
    ]);

    try {
      const res = await jenApi.chat(trimmed);
      if (res.ok && res.data) {
        const replyText = stripEmojis(res.data.reply);
        const leadLine = replyText.split("\n")[0] || replyText;
        setSpokenLine(
          leadLine.length > 125 ? `${leadLine.slice(0, 123)}...` : leadLine
        );
        playHudTone(
          res.data.usedLocalLlm ? "offline" : "done",
          hudSoundEnabled
        );

        const msgId = `j-${Date.now()}`;
        setMemoryLog((prev) => [
          ...prev,
          {
            id: msgId,
            sender: "jen",
            text: replyText,
            delegatedTo: res.data!.delegatedTo,
            actionsTaken: res.data!.actionsTaken,
          },
        ]);

        promoteDelivery(
          {
            id: `chat-${msgId}`,
            title: buildDeliveryTitle(replyText, res.data.actionsTaken),
            body: replyText,
            sourceLabel: res.data.delegatedTo[0] ?? "J.E.N.",
            compartment: inferCompartmentFromText(
              `${trimmed} ${replyText}`,
              res.data.actionsTaken
            ),
            timestamp: new Date().toISOString(),
            actionsTaken: res.data.actionsTaken,
          },
          false
        );

        routeVisualProjection(
          trimmed,
          replyText,
          res.data.delegatedTo,
          res.data.actionsTaken,
          res.data.toolsUsed ?? []
        );

        void playJenVoice(replyText);
      }
      await refreshEverything();
    } catch {
      playHudTone("error", hudSoundEnabled);
      setSpokenLine("Sem conexão com o núcleo local agora.");
    } finally {
      setChatBusy(false);
    }
  };

  const cleanupRecorderResources = useCallback(() => {
    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micAudioCtxRef.current) {
      void micAudioCtxRef.current.close().catch(() => undefined);
      micAudioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    audioLevelsRef.current = Array(48).fill(0);
    setListening(false);
  }, []);

  useEffect(() => {
    return () => {
      if (liveClientRef.current) {
        liveClientRef.current.stop();
        liveClientRef.current = null;
      }
      cleanupRecorderResources();
      cleanupTtsVisualizer();
    };
  }, [cleanupRecorderResources, cleanupTtsVisualizer]);

  const stopLiveSession = useCallback((silent = false) => {
    if (liveClientRef.current) {
      liveClientRef.current.stop();
      liveClientRef.current = null;
    }
    setLiveConnecting(false);
    setLiveConnected(false);
    setListening(false);
    setSpeaking(false);
    if (!silent) {
      setSpokenLine("Sessão ao vivo encerrada. Pronta para ouvir de novo.");
    }
  }, []);

  const startLiveSession = useCallback(async () => {
    if (liveClientRef.current?.isActive) return;
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
      cleanupTtsVisualizer();
      setSpeaking(false);
    }

    setVoiceError(null);
    setLiveConnecting(true);
    setSpokenLine("Conectando ao Gemini Live Full-Duplex...");

    const client = new JenLiveVoiceClient({
      audioLevelsRef,
      onReady: ({ model, voice }) => {
        setLiveConnecting(false);
        setLiveConnected(true);
        setListening(true);
        setCommandOpen(true);
        playHudTone("listen", hudSoundEnabled);
        setSpokenLine(
          `Ao vivo (${model} · ${voice}). Fale e digite comandos ou links ao mesmo tempo.`
        );
      },
      onStateChange: (nextState) => {
        if (nextState === "speaking") {
          setSpeaking(true);
          setListening(true);
        } else if (nextState === "listening") {
          setSpeaking(false);
          setListening(true);
        } else if (nextState === "ended") {
          setLiveConnecting(false);
          setLiveConnected(false);
          setListening(false);
          setSpeaking(false);
        }
      },
      onUserTranscript: (text) => {
        const clean = stripEmojis(text);
        if (clean) {
          setSpokenLine(
            clean.length > 115 ? `Você: ...${clean.slice(-112)}` : `Você: ${clean}`
          );
        }
      },
      onJenTranscript: (text) => {
        const clean = stripEmojis(text);
        if (clean) {
          setSpokenLine(clean.length > 125 ? `${clean.slice(-122)}` : clean);
        }
      },
      onToolActivity: ({ actionsTaken }) => {
        if (actionsTaken.length > 0) {
          showToast(actionsTaken[0] ?? "Ação executada ao vivo.");
        }
        void refreshEverything();
      },
      onTurnComplete: ({ userText, jenText, actionsTaken, delegatedTo, toolsUsed }) => {
        const cleanUser = stripEmojis(userText);
        const cleanJen = stripEmojis(jenText);
        const msgId = `j-live-${Date.now()}`;
        const hasToolRun = toolsUsed.length > 0 || actionsTaken.length > 0;

        if (cleanUser || cleanJen) {
          setMemoryLog((prev) => [
            ...prev,
            ...(cleanUser
              ? [{ id: `u-live-${Date.now()}`, sender: "user" as const, text: cleanUser }]
              : []),
            ...(cleanJen
              ? [
                  {
                    id: msgId,
                    sender: "jen" as const,
                    text: cleanJen,
                    delegatedTo,
                    actionsTaken,
                  },
                ]
              : []),
          ]);
        }

        if (hasToolRun || cleanJen.length > 110) {
          const deliveryBody = cleanJen || actionsTaken.join("\n");
          if (deliveryBody) {
            promoteDelivery(
              {
                id: `chat-${msgId}`,
                title: buildDeliveryTitle(deliveryBody, actionsTaken),
                body: deliveryBody,
                sourceLabel: delegatedTo[0] ?? "Gemini Live",
                compartment: inferCompartmentFromText(
                  `${cleanUser} ${deliveryBody}`,
                  actionsTaken
                ),
                timestamp: new Date().toISOString(),
                actionsTaken,
              },
              false
            );
          }
        }
        if (cleanUser || cleanJen || toolsUsed.length > 0) {
          routeVisualProjection(
            cleanUser,
            cleanJen,
            delegatedTo,
            actionsTaken,
            toolsUsed
          );
        }
        void refreshEverything();
      },
      onGoAway: () => {
        setSpokenLine("Renovando sessão de voz ao vivo automaticamente...");
        window.setTimeout(() => {
          if (liveClientRef.current === client) {
            client.stop();
            liveClientRef.current = null;
            void startLiveSession();
          }
        }, 350);
      },
      onScreenShieldPaused: (reason) => {
        showToast(`Escudo de Privacidade: ${reason}`);
      },
      onError: (message) => {
        playHudTone("error", hudSoundEnabled);
        setVoiceError(message);
        setSpokenLine(message);
      },
      onClose: () => {
        liveClientRef.current = null;
        setLiveConnecting(false);
        setLiveConnected(false);
        setListening(false);
        setSpeaking(false);
      },
    });

    liveClientRef.current = client;
    await client.start();
  }, [
    cleanupTtsVisualizer,
    hudSoundEnabled,
    promoteDelivery,
    refreshEverything,
    routeVisualProjection,
    showToast,
  ]);

  const stopVoiceRecording = useCallback(
    (cancel = false) => {
      cancelRecRef.current = cancel;
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        rec.stop();
      } else {
        cleanupRecorderResources();
      }
    },
    [cleanupRecorderResources]
  );

  const handleVoiceMic = useCallback(async () => {
    setVoiceError(null);

    if (liveConnected || liveConnecting) {
      playHudTone("confirm", hudSoundEnabled);
      stopLiveSession();
      return;
    }

    if (listening) {
      playHudTone("confirm", hudSoundEnabled);
      stopVoiceRecording(false);
      return;
    }

    if (transcribing || chatBusy) return;

    const isAirGap = status?.settings.airGapMode ?? false;
    if (!isAirGap && brainStatus?.hasGeminiKey && livePreferred) {
      await startLiveSession();
      return;
    }

    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError(
        "Este navegador não liberou o microfone. Abra http://127.0.0.1:47831 no Chrome, Edge ou Opera."
      );
      return;
    }

    try {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
        cleanupTtsVisualizer();
        setSpeaking(false);
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const ctx = new window.AudioContext();
      micAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        analyser.getByteFrequencyData(freqData);
        const waveBands: number[] = [];
        for (let i = 0; i < 48; i++) {
          const raw = freqData[i % freqData.length] ?? 0;
          waveBands.push(raw / 255);
        }
        audioLevelsRef.current = waveBands;
        micRafRef.current = window.requestAnimationFrame(updateMeter);
      };
      micRafRef.current = window.requestAnimationFrame(updateMeter);

      const mimeType = pickSupportedAudioMime();
      const recorder = new MediaRecorder(stream, { mimeType });
      recChunksRef.current = [];
      cancelRecRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelRecRef.current;
        const chunks = recChunksRef.current.slice();
        recChunksRef.current = [];
        cleanupRecorderResources();

        if (wasCancelled || chunks.length === 0) {
          setSpokenLine("Captura cancelada. Pronta para ouvir de novo.");
          return;
        }

        const blob = new Blob(chunks, { type: mimeType });
        void (async () => {
          setTranscribing(true);
          setChatBusy(true);
          setSpokenLine("Decodificando sua fala localmente...");
          try {
            const res = await jenApi.sendVoiceAudio(blob, true);
            const data = res.data;
            if (!data || !data.transcript) {
              playHudTone("error", hudSoundEnabled);
              setVoiceError(
                "Não detectei fala clara nesse áudio. Tente falar mais perto do microfone."
              );
              setSpokenLine("Não detectei fala clara. Pronta para tentar de novo.");
              return;
            }
            const msgId = `j-${Date.now() + 1}`;
            if (data.chat) {
              const replyText = stripEmojis(data.chat.reply);
              const lead = replyText.split("\n")[0] || replyText;
              setSpokenLine(
                lead.length > 125 ? `${lead.slice(0, 123)}...` : lead
              );
              playHudTone(
                data.chat.usedLocalLlm ? "offline" : "done",
                hudSoundEnabled
              );

              promoteDelivery(
                {
                  id: `chat-${msgId}`,
                  title: buildDeliveryTitle(
                    replyText,
                    data.chat.actionsTaken
                  ),
                  body: replyText,
                  sourceLabel: data.chat.delegatedTo[0] ?? "J.E.N.",
                  compartment: inferCompartmentFromText(
                    `${data.transcript} ${replyText}`,
                    data.chat.actionsTaken
                  ),
                  timestamp: new Date().toISOString(),
                  actionsTaken: data.chat.actionsTaken,
                },
                false
              );

              routeVisualProjection(
                data.transcript,
                replyText,
                data.chat.delegatedTo,
                data.chat.actionsTaken,
                data.chat.toolsUsed ?? []
              );
            }
            setMemoryLog((prev) => [
              ...prev,
              { id: `u-${Date.now()}`, sender: "user", text: data.transcript },
              ...(data.chat
                ? [
                    {
                      id: msgId,
                      sender: "jen" as const,
                      text: stripEmojis(data.chat.reply),
                      delegatedTo: data.chat.delegatedTo,
                      actionsTaken: data.chat.actionsTaken,
                    },
                  ]
                : []),
            ]);
            if (data.chat?.reply) {
              void playJenVoice(data.chat.reply);
            }
            await refreshEverything();
          } catch (err: unknown) {
            playHudTone("error", hudSoundEnabled);
            const msg =
              err instanceof Error
                ? err.message
                : "Não consegui processar o áudio agora.";
            setVoiceError(msg);
          } finally {
            setTranscribing(false);
            setChatBusy(false);
          }
        })();
      };

      mediaRecorderRef.current = recorder;
      recorder.start(120);
      setListening(true);
      playHudTone("listen", hudSoundEnabled);
      setSpokenLine("Pode falar. Aperte Pause/Break ao terminar.");
    } catch (err: unknown) {
      cleanupRecorderResources();
      playHudTone("error", hudSoundEnabled);
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setVoiceError(
          "O navegador bloqueou o microfone. Clique no cadeado ao lado do endereço e libere o microfone."
        );
      } else if (name === "NotFoundError") {
        setVoiceError("Nenhum microfone detectado no Windows.");
      } else {
        setVoiceError("Não consegui ligar o microfone agora.");
      }
    }
  }, [
    liveConnected,
    liveConnecting,
    livePreferred,
    status,
    brainStatus,
    listening,
    transcribing,
    chatBusy,
    hudSoundEnabled,
    startLiveSession,
    stopLiveSession,
    stopVoiceRecording,
    cleanupRecorderResources,
    cleanupTtsVisualizer,
    playJenVoice,
    promoteDelivery,
    routeVisualProjection,
    refreshEverything,
  ]);

  voiceMicActionRef.current = handleVoiceMic;

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.repeat) return;
      if (ev.key === "Pause" || ev.code === "Pause") {
        ev.preventDefault();
        const now = Date.now();
        if (now - lastHotkeyTriggerRef.current < 450) return;
        lastHotkeyTriggerRef.current = now;
        void voiceMicActionRef.current();
        return;
      }
      if (ev.key === "/" && mode === "presence" && projectionKind === "none") {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          ev.preventDefault();
          setCommandOpen(true);
          window.setTimeout(() => commandInputRef.current?.focus(), 20);
          return;
        }
      }
      if (ev.key === "Escape") {
        if (
          (liveConnected || liveConnecting) &&
          document.activeElement === commandInputRef.current
        ) {
          ev.preventDefault();
          commandInputRef.current?.blur();
          return;
        }
        if (liveConnected || liveConnecting) {
          ev.preventDefault();
          stopLiveSession();
        } else if (listening) {
          ev.preventDefault();
          stopVoiceRecording(true);
        } else if (commandOpen) {
          setCommandOpen(false);
        } else if (memoryOpen) {
          setMemoryOpen(false);
        } else if (projectionKind !== "none") {
          setProjectionKind("none");
        } else if (mode !== "presence") {
          setMode("presence");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    liveConnected,
    liveConnecting,
    listening,
    commandOpen,
    memoryOpen,
    projectionKind,
    mode,
    stopLiveSession,
    stopVoiceRecording,
  ]);

  const handleStartFocus = useCallback(
    async (title: string, compartment: Compartment, minutes = 25) => {
      const res = await jenApi.startFocusSprint(compartment, title, minutes);
      if (res.ok && res.data) {
        setActiveSprintId(res.data.id);
        setActiveSprintTitle(title);
        setActiveSprintMinutes(minutes);
        setSecondsLeft(minutes * 60);
        setMode("presence");
        setProjectionKind("focus");
        setSpokenLine(`Bloco de foco aberto: "${title}" (${minutes} min).`);
        playHudTone("confirm", hudSoundEnabled);
        showToast(`Foco iniciado (${minutes} min).`);
        await refreshEverything();
      }
    },
    [hudSoundEnabled, showToast, refreshEverything]
  );

  const handleFinishFocus = useCallback(
    async (completed: boolean) => {
      if (!activeSprintId) return;
      const elapsedMins = Math.max(
        1,
        Math.round((activeSprintMinutes * 60 - secondsLeft) / 60)
      );
      await jenApi.finishFocusSprint(
        activeSprintId,
        completed,
        completed ? activeSprintMinutes : elapsedMins
      );
      setActiveSprintId(null);
      setSecondsLeft(0);
      playHudTone("done", hudSoundEnabled);
      setSpokenLine(
        completed
          ? "Missão concluída e registrada."
          : "Bloco pausado. Retome quando quiser."
      );
      showToast(completed ? "Missão concluída." : "Bloco pausado.");
      await refreshEverything();
    },
    [
      activeSprintId,
      activeSprintMinutes,
      secondsLeft,
      hudSoundEnabled,
      showToast,
      refreshEverything,
    ]
  );

  const handleCompleteItem = useCallback(
    async (id: string, done = true) => {
      await jenApi.updateItemStatus(id, done ? "done" : "active");
      showToast(done ? "Item concluído." : "Item reaberto.");
      await refreshEverything();
    },
    [showToast, refreshEverything]
  );

  const handleEditItem = useCallback(
    async (id: string, title: string, content: string) => {
      await jenApi.updateItem(id, { title, content });
      showToast("Alterações salvas.");
      await refreshEverything();
    },
    [showToast, refreshEverything]
  );

  const handleDeleteItem = useCallback(
    async (id: string) => {
      const res = await jenApi.deleteItem(id);
      if (res.ok) {
        setRecentDeliveries((prev) => prev.filter((d) => d.vaultItemId !== id));
        setActiveDelivery((prev) => (prev?.vaultItemId === id ? null : prev));
        showToast("Item removido.");
        await refreshEverything();
      }
    },
    [showToast, refreshEverything]
  );

  const handleRingAction = (action: string) => {
    if (action === "focus") {
      setMode("presence");
      setProjectionKind("focus");
    } else if (action === "finance") {
      setMode("presence");
      setProjectionKind("finance");
    } else if (action === "memory") {
      setMemoryOpen(true);
    } else if (action === "privacy") {
      setMode("privacy");
    } else if (
      action === "design" ||
      action === "presenca_digital" ||
      action === "secretaria" ||
      action === "veterinaria"
    ) {
      setSelectedDrawer(action);
      setMode("projects");
    }
  };

  const inspectVaultItem = (item: VaultItem) => {
    const angles = parseContentAnglesFromText(item.content);
    if (item.kind === "content_draft" && angles) {
      setProjectedAngles(angles);
      setProjectedTopic(stripEmojis(item.title));
      promoteDelivery(vaultItemToDelivery(item), false);
      setMode("presence");
      setProjectionKind("content");
    } else {
      promoteDelivery(vaultItemToDelivery(item), true);
    }
  };

  const airGap = status?.settings.airGapMode ?? false;
  const liveAvailable = !airGap && Boolean(brainStatus?.hasGeminiKey);

  const coreState: CoreVisualState =
    liveConnected && speaking
      ? "speaking"
      : liveConnected || listening
        ? "listening"
        : liveConnecting
          ? "thinking"
          : transcribing
            ? "transcribing"
            : chatBusy
              ? "thinking"
              : speaking
                ? "speaking"
                : airGap
                  ? "offline_shield"
                  : activeSprintId
                    ? "executing"
                    : "idle";

  const openQueue = useMemo(
    () =>
      allItems.filter(
        (item) => item.status !== "done" && item.status !== "archived"
      ),
    [allItems]
  );

  const handleToggleOffline = useCallback(async () => {
    const enablingAirGap = !airGap;
    if (enablingAirGap && (liveConnected || liveConnecting)) {
      stopLiveSession(true);
    }
    await jenApi.setOfflineMode(enablingAirGap);
    playHudTone("offline", hudSoundEnabled);
    showToast(
      enablingAirGap
        ? "Sigilo 100% offline ativado (Live encerrado)."
        : "Modo híbrido restaurado."
    );
    await refreshEverything();
  }, [
    airGap,
    liveConnected,
    liveConnecting,
    stopLiveSession,
    hudSoundEnabled,
    showToast,
    refreshEverything,
  ]);

  const handleToggleLiveMode = useCallback(() => {
    if (liveConnected || liveConnecting) {
      stopLiveSession();
    }
    setLivePreferred((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "jen_live_voice_mode",
          next ? "live" : "local"
        );
      } catch {
        // ignore storage errors
      }
      showToast(
        next
          ? "Voz configurada para Gemini Live Full-Duplex."
          : "Voz configurada para Whisper 100% Local Offline."
      );
      return next;
    });
  }, [liveConnected, liveConnecting, stopLiveSession, showToast]);

  const handleToggleVoiceReply = useCallback(() => {
    const next = !voiceReplyEnabled;
    setVoiceReplyEnabled(next);
    if (!next && audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      cleanupTtsVisualizer();
      setSpeaking(false);
    }
  }, [voiceReplyEnabled, cleanupTtsVisualizer]);

  return (
    <div className="jarvis-shell artificer-shell">
      <ViewportCornerFrame />
      {toast && <div className="theater-toast">{toast}</div>}

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md,.csv,.json"
        style={{ display: "none" }}
        onChange={(e) => void handleFileUpload(e)}
      />

      {/* MODE 1: FULL J.E.N. ARTIFICER CORE CONSOLE */}
      {mode === "presence" && projectionKind === "none" && (
        <>
          <main className="jarvis-orbital-stage artificer-stage">
            <JarvisLeftWing
              status={status}
              executive={executive}
              openQueue={openQueue}
              activeSprintId={activeSprintId}
              activeSprintTitle={activeSprintTitle}
              onOpenDrawer={(comp) => {
                setSelectedDrawer(comp);
                setMode("projects");
              }}
              onOpenPrivacy={() => setMode("privacy")}
              onInspectItem={inspectVaultItem}
              onOpenProjects={(drawer = "all") => {
                setSelectedDrawer(drawer);
                setMode("projects");
              }}
            />

            <section className="jarvis-center-column artificer-center-column">
              <JenRadialCore
                state={coreState}
                audioLevelsRef={audioLevelsRef}
                spokenLine={spokenLine}
                recSeconds={recSeconds}
                activeSprintId={activeSprintId}
                secondsLeft={secondsLeft}
                airGap={airGap}
                brainStatus={brainStatus}
                liveConnected={liveConnected}
                liveConnecting={liveConnecting}
                livePreferred={livePreferred}
                onActivateVoice={() => void handleVoiceMic()}
                onToggleOffline={() => void handleToggleOffline()}
                onRingAction={handleRingAction}
              />

              {voiceError && (
                <div className="voice-error-line artificer-error-pill">
                  <span>{voiceError}</span>
                  <button
                    type="button"
                    className="quiet-icon-btn"
                    onClick={() => setVoiceError(null)}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {commandOpen && (() => {
                const isPushToTalk = listening && !liveConnected && !liveConnecting;
                return (
                <form
                  className={`artificer-command-popover ${
                    liveConnected || liveConnecting
                      ? "is-live"
                      : isPushToTalk
                        ? "is-listening"
                        : ""
                  }`}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (commandInput.trim()) {
                      void sendCommandToJen(commandInput);
                      if (!liveConnected && !liveConnecting) {
                        setCommandOpen(false);
                      }
                      return;
                    }
                    if (isPushToTalk) {
                      stopVoiceRecording(false);
                    }
                  }}
                >
                  {(liveConnected || liveConnecting) && (
                    <span
                      className="live-dual-badge"
                      title="Microfone ao vivo e digitação ativos ao mesmo tempo"
                    >
                      VOZ + TEXTO
                    </span>
                  )}

                  <button
                    type="button"
                    className="quiet-icon-btn"
                    disabled={chatBusy}
                    onClick={() => fileInputRef.current?.click()}
                    title="Ler PDF ou documento localmente"
                  >
                    <Paperclip size={14} />
                  </button>

                  <input
                    ref={commandInputRef}
                    className="whisper-input"
                    value={commandInput}
                    onChange={(e) => setCommandInput(e.target.value)}
                    disabled={chatBusy}
                    placeholder={
                      liveConnected
                        ? "Voz ao vivo ativa · Digite um comando ou cole um link aqui (Enter envia)..."
                        : liveConnecting
                          ? "Conectando voz ao vivo · Já pode digitar ou colar um link..."
                          : isPushToTalk
                            ? `Ouvindo (${formatTimer(recSeconds)}) · Digite ou aperte Pause/Break`
                            : transcribing
                              ? "Decodificando sua fala..."
                              : chatBusy
                                ? "Sintetizando projeção..."
                                : "Digite um comando ou cole um link para a J.E.N. (ou aperte Pause/Break)..."
                    }
                  />

                  {commandInput.trim() && (
                    <button
                      type="submit"
                      className="quiet-icon-btn cyan"
                      disabled={chatBusy}
                      title={
                        liveConnected || liveConnecting
                          ? "Enviar texto na conversa ao vivo (Enter)"
                          : "Enviar comando"
                      }
                    >
                      <ArrowUpRight size={16} />
                    </button>
                  )}

                  <button
                    type="button"
                    className="quiet-icon-btn"
                    onClick={() => setCommandOpen(false)}
                    title="Ocultar barra de texto (mantém a voz ativa)"
                  >
                    <X size={14} />
                  </button>
                </form>
                );
              })()}
            </section>

            <JarvisRightWing
              openQueue={openQueue}
              allItems={allItems}
              executive={executive}
              activeSprintId={activeSprintId}
              activeSprintMinutes={activeSprintMinutes}
              secondsLeft={secondsLeft}
              onOpenProjects={(drawer = "all") => {
                setSelectedDrawer(drawer);
                setMode("projects");
              }}
              onOpenFocus={() => setProjectionKind("focus")}
              onOpenFinance={() => setProjectionKind("finance")}
              onInspectItem={inspectVaultItem}
              onCompleteItem={handleCompleteItem}
              onDeleteItem={handleDeleteItem}
            />
          </main>

          <ArtificerBottomDock
            listening={listening}
            liveConnected={liveConnected}
            transcribing={transcribing}
            chatBusy={chatBusy}
            speaking={speaking}
            commandOpen={commandOpen}
            onToggleCommand={() => {
              setCommandOpen((prev) => {
                const next = !prev;
                if (next) {
                  window.setTimeout(() => commandInputRef.current?.focus(), 20);
                }
                return next;
              });
            }}
            onActivateVoice={() => void handleVoiceMic()}
            onOpenPrivacy={() => setMode("privacy")}
            onOpenContent={() => {
              if (projectedAngles.length > 0) {
                setProjectionKind("content");
              } else {
                setSelectedDrawer("presenca_digital");
                setMode("projects");
              }
            }}
            onOpenProjects={() => {
              setSelectedDrawer("all");
              setMode("projects");
            }}
            onOpenAgents={() => {
              setMode("agents");
              setProjectionKind("none");
            }}
            runningTeamJobs={teamJobs.filter((j) => j.status === "running").length}
            onOpenMemory={() => setMemoryOpen(true)}
            onAttachFile={() => fileInputRef.current?.click()}
          />

          <SystemStatusFooter
            airGap={airGap}
            busy={chatBusy || transcribing || liveConnecting}
            voiceReplyEnabled={voiceReplyEnabled}
            livePreferred={livePreferred}
            liveConnected={liveConnected}
            liveAvailable={liveAvailable}
            onToggleVoice={handleToggleVoiceReply}
            onToggleLiveMode={handleToggleLiveMode}
            onToggleOffline={() => void handleToggleOffline()}
          />
        </>
      )}

      {/* ACTIVE HOLOGRAPHIC PROJECTION / SUBVIEW (with clean return to Core) */}
      {(mode !== "presence" || projectionKind !== "none") && (
        <div className="subview-frame artificer-subview-frame">
          <header className="subview-header artificer-subview-header">
            <button
              type="button"
              className="brand-home-btn artificer-home-btn"
              onClick={() => {
                setMode("presence");
                setProjectionKind("none");
              }}
            >
              <span className={`brand-pulse state-${coreState}`} />
              <span className="brand-word">J.E.N.</span>
              <span className="back-hint">
                <ArrowLeft size={12} /> Voltar ao Núcleo
              </span>
            </button>

            <nav className="theater-nav artificer-theater-nav">
              <button
                type="button"
                className={`nav-link ${
                  mode === "presence" && projectionKind === "none" ? "active" : ""
                }`}
                onClick={() => {
                  setMode("presence");
                  setProjectionKind("none");
                }}
              >
                Núcleo
              </button>
              <button
                type="button"
                className={`nav-link ${mode === "projects" ? "active" : ""}`}
                onClick={() => {
                  setMode("projects");
                  setProjectionKind("none");
                }}
              >
                Gavetas
              </button>
              {(activeDelivery || recentDeliveries.length > 0) && (
                <button
                  type="button"
                  className={`nav-link ${
                    mode === "presence" && projectionKind === "delivery"
                      ? "active"
                      : ""
                  }`}
                  onClick={() => {
                    if (!activeDelivery && recentDeliveries[0]) {
                      setActiveDelivery(recentDeliveries[0]);
                    }
                    setMode("presence");
                    setProjectionKind("delivery");
                  }}
                >
                  <ScrollText size={12} /> Entregáveis
                </button>
              )}
              <button
                type="button"
                className={`nav-link ${mode === "agents" ? "active" : ""}`}
                onClick={() => {
                  setMode("agents");
                  setProjectionKind("none");
                }}
              >
                Equipe
                {teamJobs.some((j) => j.status === "running") && (
                  <span className="nav-live-dot" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className={`nav-link ${mode === "privacy" ? "active" : ""}`}
                onClick={() => {
                  setMode("privacy");
                  setProjectionKind("none");
                }}
              >
                Sigilo
              </button>
            </nav>

            <div className="subview-right-tools">
              <button
                type="button"
                className={`artificer-header-voice ${
                  listening || liveConnected ? "recording" : ""
                }`}
                onClick={() => void handleVoiceMic()}
              >
                {listening || liveConnected ? (
                  <Square size={11} fill="currentColor" />
                ) : (
                  <Mic size={13} />
                )}
                <span>
                  {liveConnected
                    ? `Live ${formatTimer(recSeconds)}`
                    : listening
                      ? `Ouvindo ${formatTimer(recSeconds)}`
                      : liveAvailable && livePreferred
                        ? "Live · Pause"
                        : "Pause/Break"}
                </span>
              </button>
            </div>
          </header>

          {mode === "presence" && projectionKind !== "none" && (
            <ProjectionStage
              projectionKind={projectionKind}
              onCloseProjection={() => setProjectionKind("none")}
              executive={executive}
              activeDelivery={activeDelivery}
              recentDeliveries={recentDeliveries}
              onSelectDelivery={(d) => {
                setActiveDelivery(d);
                setProjectionKind("delivery");
              }}
              projectedAngles={projectedAngles}
              projectedTopic={projectedTopic}
              projectedDoc={projectedDoc}
              activeSprintId={activeSprintId}
              activeSprintTitle={activeSprintTitle}
              activeSprintMinutes={activeSprintMinutes}
              secondsLeft={secondsLeft}
              onStartFocus={handleStartFocus}
              onFinishFocus={handleFinishFocus}
              onCompleteItem={(id) => handleCompleteItem(id, true)}
              onOpenDrawer={(comp) => {
                setSelectedDrawer(comp);
                setMode("projects");
              }}
              onSpeak={(text) => void playJenVoice(text, true)}
              onSaveGoal={async (targetBrl) => {
                await jenApi.setMonthlyGoal(targetBrl);
                showToast("Meta mensal atualizada.");
                await refreshEverything();
              }}
              onAddOpportunity={async (input) => {
                await jenApi.trackOpportunity({
                  compartment: "design",
                  clientLabel: input.clientLabel,
                  description: input.description,
                  valueBrl: input.valueBrl,
                  estimatedHours: 8,
                  stage: "proposal_sent",
                });
                showToast("Proposta registrada.");
                await refreshEverything();
              }}
              onToast={showToast}
            />
          )}

          {mode === "projects" && (
            <main className="subview-theater">
              <ProjectsDrawersView
                selectedDrawer={selectedDrawer}
                onSelectDrawer={setSelectedDrawer}
                drawerSearch={drawerSearch}
                onSearchChange={setDrawerSearch}
                drawerItems={drawerItems}
                drawerLoading={drawerLoading}
                allItems={allItems}
                status={status}
                executive={executive}
                sparkTopic={sparkTopic}
                setSparkTopic={setSparkTopic}
                sparkedAngles={projectedAngles}
                onSparkContent={async (topic) => {
                  const res = await jenApi.sparkContent(topic, true);
                  if (res.ok && res.data) {
                    setProjectedAngles(res.data.angles);
                    setProjectedTopic(res.data.topicSanitized);
                    setSparkTopic("");
                    if (res.data.savedDraft) {
                      promoteDelivery(
                        vaultItemToDelivery(res.data.savedDraft),
                        false
                      );
                    }
                    setMode("presence");
                    setProjectionKind("content");
                    setSpokenLine(
                      `Projetei 3 formatos sobre "${res.data.topicSanitized}".`
                    );
                    showToast("3 formatos projetados e salvos.");
                    await refreshEverything();
                  }
                }}
                onCompleteItem={handleCompleteItem}
                onEditItem={handleEditItem}
                onDeleteItem={handleDeleteItem}
                onStartFocus={(title, comp) => handleStartFocus(title, comp, 25)}
                onOpenInStage={inspectVaultItem}
                onToast={showToast}
              />
            </main>
          )}

          {mode === "agents" && (
            <main className="subview-theater">
              <AgentsTeamView
                specialists={specialists}
                teamJobs={teamJobs}
                airGap={airGap}
                onCreateSpecialist={async (input) => {
                  const res = await jenApi.createSpecialist(input);
                  if (res.ok) {
                    showToast(res.message ?? "Subagente criado.");
                    await refreshEverything();
                  } else {
                    showToast(res.message ?? "Não foi possível criar o subagente.");
                  }
                }}
                onUpdateSpecialist={async (id, input) => {
                  const res = await jenApi.updateSpecialist(id, input);
                  if (res.ok) {
                    showToast(res.message ?? "Subagente atualizado.");
                    await refreshEverything();
                  } else {
                    showToast(res.message ?? "Não foi possível atualizar o subagente.");
                  }
                }}
                onDeleteSpecialist={async (id) => {
                  const res = await jenApi.deleteSpecialist(id);
                  if (res.ok) {
                    showToast("Subagente removido.");
                    await refreshEverything();
                  } else {
                    showToast(res.message ?? "Não foi possível remover.");
                  }
                }}
                onRunSpecialist={async (id, prompt) => {
                  const res = await jenApi.runSpecialist(id, prompt);
                  if (res.ok && res.data) {
                    showToast(`${res.data.specialistName} concluiu a tarefa.`);
                    await refreshEverything();
                    return res.data.output;
                  }
                  showToast(res.message ?? "Erro ao rodar subagente.");
                  return null;
                }}
                onLaunchTeam={async (input) => {
                  const res = await jenApi.runTeamProjectAsync(input);
                  if (res.ok && res.data) {
                    setTeamJobs((prev) => [
                      res.data!,
                      ...prev.filter((j) => j.id !== res.data!.id),
                    ]);
                    showToast(`Equipe "${input.projectName}" iniciada em segundo plano.`);
                    await refreshEverything();
                  } else {
                    showToast(res.message ?? "Não foi possível iniciar a equipe.");
                  }
                }}
                onOpenFolder={async (pathOrName) => {
                  const res = await jenApi.openPcFolder(pathOrName);
                  if (res.ok) {
                    showToast("Pasta aberta no Explorador do Windows.");
                  }
                }}
                onOpenDrawer={(comp) => {
                  setSelectedDrawer(comp);
                  setMode("projects");
                  setProjectionKind("none");
                }}
                onOpenDeliverable={({ title, body, compartment, sourceLabel }) => {
                  promoteDelivery(
                    {
                      id: `agent-${Date.now()}`,
                      title,
                      body,
                      compartment,
                      sourceLabel,
                      timestamp: new Date().toISOString(),
                    },
                    true
                  );
                  setMode("presence");
                }}
                onToast={showToast}
              />
            </main>
          )}

          {mode === "privacy" && (
            <main className="subview-theater">
              <PrivacyBrainView
                airGap={airGap}
                status={status}
                brainStatus={brainStatus}
                geminiKeyInput={geminiKeyInput}
                setGeminiKeyInput={setGeminiKeyInput}
                geminiModelSelect={geminiModelSelect}
                setGeminiModelSelect={setGeminiModelSelect}
                geminiTtsModelSelect={geminiTtsModelSelect}
                setGeminiTtsModelSelect={setGeminiTtsModelSelect}
                geminiLiveModelSelect={geminiLiveModelSelect}
                setGeminiLiveModelSelect={setGeminiLiveModelSelect}
                geminiVoiceSelect={geminiVoiceSelect}
                setGeminiVoiceSelect={setGeminiVoiceSelect}
                availableModels={availableModels}
                voiceCatalog={voiceCatalog}
                protectInput={protectInput}
                setProtectInput={setProtectInput}
                audit={audit}
                onSaveBrain={async (payload) => {
                  const res = await jenApi.saveBrainConfig(payload);
                  if (res.ok) {
                    voiceConfigInitRef.current = false;
                    showToast("Cérebro e motores de voz salvos no cofre.");
                    await refreshEverything();
                  }
                }}
                onTestVoice={async (voiceName, ttsModel) => {
                  showToast(`Gerando amostra com ${voiceName} (${ttsModel})...`);
                  await playJenVoice(
                    "Olá! Eu sou a Jen, operando agora com minha nova voz neural em português brasileiro. Estou pronta para trabalhar com você.",
                    true,
                    { voiceName, ttsModel }
                  );
                }}
                onToggleOffline={async () => {
                  await jenApi.setOfflineMode(!airGap);
                  showToast(
                    !airGap ? "Sigilo 100% offline ligado." : "Modo híbrido ativo."
                  );
                  await refreshEverything();
                }}
                onToggleDesignCloud={async () => {
                  await jenApi.setDesignCloud(
                    !(status?.settings.allowCloudDesign ?? false)
                  );
                  showToast("Regra da gaveta Design atualizada.");
                  await refreshEverything();
                }}
                onProtectTerm={async (term) => {
                  await jenApi.protectTerm(term);
                  showToast(`"${term}" protegido no cofre local.`);
                  await refreshEverything();
                }}
              />
            </main>
          )}
        </div>
      )}

      {/* Slide-Over Memory Drawer */}
      <ActionApprovalCard
        liveConnected={liveConnected}
        liveClientRef={liveClientRef}
        onToast={showToast}
      />
      {memoryOpen && (
        <div className="drawer-scrim" onClick={() => setMemoryOpen(false)}>
          <aside
            className="slide-panel artificer-memory-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="slide-head">
              <h2>MEMÓRIA DA SESSÃO</h2>
              <div className="proj-actions">
                {memoryLog.length > 0 && (
                  <button
                    type="button"
                    className="brass-icon-action danger"
                    title="Limpar memória visual"
                    onClick={async () => {
                      await jenApi.clearChatHistory();
                      setMemoryLog([]);
                      showToast("Memória visual limpa.");
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="act-close"
                  onClick={() => setMemoryOpen(false)}
                  aria-label="Fechar memória"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="slide-scroll">
              {memoryLog.length === 0 ? (
                <div className="artificer-empty-state">
                  <ScrollText size={22} className="empty-brass-icon" />
                  <p>Nenhum registro salvo ainda.</p>
                  <span>
                    Tudo que você falar com a J.E.N. fica guardado aqui para
                    consultar ou abrir como entregável.
                  </span>
                </div>
              ) : (
                memoryLog.map((m) => (
                  <div key={m.id} className="memory-entry-card">
                    <div className="memory-row-top">
                      <span
                        className={`artificer-area-badge ${
                          m.sender === "jen" ? "cyan" : "brass"
                        }`}
                      >
                        {m.sender === "user" ? "Você" : "J.E.N."}
                      </span>
                      {m.sender === "jen" && (
                        <button
                          type="button"
                          className="text-act brass"
                          onClick={() => {
                            promoteDelivery(
                              {
                                id: `chat-${m.id}`,
                                title: buildDeliveryTitle(
                                  m.text,
                                  m.actionsTaken
                                ),
                                body: m.text,
                                sourceLabel: "Memória",
                                timestamp: m.createdAt,
                              },
                              true
                            );
                            setMode("presence");
                            setMemoryOpen(false);
                          }}
                        >
                          <ScrollText size={11} /> Abrir Entregável
                        </button>
                      )}
                    </div>
                    <RichText text={m.text} compact />
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
