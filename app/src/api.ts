import type {
  ApiEnvelope,
  AuditEntry,
  BrainStatusData,
  ChatMessage,
  ChatResponseData,
  Compartment,
  ContentAngle,
  DrawerFilter,
  ExecutiveReportData,
  ItemStatus,
  LocalFileReadData,
  Opportunity,
  SpecialistAgentData,
  SpecialistRunData,
  SpecialistToolData,
  StatusOverview,
  TeamJobSnapshotData,
  VaultItem,
  VoiceCatalogData,
  VoiceResponseData,
  VoiceStatus,
} from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(errText || `Erro HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export const jenApi = {
  chat: (message: string) =>
    request<ApiEnvelope<ChatResponseData>>("/api/chat", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  getChatHistory: (limit = 60) =>
    request<ApiEnvelope<ChatMessage[]>>(`/api/chat/history?limit=${limit}`),
  clearChatHistory: () =>
    request<ApiEnvelope<null>>("/api/chat/history", { method: "DELETE" }),
  getVoiceStatus: () => request<VoiceStatus>("/api/voice/status"),
  sendVoiceAudio: async (
    blob: Blob,
    autoChat = true
  ): Promise<ApiEnvelope<VoiceResponseData>> => {
    const contentType = blob.type || "audio/webm";
    const response = await fetch(
      `/api/voice?autoChat=${autoChat ? "true" : "false"}`,
      {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          "X-Audio-Format": contentType,
        },
        body: blob,
      }
    );
    const json = (await response.json()) as ApiEnvelope<VoiceResponseData>;
    if (!response.ok || !json.ok) {
      throw new Error(
        json.message ?? `Erro ao processar áudio (${response.status})`
      );
    }
    return json;
  },
  speakText: async (
    text: string,
    compartment?: Compartment,
    overrides?: { voiceName?: string; ttsModel?: string }
  ): Promise<Blob | null> => {
    const response = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        compartment,
        ...(overrides?.voiceName ? { voiceName: overrides.voiceName } : {}),
        ...(overrides?.ttsModel ? { ttsModel: overrides.ttsModel } : {}),
      }),
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.includes("audio/")) {
      return null;
    }
    return await response.blob();
  },
  getVoiceCatalog: () =>
    request<ApiEnvelope<VoiceCatalogData>>("/api/voice/catalog"),
  readLocalFile: async (
    file: File,
    compartment?: Compartment
  ): Promise<ApiEnvelope<LocalFileReadData>> => {
    const query = compartment
      ? `?compartment=${encodeURIComponent(compartment)}`
      : "";
    const response = await fetch(`/api/files/read${query}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
      },
      body: file,
    });
    const json = (await response.json()) as ApiEnvelope<LocalFileReadData>;
    if (!response.ok || !json.ok) {
      throw new Error(json.message ?? `Erro ao ler arquivo (${response.status})`);
    }
    return json;
  },
  getStatus: () => request<StatusOverview>("/api/status"),
  getExecutive: () =>
    request<ApiEnvelope<ExecutiveReportData>>("/api/executive"),
  getItems: (compartment: DrawerFilter, q?: string) => {
    const params = new URLSearchParams({ compartment });
    if (q && q.trim()) params.set("q", q.trim());
    return request<ApiEnvelope<VaultItem[]>>(`/api/items?${params.toString()}`);
  },
  updateItem: (
    id: string,
    input: { status?: ItemStatus; title?: string; content?: string }
  ) =>
    request<ApiEnvelope<VaultItem>>(`/api/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  updateItemStatus: (id: string, status: ItemStatus) =>
    request<ApiEnvelope<VaultItem>>(`/api/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteItem: (id: string) =>
    request<ApiEnvelope<{ id: string }>>(`/api/items/${id}`, {
      method: "DELETE",
    }),
  sparkContent: (topic: string, saveAsDraft: boolean) =>
    request<
      ApiEnvelope<{
        topicSanitized: string;
        angles: ContentAngle[];
        savedDraft?: VaultItem;
      }>
    >("/api/content/spark", {
      method: "POST",
      body: JSON.stringify({ topic, saveAsDraft }),
    }),
  startFocusSprint: (
    compartment: Compartment,
    missionTitle: string,
    minutesPlanned: number
  ) =>
    request<ApiEnvelope<{ id: string; minutesPlanned: number }>>(
      "/api/focus/start",
      {
        method: "POST",
        body: JSON.stringify({ compartment, missionTitle, minutesPlanned }),
      }
    ),
  finishFocusSprint: (
    id: string,
    completed: boolean,
    minutesCompleted: number
  ) =>
    request<ApiEnvelope<{ id: string }>>("/api/focus/finish", {
      method: "POST",
      body: JSON.stringify({ id, completed, minutesCompleted }),
    }),
  trackOpportunity: (input: {
    compartment: Compartment;
    clientLabel: string;
    description: string;
    valueBrl: number;
    estimatedHours: number;
    stage: Opportunity["stage"];
  }) =>
    request<ApiEnvelope<Opportunity>>("/api/opportunities", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  setMonthlyGoal: (targetBrl: number) =>
    request<ApiEnvelope<{ monthKey: string; targetBrl: number }>>("/api/goals", {
      method: "POST",
      body: JSON.stringify({ targetBrl }),
    }),
  setOfflineMode: (enabled: boolean) =>
    request<ApiEnvelope<{ airGapMode: boolean }>>("/api/privacy/offline", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),
  setDesignCloud: (enabled: boolean) =>
    request<ApiEnvelope<{ allowCloudDesign: boolean }>>(
      "/api/privacy/design-cloud",
      { method: "POST", body: JSON.stringify({ enabled }) }
    ),
  protectTerm: (term: string) =>
    request<ApiEnvelope<{ added: boolean; totalTerms: number }>>(
      "/api/privacy/protect",
      { method: "POST", body: JSON.stringify({ term }) }
    ),
  getAudit: () => request<AuditEntry[]>("/api/privacy/audit?limit=30"),
  getBrainStatus: () => request<ApiEnvelope<BrainStatusData>>("/api/brain/status"),
  getBrainModels: () =>
    request<
      ApiEnvelope<Array<{ id: string; label: string }>> & { live?: boolean }
    >("/api/brain/models"),
  saveBrainConfig: (input: {
    geminiApiKey?: string;
    geminiModel?: string;
    ollamaModel?: string;
    geminiTtsModel?: string;
    geminiLiveModel?: string;
    geminiVoiceName?: string;
  }) =>
    request<
      ApiEnvelope<{
        hasGeminiKey: boolean;
        geminiModel: string;
        ollamaModel: string;
        geminiTtsModel?: string;
        geminiLiveModel?: string;
        geminiVoiceName?: string;
      }>
    >("/api/brain/config", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getSpecialists: () =>
    request<ApiEnvelope<SpecialistAgentData[]> & { tools?: SpecialistToolData[] }>(
      "/api/specialists"
    ),
  createSpecialist: (input: {
    name: string;
    role: string;
    domain?: string;
    compartmentScope: Compartment | "multi";
    instructions: string;
    qualityRules?: string[];
    staleAfterDays?: number;
    revisionNotes?: string;
  }) =>
    request<ApiEnvelope<SpecialistAgentData>>("/api/specialists", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateSpecialist: (
    idOrSlug: string,
    input: {
      role?: string;
      domain?: string;
      instructions?: string;
      qualityRules?: string[];
      staleAfterDays?: number;
      revisionNotes?: string;
    }
  ) =>
    request<ApiEnvelope<SpecialistAgentData>>(
      `/api/specialists/${encodeURIComponent(idOrSlug)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    ),
  deleteSpecialist: (id: string) =>
    request<ApiEnvelope<{ deletedId: string }>>(
      `/api/specialists/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ),
  runSpecialist: (idOrSlug: string, prompt: string) =>
    request<ApiEnvelope<SpecialistRunData>>(
      `/api/specialists/${encodeURIComponent(idOrSlug)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ prompt }),
      }
    ),
  getTeamJobs: () =>
    request<ApiEnvelope<TeamJobSnapshotData[]>>("/api/team/jobs"),
  runTeamProjectAsync: (input: {
    projectName: string;
    objective: string;
    compartment: Compartment;
    autoRefreshOutdated?: boolean;
    steps: Array<{
      specialistName: string;
      role: string;
      domain?: string;
      instructions?: string;
      staleAfterDays?: number;
      taskPrompt: string;
    }>;
  }) =>
    request<ApiEnvelope<TeamJobSnapshotData>>("/api/team/run-project", {
      method: "POST",
      body: JSON.stringify({ ...input, async: true }),
    }),
  openPcFolder: (pathOrName?: string) =>
    request<ApiEnvelope<{ openedPath: string; matchedProject: string | null }>>(
      "/api/pc/open-folder",
      {
        method: "POST",
        body: JSON.stringify({ pathOrName }),
      }
    ),
};
