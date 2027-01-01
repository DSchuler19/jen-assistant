import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { WindowShield, ActiveWindowInfo } from "../privacy/window-shield.js";

export type AutomationDomain = "browser" | "desktop" | "screen";
export type ActionRiskLevel = "low" | "medium" | "high";
export type PermissionMode = "fluid" | "strict" | "session" | "tutor";
export type PendingActionStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "aborted"
  | "blocked";

export interface AutomationActionRequest {
  readonly domain: AutomationDomain;
  readonly actionName: string;
  readonly summary: string;
  readonly target: string;
  readonly riskLevel: ActionRiskLevel;
  readonly source: "voice" | "chat" | "api" | "mcp";
  readonly channel: "local_offline" | "cloud_mcp";
  readonly payload?: Record<string, unknown> | undefined;
  readonly url?: string | undefined;
  readonly windowOverride?: ActiveWindowInfo | null | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface PendingAutomationAction {
  readonly id: string;
  readonly domain: AutomationDomain;
  readonly actionName: string;
  readonly summary: string;
  readonly target: string;
  readonly riskLevel: ActionRiskLevel;
  readonly source: "voice" | "chat" | "api" | "mcp";
  readonly status: PendingActionStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly decidedAt?: string | undefined;
  readonly decisionReason?: string | undefined;
  readonly payload?: Record<string, unknown> | undefined;
}

export interface SessionGrant {
  readonly id: string;
  readonly domain: AutomationDomain;
  readonly scopePattern: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface ActionGateEvent {
  readonly type:
    | "action_pending"
    | "action_decided"
    | "automation_aborted"
    | "session_grant_updated"
    | "mode_changed";
  readonly action?: PendingAutomationAction | undefined;
  readonly reason?: string | undefined;
  readonly mode?: PermissionMode | undefined;
  readonly ts: number;
}

export interface ActionGateDecision {
  readonly approved: boolean;
  readonly status: PendingActionStatus;
  readonly actionId: string;
  readonly reason: string;
  readonly autoApprovedBy?: "low_risk" | "session_grant" | undefined;
}

interface WaiterEntry {
  action: PendingAutomationAction;
  resolve: (decision: ActionGateDecision) => void;
  timer: NodeJS.Timeout;
}

export class ActionGate {
  private readonly shield: WindowShield;
  private readonly auditPath: string;
  private readonly defaultTimeoutMs: number;
  private permissionMode: PermissionMode = "strict";
  private readonly waiters = new Map<string, WaiterEntry>();
  private readonly recentActions: PendingAutomationAction[] = [];
  private readonly sessionGrants: SessionGrant[] = [];
  private readonly listeners = new Set<(event: ActionGateEvent) => void>();
  private readonly abortHooks = new Set<(reason: string) => void | Promise<void>>();
  private abortedAt: number | null = null;

  constructor(
    shield: WindowShield,
    options: {
      readonly auditPath?: string | undefined;
      readonly defaultTimeoutMs?: number | undefined;
    } = {}
  ) {
    this.shield = shield;
    this.auditPath =
      options.auditPath ?? join(process.cwd(), "data", "automation-audit.jsonl");
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 45_000;
  }

  public onEvent(listener: (event: ActionGateEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public registerAbortHook(hook: (reason: string) => void | Promise<void>): () => void {
    this.abortHooks.add(hook);
    return () => {
      this.abortHooks.delete(hook);
    };
  }

  private emit(event: ActionGateEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // never crash gate on listener error
      }
    }
  }

  private writeAudit(entry: Record<string, unknown>): void {
    try {
      const dir = dirname(this.auditPath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      appendFileSync(
        this.auditPath,
        `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`,
        "utf-8"
      );
    } catch {
      // best-effort local audit
    }
  }

  public getPermissionMode(): PermissionMode {
    return this.permissionMode;
  }

  public setPermissionMode(mode: PermissionMode): void {
    this.permissionMode = mode;
    this.writeAudit({ event: "mode_changed", mode });
    this.emit({ type: "mode_changed", mode, ts: Date.now() });
  }

  public grantSession(input: {
    readonly domain: AutomationDomain;
    readonly scopePattern?: string | undefined;
    readonly durationMinutes?: number | undefined;
  }): SessionGrant {
    const minutes = Math.max(1, Math.min(input.durationMinutes ?? 10, 60));
    const now = Date.now();
    const grant: SessionGrant = {
      id: randomUUID(),
      domain: input.domain,
      scopePattern: (input.scopePattern ?? "*").trim() || "*",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + minutes * 60_000).toISOString(),
    };
    this.sessionGrants.push(grant);
    this.writeAudit({ event: "session_grant_created", grant });
    this.emit({ type: "session_grant_updated", ts: Date.now() });
    return grant;
  }

  public clearSessionGrants(): void {
    this.sessionGrants.length = 0;
    this.writeAudit({ event: "session_grants_cleared" });
    this.emit({ type: "session_grant_updated", ts: Date.now() });
  }

  private findActiveSessionGrant(domain: AutomationDomain, target: string): SessionGrant | null {
    const now = Date.now();
    const active = this.sessionGrants.filter((g) => Date.parse(g.expiresAt) > now);
    this.sessionGrants.length = 0;
    this.sessionGrants.push(...active);

    for (const grant of active) {
      if (grant.domain !== domain) continue;
      if (grant.scopePattern === "*") return grant;
      if (target.toLowerCase().includes(grant.scopePattern.toLowerCase())) {
        return grant;
      }
    }
    return null;
  }

  public getStatus(): {
    readonly permissionMode: PermissionMode;
    readonly pendingCount: number;
    readonly pending: readonly PendingAutomationAction[];
    readonly activeGrants: readonly SessionGrant[];
    readonly recent: readonly PendingAutomationAction[];
    readonly lastAbortedAt: number | null;
  } {
    const now = Date.now();
    const activeGrants = this.sessionGrants.filter((g) => Date.parse(g.expiresAt) > now);
    const pending = Array.from(this.waiters.values()).map((w) => w.action);
    return {
      permissionMode: this.permissionMode,
      pendingCount: pending.length,
      pending,
      activeGrants,
      recent: this.recentActions.slice(-20).reverse(),
      lastAbortedAt: this.abortedAt,
    };
  }

  private recordRecent(action: PendingAutomationAction): void {
    this.recentActions.push(action);
    if (this.recentActions.length > 50) {
      this.recentActions.splice(0, this.recentActions.length - 50);
    }
  }

  public async requestAuthorization(
    req: AutomationActionRequest
  ): Promise<ActionGateDecision> {
    const shieldDecision = this.shield.evaluate({
      channel: req.channel,
      window: req.windowOverride,
      url: req.url,
      targetText: `${req.target} ${req.summary}`,
    });

    const id = randomUUID();
    const now = Date.now();

    if (!shieldDecision.allowed) {
      const blocked: PendingAutomationAction = {
        id,
        domain: req.domain,
        actionName: req.actionName,
        summary: req.summary,
        target: req.target,
        riskLevel: req.riskLevel,
        source: req.source,
        status: "blocked",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now).toISOString(),
        decidedAt: new Date(now).toISOString(),
        decisionReason: shieldDecision.reason,
        payload: req.payload,
      };
      this.recordRecent(blocked);
      this.writeAudit({ event: "action_blocked", action: blocked, code: shieldDecision.code });
      this.emit({ type: "action_decided", action: blocked, reason: shieldDecision.reason, ts: now });
      return {
        approved: false,
        status: "blocked",
        actionId: id,
        reason: shieldDecision.reason,
      };
    }

    // Low-risk read/inspect actions in non-sensitive contexts can proceed automatically
    if (req.riskLevel === "low") {
      const approved: PendingAutomationAction = {
        id,
        domain: req.domain,
        actionName: req.actionName,
        summary: req.summary,
        target: req.target,
        riskLevel: req.riskLevel,
        source: req.source,
        status: "approved",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now).toISOString(),
        decidedAt: new Date(now).toISOString(),
        decisionReason: "Ação de baixo risco (leitura/inspeção) liberada automaticamente.",
        payload: req.payload,
      };
      this.recordRecent(approved);
      this.writeAudit({ event: "action_auto_approved_low", action: approved });
      return {
        approved: true,
        status: "approved",
        actionId: id,
        reason: approved.decisionReason ?? "Aprovado.",
        autoApprovedBy: "low_risk",
      };
    }

    // In fluid mode, medium-risk everyday actions (clicks, typing, navigation) execute directly.
    // High-risk actions ALWAYS require explicit human confirmation.
    if (req.riskLevel === "medium" && this.permissionMode === "fluid") {
      const approved: PendingAutomationAction = {
        id,
        domain: req.domain,
        actionName: req.actionName,
        summary: req.summary,
        target: req.target,
        riskLevel: req.riskLevel,
        source: req.source,
        status: "approved",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now).toISOString(),
        decidedAt: new Date(now).toISOString(),
        decisionReason: "Autorizado automaticamente no Modo Fluido (apenas risco ALTO pede confirmação).",
        payload: req.payload,
      };
      this.recordRecent(approved);
      this.writeAudit({ event: "action_auto_approved_fluid", action: approved });
      return {
        approved: true,
        status: "approved",
        actionId: id,
        reason: approved.decisionReason ?? "Autorizado no Modo Fluido.",
        autoApprovedBy: "session_grant",
      };
    }

    // Medium-risk actions may be auto-approved ONLY if permissionMode === "session" AND active grant matches.
    // High-risk actions ALWAYS require explicit human confirmation.
    if (req.riskLevel === "medium" && this.permissionMode === "session") {
      const grant = this.findActiveSessionGrant(req.domain, req.target);
      if (grant) {
        const approved: PendingAutomationAction = {
          id,
          domain: req.domain,
          actionName: req.actionName,
          summary: req.summary,
          target: req.target,
          riskLevel: req.riskLevel,
          source: req.source,
          status: "approved",
          createdAt: new Date(now).toISOString(),
          expiresAt: new Date(now).toISOString(),
          decidedAt: new Date(now).toISOString(),
          decisionReason: `Autorizado por sessão ativa (${grant.scopePattern}).`,
          payload: req.payload,
        };
        this.recordRecent(approved);
        this.writeAudit({ event: "action_auto_approved_session", action: approved, grantId: grant.id });
        this.emit({ type: "action_decided", action: approved, ts: now });
        return {
          approved: true,
          status: "approved",
          actionId: id,
          reason: approved.decisionReason ?? "Autorizado por sessão.",
          autoApprovedBy: "session_grant",
        };
      }
    }

    const timeoutMs = req.timeoutMs ?? this.defaultTimeoutMs;
    const pending: PendingAutomationAction = {
      id,
      domain: req.domain,
      actionName: req.actionName,
      summary: req.summary,
      target: req.target,
      riskLevel: req.riskLevel,
      source: req.source,
      status: "pending",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + timeoutMs).toISOString(),
      payload: req.payload,
    };

    this.writeAudit({ event: "action_pending", action: pending });

    return await new Promise<ActionGateDecision>((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.waiters.get(id);
        if (!entry) return;
        this.waiters.delete(id);
        const expired: PendingAutomationAction = {
          ...entry.action,
          status: "expired",
          decidedAt: new Date().toISOString(),
          decisionReason: "Tempo limite de confirmação expirado sem aprovação do usuário.",
        };
        this.recordRecent(expired);
        this.writeAudit({ event: "action_expired", action: expired });
        this.emit({ type: "action_decided", action: expired, reason: expired.decisionReason, ts: Date.now() });
        entry.resolve({
          approved: false,
          status: "expired",
          actionId: id,
          reason: expired.decisionReason ?? "Expirado.",
        });
      }, timeoutMs);

      this.waiters.set(id, { action: pending, resolve, timer });
      this.emit({ type: "action_pending", action: pending, ts: now });
    });
  }

  public approve(actionId: string, reason = "Aprovado pelo usuário."): PendingAutomationAction | null {
    const entry = this.waiters.get(actionId);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.waiters.delete(actionId);
    const decided: PendingAutomationAction = {
      ...entry.action,
      status: "approved",
      decidedAt: new Date().toISOString(),
      decisionReason: reason,
    };
    this.recordRecent(decided);
    this.writeAudit({ event: "action_approved", action: decided });
    this.emit({ type: "action_decided", action: decided, reason, ts: Date.now() });
    entry.resolve({
      approved: true,
      status: "approved",
      actionId,
      reason,
    });
    return decided;
  }

  public approveLatestPending(reason = "Aprovado pelo usuário."): PendingAutomationAction | null {
    const all = Array.from(this.waiters.values());
    if (all.length === 0) return null;
    const latest = all[all.length - 1];
    return latest ? this.approve(latest.action.id, reason) : null;
  }

  public reject(actionId: string, reason = "Recusado pelo usuário."): PendingAutomationAction | null {
    const entry = this.waiters.get(actionId);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.waiters.delete(actionId);
    const decided: PendingAutomationAction = {
      ...entry.action,
      status: "rejected",
      decidedAt: new Date().toISOString(),
      decisionReason: reason,
    };
    this.recordRecent(decided);
    this.writeAudit({ event: "action_rejected", action: decided });
    this.emit({ type: "action_decided", action: decided, reason, ts: Date.now() });
    entry.resolve({
      approved: false,
      status: "rejected",
      actionId,
      reason,
    });
    return decided;
  }

  public async abortAll(reason = "Kill-switch acionado pelo usuário."): Promise<{
    readonly abortedCount: number;
    readonly reason: string;
  }> {
    const now = Date.now();
    this.abortedAt = now;
    this.clearSessionGrants();

    let abortedCount = 0;
    for (const [id, entry] of this.waiters.entries()) {
      clearTimeout(entry.timer);
      this.waiters.delete(id);
      const aborted: PendingAutomationAction = {
        ...entry.action,
        status: "aborted",
        decidedAt: new Date(now).toISOString(),
        decisionReason: reason,
      };
      this.recordRecent(aborted);
      this.writeAudit({ event: "action_aborted", action: aborted });
      this.emit({ type: "action_decided", action: aborted, reason, ts: now });
      entry.resolve({
        approved: false,
        status: "aborted",
        actionId: id,
        reason,
      });
      abortedCount += 1;
    }

    for (const hook of this.abortHooks) {
      try {
        await hook(reason);
      } catch {
        // continue running remaining abort hooks
      }
    }

    this.writeAudit({ event: "automation_aborted", abortedCount, reason });
    this.emit({ type: "automation_aborted", reason, ts: now });
    return { abortedCount, reason };
  }
}
