export type Compartment =
  | "veterinaria"
  | "design"
  | "presenca_digital"
  | "secretaria";

export type DrawerFilter = Compartment | "all";

export type ItemStatus = "inbox" | "active" | "waiting" | "done" | "archived";
export type ItemKind = "idea" | "task" | "project" | "note" | "content_draft";
export type Priority = "low" | "medium" | "high" | "urgent";

export interface VaultItem {
  id: string;
  compartment: Compartment;
  kind: ItemKind;
  status: ItemStatus;
  priority: Priority;
  title: string;
  content: string;
  tags: string[];
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnblockPlan {
  missionTitle: string;
  fiveMinuteStep: string;
  focusSprintMinutes: number;
  antiPerfectionismRule: string;
}

export interface Opportunity {
  id: string;
  compartment: Compartment;
  clientLabel: string;
  description: string;
  valueBrl: number;
  estimatedHours: number;
  stage: "lead" | "proposal_sent" | "negotiating" | "won" | "lost";
  nextFollowupAt: string | null;
  updatedAt: string;
}

export interface FollowupAction {
  opportunity: Opportunity;
  reason: string;
  draftMessage: string;
}

export interface ContentAngle {
  format: "reels_curto" | "carrossel_educativo" | "bastidor_rapido";
  hook: string;
  outline: string[];
  cta: string;
}

export interface AuditEntry {
  id: number;
  timestamp: string;
  action: string;
  compartment: string;
  channel: string;
  decision: string;
  redactionCount: number;
  details: string;
}

export interface StatusOverview {
  settings: {
    airGapMode: boolean;
    allowCloudDesign: boolean;
  };
  protectedTermCount: number;
  compartments: Array<{
    id: Compartment;
    label: string;
    policy: string;
    counts: {
      compartment: Compartment;
      total: number;
      active: number;
      inbox: number;
      done: number;
    };
  }>;
}

export interface ChatResponseData {
  reply: string;
  delegatedTo: string[];
  actionsTaken: string[];
  toolsUsed?: string[];
  usedLocalLlm: boolean;
}

export interface VoiceStatus {
  available: boolean;
  ready: boolean;
  loading: boolean;
  model: string;
  error: string | null;
}

export interface VoiceResponseData {
  transcript: string;
  durationMs: number;
  chat: ChatResponseData | null;
}

export interface LocalFileReadData {
  fileName: string;
  pageCount: number;
  charCount: number;
  highlights: string[];
  preview: string;
  savedCompartment: Compartment;
  savedItemId?: string | null;
}

export interface BrainStatusData {
  hasGeminiKey: boolean;
  geminiModel: string;
  ollamaModel: string;
  geminiTtsModel?: string;
  geminiLiveModel?: string;
  geminiVoiceName?: string;
  ollamaOnline: boolean;
  ollamaModels: string[];
  airGapMode: boolean;
}

export interface VoiceCatalogData {
  voices: Array<{ id: string; label: string; style: string }>;
  ttsModels: Array<{ id: string; label: string }>;
  liveModels: Array<{ id: string; label: string }>;
}

export interface ProductionBoardData {
  workloadHealth: "saudavel" | "atencao" | "sobrecarregado";
  advice: string;
  columns?: {
    ideias: VaultItem[];
    em_producao: VaultItem[];
    aguardando: VaultItem[];
    entregues: VaultItem[];
  };
}

export interface ExecutiveReportData {
  generatedAt: string;
  delegatedTo: string[];
  headline: string;
  activeSprint?: {
    id: string;
    compartment: Compartment;
    missionTitle: string;
    microStep: string;
    minutesPlanned: number;
    status: "active" | "completed" | "abandoned";
    startedAt: string;
  } | null;
  oneMissionNow?: {
    mission: VaultItem | null;
    reason: string;
    plan: UnblockPlan;
  };
  consistency?: {
    streakDays: number;
    completedSprintsLast7Days: number;
    totalMinutesLast7Days: number;
    topBlockerPattern: string | null;
    coachingNudge: string;
  };
  stalledProjects?: Array<{
    item: VaultItem;
    daysIdle: number;
    suggestion: string;
  }>;
  moneyOnTheTable?: {
    totalOpenValueBrl: number;
    openCount: number;
    dueFollowups: FollowupAction[];
    summary: string;
  };
  financialPulse?: {
    monthKey: string;
    goalBrl: number | null;
    wonBrl: number;
    openPipelineBrl: number;
    remainingToGoalBrl: number | null;
    averageHourlyRateBrl: number | null;
    actionAdvice: string;
  };
  productionBoard?: ProductionBoardData;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  decision?: string;
  message?: string;
  redactionCount?: number;
  data?: T;
}

export type CoreVisualState =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "executing"
  | "speaking"
  | "offline_shield";

export type AssistantRoleId =
  | "jen"
  | "secretary"
  | "producer"
  | "coach"
  | "finance"
  | "privacy";

export interface JenActivityEvent {
  id: string;
  ts: number;
  state:
    | "idle"
    | "listening"
    | "transcribing"
    | "thinking"
    | "executing"
    | "speaking"
    | "done"
    | "error";
  assistant: AssistantRoleId;
  message: string;
  delegatedTo?: string[];
  actionsTaken?: string[];
  offlineOnly?: boolean;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "jen";
  text: string;
  delegatedTo?: string[];
  actionsTaken?: string[];
  createdAt?: string;
}

export interface DeliveryStageItem {
  id: string;
  title: string;
  body: string;
  sourceLabel: string;
  compartment?: Compartment;
  vaultItemId?: string;
  vaultItemStatus?: ItemStatus;
  timestamp?: string;
  actionsTaken?: string[];
}

export interface SpecialistAgentData {
  id: string;
  slug: string;
  name: string;
  role: string;
  domain: string;
  compartmentScope: Compartment | "multi";
  privacyMode: "offline_only" | "hybrid_safe";
  instructions: string;
  qualityRules: string[];
  allowedTools: string[];
  triggers: string[];
  builtin: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
  staleAfterDays: number;
  isOutdated: boolean;
  revisionNotes?: string;
}

export interface SpecialistToolData {
  id: string;
  name: string;
  description: string;
  risk: "read" | "write" | "sensitive";
  requiresConfirmation: boolean;
}

export interface SpecialistRunData {
  specialistId: string;
  specialistName: string;
  specialistVersion: number;
  privacyMode: "offline_only" | "hybrid_safe";
  output: string;
  usedTools: string[];
  modelUsed?: string;
  engineUsed?: string;
}

export interface TeamJobStepStateData {
  stepNumber: number;
  specialistName: string;
  role: string;
  domain: string;
  status: "pending" | "running" | "done" | "error";
  lifecycle?: "created" | "reused" | "refreshed";
  version?: number;
  deliverablePath?: string;
  outputPreview?: string;
  modelUsed?: string;
  engineUsed?: string;
}

export interface TeamJobSnapshotData {
  id: string;
  projectName: string;
  objective: string;
  compartment: Compartment;
  manualPostingOnly: true;
  status: "running" | "completed" | "failed";
  startedAt: string;
  finishedAt?: string;
  currentStepIndex: number;
  totalSteps: number;
  steps: TeamJobStepStateData[];
  projectFolderPath?: string;
  finalPackagePath?: string;
  vaultItemId?: string;
  summary?: string;
  error?: string;
}
