export const COMPARTMENTS = [
  "veterinaria",
  "design",
  "presenca_digital",
  "secretaria",
] as const;

export type Compartment = (typeof COMPARTMENTS)[number];

export const ITEM_KINDS = [
  "idea",
  "task",
  "project",
  "note",
  "content_draft",
] as const;

export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = [
  "inbox",
  "active",
  "waiting",
  "done",
  "archived",
] as const;

export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type NetworkPolicy =
  | "OFFLINE_ONLY"
  | "LOCAL_DEFAULT"
  | "HYBRID_REDACTED";

export type EgressChannel = "local_offline" | "cloud_mcp";

export type AuditDecision =
  | "ALLOW_LOCAL"
  | "ALLOW_CLOUD_REDACTED"
  | "BLOCK_OFFLINE_ONLY"
  | "BLOCK_AIR_GAP"
  | "BLOCK_CLOUD_CONSENT_REQUIRED";

export interface CompartmentMetadata {
  readonly id: Compartment;
  readonly label: string;
  readonly description: string;
  readonly defaultPolicy: NetworkPolicy;
  readonly allowCloudOverride: boolean;
}

export interface VaultItem {
  readonly id: string;
  readonly compartment: Compartment;
  readonly kind: ItemKind;
  readonly status: ItemStatus;
  readonly priority: Priority;
  readonly title: string;
  readonly content: string;
  readonly tags: readonly string[];
  readonly dueDate: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateItemInput {
  readonly compartment: Compartment;
  readonly kind: ItemKind;
  readonly title: string;
  readonly content: string;
  readonly status?: ItemStatus | undefined;
  readonly priority?: Priority | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly dueDate?: string | null | undefined;
}

export interface UpdateItemInput {
  readonly id: string;
  readonly status?: ItemStatus | undefined;
  readonly priority?: Priority | undefined;
  readonly title?: string | undefined;
  readonly content?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly dueDate?: string | null | undefined;
}

export interface AuditEntry {
  readonly id: number;
  readonly timestamp: string;
  readonly action: string;
  readonly compartment: Compartment | "system";
  readonly channel: EgressChannel;
  readonly decision: AuditDecision;
  readonly redactionCount: number;
  readonly details: string;
}

export interface GatewaySettings {
  readonly airGapMode: boolean;
  readonly allowCloudDesign: boolean;
}

export interface RedactionReport {
  readonly sanitized: string;
  readonly redactionCount: number;
  readonly categories: readonly string[];
}

export interface PolicyEvaluation {
  readonly allowed: boolean;
  readonly requiresRedaction: boolean;
  readonly decision: AuditDecision;
  readonly reason: string;
}

export interface GatewayResult<T> {
  readonly ok: boolean;
  readonly decision: AuditDecision;
  readonly message: string;
  readonly redactionCount: number;
  readonly data?: T | undefined;
}

export const FOCUS_STATUSES = ["active", "completed", "abandoned"] as const;
export type FocusStatus = (typeof FOCUS_STATUSES)[number];

export interface FocusSprint {
  readonly id: string;
  readonly compartment: Compartment;
  readonly itemId: string | null;
  readonly missionTitle: string;
  readonly microStep: string;
  readonly minutesPlanned: number;
  readonly minutesCompleted: number;
  readonly status: FocusStatus;
  readonly blockerNote: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export const OPPORTUNITY_STAGES = [
  "lead",
  "proposal_sent",
  "negotiating",
  "won",
  "lost",
] as const;

export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

export interface RevenueOpportunity {
  readonly id: string;
  readonly compartment: Compartment;
  readonly clientLabel: string;
  readonly description: string;
  readonly valueBrl: number;
  readonly estimatedHours: number;
  readonly stage: OpportunityStage;
  readonly nextFollowupAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateOpportunityInput {
  readonly compartment: Compartment;
  readonly clientLabel: string;
  readonly description: string;
  readonly valueBrl: number;
  readonly estimatedHours?: number | undefined;
  readonly stage?: OpportunityStage | undefined;
  readonly nextFollowupAt?: string | null | undefined;
}
