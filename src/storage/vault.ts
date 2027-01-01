import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { VaultCipher } from "../crypto/cipher.js";
import type {
  AuditDecision,
  AuditEntry,
  Compartment,
  CreateItemInput,
  CreateOpportunityInput,
  EgressChannel,
  FocusSprint,
  FocusStatus,
  GatewaySettings,
  ItemKind,
  ItemStatus,
  OpportunityStage,
  Priority,
  RevenueOpportunity,
  UpdateItemInput,
  VaultItem,
} from "../types.js";
import { COMPARTMENTS } from "../types.js";

interface ItemRow {
  readonly id: string;
  readonly compartment: Compartment;
  readonly kind: ItemKind;
  readonly status: ItemStatus;
  readonly priority: Priority;
  readonly title_enc: string;
  readonly content_enc: string;
  readonly tags_enc: string;
  readonly due_date: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface AuditRow {
  readonly id: number;
  readonly timestamp: string;
  readonly action: string;
  readonly compartment: Compartment | "system";
  readonly channel: EgressChannel;
  readonly decision: AuditDecision;
  readonly redaction_count: number;
  readonly details: string;
}

interface SettingRow {
  readonly key: string;
  readonly value: string;
}

interface TermRow {
  readonly term_enc: string;
}

interface CountRow {
  readonly compartment: Compartment;
  readonly status: ItemStatus;
  readonly total: number;
}

interface FocusSprintRow {
  readonly id: string;
  readonly compartment: Compartment;
  readonly item_id: string | null;
  readonly mission_title_enc: string;
  readonly micro_step_enc: string;
  readonly minutes_planned: number;
  readonly minutes_completed: number;
  readonly status: FocusStatus;
  readonly blocker_note_enc: string | null;
  readonly started_at: string;
  readonly ended_at: string | null;
}

interface OpportunityRow {
  readonly id: string;
  readonly compartment: Compartment;
  readonly client_label_enc: string;
  readonly description_enc: string;
  readonly value_brl_enc: string;
  readonly estimated_hours: number;
  readonly stage: OpportunityStage;
  readonly next_followup_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface GoalRow {
  readonly month_key: string;
  readonly target_brl_enc: string;
}

interface ChatMessageRow {
  readonly id: string;
  readonly sender: "user" | "jen";
  readonly text_enc: string;
  readonly delegated_enc: string;
  readonly actions_enc: string;
  readonly created_at: string;
}

export interface StoredChatMessage {
  readonly id: string;
  readonly sender: "user" | "jen";
  readonly text: string;
  readonly delegatedTo: readonly string[];
  readonly actionsTaken: readonly string[];
  readonly createdAt: string;
}

export interface ListFilter {
  readonly compartment?: Compartment | undefined;
  readonly status?: ItemStatus | undefined;
  readonly kind?: ItemKind | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
}

export interface CompartmentSummary {
  readonly compartment: Compartment;
  readonly total: number;
  readonly active: number;
  readonly inbox: number;
  readonly done: number;
}

export class JenVault {
  private readonly db: DatabaseSync;
  private readonly cipher: VaultCipher;

  public constructor(dbPath: string, cipher: VaultCipher) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.cipher = cipher;
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        compartment TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        priority TEXT NOT NULL,
        title_enc TEXT NOT NULL,
        content_enc TEXT NOT NULL,
        tags_enc TEXT NOT NULL,
        due_date TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_items_compartment_status
        ON items (compartment, status);

      CREATE TABLE IF NOT EXISTS protected_terms (
        term_hash TEXT PRIMARY KEY,
        term_enc TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        action TEXT NOT NULL,
        compartment TEXT NOT NULL,
        channel TEXT NOT NULL,
        decision TEXT NOT NULL,
        redaction_count INTEGER NOT NULL DEFAULT 0,
        details TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS focus_sprints (
        id TEXT PRIMARY KEY,
        compartment TEXT NOT NULL,
        item_id TEXT,
        mission_title_enc TEXT NOT NULL,
        micro_step_enc TEXT NOT NULL,
        minutes_planned INTEGER NOT NULL,
        minutes_completed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        blocker_note_enc TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS opportunities (
        id TEXT PRIMARY KEY,
        compartment TEXT NOT NULL,
        client_label_enc TEXT NOT NULL,
        description_enc TEXT NOT NULL,
        value_brl_enc TEXT NOT NULL,
        estimated_hours REAL NOT NULL DEFAULT 1,
        stage TEXT NOT NULL,
        next_followup_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS revenue_goals (
        month_key TEXT PRIMARY KEY,
        target_brl_enc TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        sender TEXT NOT NULL,
        text_enc TEXT NOT NULL,
        delegated_enc TEXT NOT NULL,
        actions_enc TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_messages_created
        ON chat_messages (created_at);
    `);

    const seedSetting = this.db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
    );
    seedSetting.run("air_gap_mode", "false");
    seedSetting.run("allow_cloud_design", "false");
  }

  private hydrateItem(row: ItemRow): VaultItem {
    const parsedTags: unknown = JSON.parse(this.cipher.decrypt(row.tags_enc));
    const tags = Array.isArray(parsedTags)
      ? parsedTags.filter((tag): tag is string => typeof tag === "string")
      : [];

    return {
      id: row.id,
      compartment: row.compartment,
      kind: row.kind,
      status: row.status,
      priority: row.priority,
      title: this.cipher.decrypt(row.title_enc),
      content: this.cipher.decrypt(row.content_enc),
      tags,
      dueDate: row.due_date,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public createItem(input: CreateItemInput): VaultItem {
    const now = new Date().toISOString();
    const id = randomUUID();
    const status: ItemStatus = input.status ?? "inbox";
    const priority: Priority = input.priority ?? "medium";
    const tags = [...(input.tags ?? [])];
    const dueDate = input.dueDate ?? null;

    const stmt = this.db.prepare(`
      INSERT INTO items (
        id, compartment, kind, status, priority,
        title_enc, content_enc, tags_enc,
        due_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.compartment,
      input.kind,
      status,
      priority,
      this.cipher.encrypt(input.title.trim()),
      this.cipher.encrypt(input.content.trim()),
      this.cipher.encrypt(JSON.stringify(tags)),
      dueDate,
      now,
      now
    );

    return {
      id,
      compartment: input.compartment,
      kind: input.kind,
      status,
      priority,
      title: input.title.trim(),
      content: input.content.trim(),
      tags,
      dueDate,
      createdAt: now,
      updatedAt: now,
    };
  }

  public getItemById(id: string): VaultItem | null {
    const stmt = this.db.prepare("SELECT * FROM items WHERE id = ?");
    const row = stmt.get(id) as ItemRow | undefined;
    return row ? this.hydrateItem(row) : null;
  }

  public updateItem(input: UpdateItemInput): VaultItem | null {
    const existing = this.getItemById(input.id);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    const nextStatus = input.status ?? existing.status;
    const nextPriority = input.priority ?? existing.priority;
    const nextTitle =
      input.title !== undefined ? input.title.trim() : existing.title;
    const nextContent =
      input.content !== undefined ? input.content.trim() : existing.content;
    const nextTags =
      input.tags !== undefined ? [...input.tags] : [...existing.tags];
    const nextDueDate =
      input.dueDate !== undefined ? input.dueDate : existing.dueDate;

    const stmt = this.db.prepare(`
      UPDATE items
      SET status = ?, priority = ?, title_enc = ?, content_enc = ?, tags_enc = ?, due_date = ?, updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      nextStatus,
      nextPriority,
      this.cipher.encrypt(nextTitle),
      this.cipher.encrypt(nextContent),
      this.cipher.encrypt(JSON.stringify(nextTags)),
      nextDueDate,
      updatedAt,
      input.id
    );

    return {
      ...existing,
      status: nextStatus,
      priority: nextPriority,
      title: nextTitle,
      content: nextContent,
      tags: nextTags,
      dueDate: nextDueDate,
      updatedAt,
    };
  }

  public deleteItem(id: string): boolean {
    const stmt = this.db.prepare("DELETE FROM items WHERE id = ?");
    const result = stmt.run(id);
    return Number(result.changes ?? 0) > 0;
  }

  public listItems(filter: ListFilter = {}): readonly VaultItem[] {
    const clauses: string[] = [];
    const params: string[] = [];

    if (filter.compartment) {
      clauses.push("compartment = ?");
      params.push(filter.compartment);
    }
    if (filter.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.kind) {
      clauses.push("kind = ?");
      params.push(filter.kind);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const stmt = this.db.prepare(
      `SELECT * FROM items ${where} ORDER BY updated_at DESC`
    );
    const rows = stmt.all(...params) as unknown as ItemRow[];

    let items = rows.map((row) => this.hydrateItem(row));

    if (filter.query && filter.query.trim().length > 0) {
      const needle = filter.query.trim().toLowerCase();
      items = items.filter((item) => {
        const haystack = [item.title, item.content, item.tags.join(" ")]
          .join(" ")
          .toLowerCase();
        return haystack.includes(needle);
      });
    }

    const limit = filter.limit ?? 50;
    return items.slice(0, Math.max(1, limit));
  }

  public addProtectedTerm(term: string): boolean {
    const normalized = term.trim();
    if (normalized.length < 2) {
      return false;
    }

    const hash = createHash("sha256")
      .update(normalized.toLowerCase())
      .digest("hex");
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO protected_terms (term_hash, term_enc, created_at)
      VALUES (?, ?, ?)
    `);
    const result = stmt.run(
      hash,
      this.cipher.encrypt(normalized),
      new Date().toISOString()
    );
    return Number(result.changes) > 0;
  }

  public listProtectedTerms(): readonly string[] {
    const stmt = this.db.prepare(
      "SELECT term_enc FROM protected_terms ORDER BY created_at ASC"
    );
    const rows = stmt.all() as unknown as TermRow[];
    return rows.map((row) => this.cipher.decrypt(row.term_enc));
  }

  public getSettings(): GatewaySettings {
    const stmt = this.db.prepare("SELECT key, value FROM settings");
    const rows = stmt.all() as unknown as SettingRow[];
    const map = new Map<string, string>(rows.map((r) => [r.key, r.value]));

    return {
      airGapMode: map.get("air_gap_mode") === "true",
      allowCloudDesign: map.get("allow_cloud_design") === "true",
    };
  }

  public setSetting(
    key: "air_gap_mode" | "allow_cloud_design",
    enabled: boolean
  ): void {
    const stmt = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    );
    stmt.run(key, enabled ? "true" : "false");
  }

  public getRawSetting(key: string): string | null {
    const stmt = this.db.prepare("SELECT value FROM settings WHERE key = ?");
    const row = stmt.get(key) as unknown as { value?: string } | undefined;
    return typeof row?.value === "string" ? row.value : null;
  }

  public setRawSetting(key: string, value: string): void {
    const stmt = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    );
    stmt.run(key, value);
  }

  public deleteRawSetting(key: string): void {
    const stmt = this.db.prepare("DELETE FROM settings WHERE key = ?");
    stmt.run(key);
  }

  public setEncryptedSecret(key: string, plaintext: string): void {
    const trimmed = plaintext.trim();
    if (!trimmed) {
      this.deleteRawSetting(key);
      return;
    }
    this.setRawSetting(key, this.cipher.encrypt(trimmed));
  }

  public getEncryptedSecret(key: string): string | null {
    const enc = this.getRawSetting(key);
    if (!enc) return null;
    try {
      return this.cipher.decrypt(enc);
    } catch {
      return null;
    }
  }

  public appendAudit(entry: Omit<AuditEntry, "id" | "timestamp">): AuditEntry {
    const timestamp = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO audit_log (
        timestamp, action, compartment, channel, decision, redaction_count, details
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      timestamp,
      entry.action,
      entry.compartment,
      entry.channel,
      entry.decision,
      entry.redactionCount,
      entry.details
    );

    return {
      id: Number(result.lastInsertRowid),
      timestamp,
      ...entry,
    };
  }

  public listAudit(limit = 30): readonly AuditEntry[] {
    const stmt = this.db.prepare(
      "SELECT * FROM audit_log ORDER BY id DESC LIMIT ?"
    );
    const rows = stmt.all(Math.max(1, limit)) as unknown as AuditRow[];

    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      action: row.action,
      compartment: row.compartment,
      channel: row.channel,
      decision: row.decision,
      redactionCount: row.redaction_count,
      details: row.details,
    }));
  }

  public getCompartmentSummaries(): readonly CompartmentSummary[] {
    const stmt = this.db.prepare(`
      SELECT compartment, status, COUNT(*) as total
      FROM items
      GROUP BY compartment, status
    `);
    const rows = stmt.all() as unknown as CountRow[];

    return COMPARTMENTS.map((compartment) => {
      const matching = rows.filter((r) => r.compartment === compartment);
      const countFor = (status: ItemStatus): number =>
        matching.find((r) => r.status === status)?.total ?? 0;

      const total = matching.reduce((acc, r) => acc + r.total, 0);
      return {
        compartment,
        total,
        active: countFor("active"),
        inbox: countFor("inbox"),
        done: countFor("done"),
      };
    });
  }

  private hydrateSprint(row: FocusSprintRow): FocusSprint {
    return {
      id: row.id,
      compartment: row.compartment,
      itemId: row.item_id,
      missionTitle: this.cipher.decrypt(row.mission_title_enc),
      microStep: this.cipher.decrypt(row.micro_step_enc),
      minutesPlanned: row.minutes_planned,
      minutesCompleted: row.minutes_completed,
      status: row.status,
      blockerNote: row.blocker_note_enc
        ? this.cipher.decrypt(row.blocker_note_enc)
        : null,
      startedAt: row.started_at,
      endedAt: row.ended_at,
    };
  }

  public createFocusSprint(input: {
    readonly compartment: Compartment;
    readonly itemId?: string | null | undefined;
    readonly missionTitle: string;
    readonly microStep: string;
    readonly minutesPlanned: number;
    readonly startedAt?: string | undefined;
  }): FocusSprint {
    const id = randomUUID();
    const startedAt = input.startedAt ?? new Date().toISOString();
    const itemId = input.itemId ?? null;
    const stmt = this.db.prepare(`
      INSERT INTO focus_sprints (
        id, compartment, item_id, mission_title_enc, micro_step_enc,
        minutes_planned, minutes_completed, status, blocker_note_enc, started_at, ended_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'active', NULL, ?, NULL)
    `);
    stmt.run(
      id,
      input.compartment,
      itemId,
      this.cipher.encrypt(input.missionTitle.trim()),
      this.cipher.encrypt(input.microStep.trim()),
      input.minutesPlanned,
      startedAt
    );

    return {
      id,
      compartment: input.compartment,
      itemId,
      missionTitle: input.missionTitle.trim(),
      microStep: input.microStep.trim(),
      minutesPlanned: input.minutesPlanned,
      minutesCompleted: 0,
      status: "active",
      blockerNote: null,
      startedAt,
      endedAt: null,
    };
  }

  public getFocusSprintById(id: string): FocusSprint | null {
    const stmt = this.db.prepare("SELECT * FROM focus_sprints WHERE id = ?");
    const row = stmt.get(id) as FocusSprintRow | undefined;
    return row ? this.hydrateSprint(row) : null;
  }

  public finishFocusSprint(input: {
    readonly id: string;
    readonly status: Exclude<FocusStatus, "active">;
    readonly minutesCompleted: number;
    readonly blockerNote?: string | null | undefined;
    readonly endedAt?: string | undefined;
  }): FocusSprint | null {
    const existing = this.getFocusSprintById(input.id);
    if (!existing) {
      return null;
    }
    const endedAt = input.endedAt ?? new Date().toISOString();
    const blockerEnc =
      input.blockerNote && input.blockerNote.trim().length > 0
        ? this.cipher.encrypt(input.blockerNote.trim())
        : null;

    const stmt = this.db.prepare(`
      UPDATE focus_sprints
      SET status = ?, minutes_completed = ?, blocker_note_enc = ?, ended_at = ?
      WHERE id = ?
    `);
    stmt.run(
      input.status,
      Math.max(0, input.minutesCompleted),
      blockerEnc,
      endedAt,
      input.id
    );

    return {
      ...existing,
      status: input.status,
      minutesCompleted: Math.max(0, input.minutesCompleted),
      blockerNote:
        input.blockerNote && input.blockerNote.trim().length > 0
          ? input.blockerNote.trim()
          : null,
      endedAt,
    };
  }

  public listFocusSprints(limit = 100): readonly FocusSprint[] {
    const stmt = this.db.prepare(
      "SELECT * FROM focus_sprints ORDER BY started_at DESC LIMIT ?"
    );
    const rows = stmt.all(Math.max(1, limit)) as unknown as FocusSprintRow[];
    return rows.map((row) => this.hydrateSprint(row));
  }

  private hydrateOpportunity(row: OpportunityRow): RevenueOpportunity {
    const rawValue = Number.parseFloat(this.cipher.decrypt(row.value_brl_enc));
    return {
      id: row.id,
      compartment: row.compartment,
      clientLabel: this.cipher.decrypt(row.client_label_enc),
      description: this.cipher.decrypt(row.description_enc),
      valueBrl: Number.isFinite(rawValue) ? rawValue : 0,
      estimatedHours: row.estimated_hours,
      stage: row.stage,
      nextFollowupAt: row.next_followup_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public createOpportunity(input: CreateOpportunityInput): RevenueOpportunity {
    const id = randomUUID();
    const now = new Date().toISOString();
    const stage: OpportunityStage = input.stage ?? "lead";
    const estimatedHours = Math.max(0.5, input.estimatedHours ?? 1);
    const nextFollowupAt = input.nextFollowupAt ?? null;

    const stmt = this.db.prepare(`
      INSERT INTO opportunities (
        id, compartment, client_label_enc, description_enc, value_brl_enc,
        estimated_hours, stage, next_followup_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.compartment,
      this.cipher.encrypt(input.clientLabel.trim()),
      this.cipher.encrypt(input.description.trim()),
      this.cipher.encrypt(String(input.valueBrl)),
      estimatedHours,
      stage,
      nextFollowupAt,
      now,
      now
    );

    return {
      id,
      compartment: input.compartment,
      clientLabel: input.clientLabel.trim(),
      description: input.description.trim(),
      valueBrl: input.valueBrl,
      estimatedHours,
      stage,
      nextFollowupAt,
      createdAt: now,
      updatedAt: now,
    };
  }

  public getOpportunityById(id: string): RevenueOpportunity | null {
    const stmt = this.db.prepare("SELECT * FROM opportunities WHERE id = ?");
    const row = stmt.get(id) as OpportunityRow | undefined;
    return row ? this.hydrateOpportunity(row) : null;
  }

  public updateOpportunity(input: {
    readonly id: string;
    readonly stage?: OpportunityStage | undefined;
    readonly valueBrl?: number | undefined;
    readonly estimatedHours?: number | undefined;
    readonly nextFollowupAt?: string | null | undefined;
  }): RevenueOpportunity | null {
    const existing = this.getOpportunityById(input.id);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    const nextStage = input.stage ?? existing.stage;
    const nextValue = input.valueBrl ?? existing.valueBrl;
    const nextHours =
      input.estimatedHours !== undefined
        ? Math.max(0.5, input.estimatedHours)
        : existing.estimatedHours;
    const nextFollowup =
      input.nextFollowupAt !== undefined
        ? input.nextFollowupAt
        : existing.nextFollowupAt;

    const stmt = this.db.prepare(`
      UPDATE opportunities
      SET stage = ?, value_brl_enc = ?, estimated_hours = ?, next_followup_at = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      nextStage,
      this.cipher.encrypt(String(nextValue)),
      nextHours,
      nextFollowup,
      updatedAt,
      input.id
    );

    return {
      ...existing,
      stage: nextStage,
      valueBrl: nextValue,
      estimatedHours: nextHours,
      nextFollowupAt: nextFollowup,
      updatedAt,
    };
  }

  public listOpportunities(compartment?: Compartment): readonly RevenueOpportunity[] {
    const stmt = compartment
      ? this.db.prepare(
          "SELECT * FROM opportunities WHERE compartment = ? ORDER BY updated_at DESC"
        )
      : this.db.prepare("SELECT * FROM opportunities ORDER BY updated_at DESC");
    const rows = (
      compartment ? stmt.all(compartment) : stmt.all()
    ) as unknown as OpportunityRow[];
    return rows.map((row) => this.hydrateOpportunity(row));
  }

  public setMonthlyGoal(monthKey: string, targetBrl: number): void {
    const stmt = this.db.prepare(`
      INSERT INTO revenue_goals (month_key, target_brl_enc, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(month_key) DO UPDATE SET
        target_brl_enc = excluded.target_brl_enc,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      monthKey,
      this.cipher.encrypt(String(Math.max(0, targetBrl))),
      new Date().toISOString()
    );
  }

  public getMonthlyGoal(monthKey: string): number | null {
    const stmt = this.db.prepare(
      "SELECT month_key, target_brl_enc FROM revenue_goals WHERE month_key = ?"
    );
    const row = stmt.get(monthKey) as GoalRow | undefined;
    if (!row) {
      return null;
    }
    const parsed = Number.parseFloat(this.cipher.decrypt(row.target_brl_enc));
    return Number.isFinite(parsed) ? parsed : null;
  }

  public appendChatMessage(input: {
    readonly sender: "user" | "jen";
    readonly text: string;
    readonly delegatedTo?: readonly string[] | undefined;
    readonly actionsTaken?: readonly string[] | undefined;
  }): StoredChatMessage {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const delegatedTo = [...(input.delegatedTo ?? [])];
    const actionsTaken = [...(input.actionsTaken ?? [])];
    const stmt = this.db.prepare(`
      INSERT INTO chat_messages (id, sender, text_enc, delegated_enc, actions_enc, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.sender,
      this.cipher.encrypt(input.text),
      this.cipher.encrypt(JSON.stringify(delegatedTo)),
      this.cipher.encrypt(JSON.stringify(actionsTaken)),
      createdAt
    );

    return {
      id,
      sender: input.sender,
      text: input.text,
      delegatedTo,
      actionsTaken,
      createdAt,
    };
  }

  public listChatMessages(limit = 60): readonly StoredChatMessage[] {
    const stmt = this.db.prepare(`
      SELECT * FROM (
        SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT ?
      ) ORDER BY created_at ASC
    `);
    const rows = stmt.all(Math.max(1, limit)) as unknown as ChatMessageRow[];
    return rows.map((row) => {
      let delegatedTo: string[] = [];
      let actionsTaken: string[] = [];
      try {
        const parsed = JSON.parse(this.cipher.decrypt(row.delegated_enc));
        if (Array.isArray(parsed)) delegatedTo = parsed.map(String);
      } catch {
        delegatedTo = [];
      }
      try {
        const parsed = JSON.parse(this.cipher.decrypt(row.actions_enc));
        if (Array.isArray(parsed)) actionsTaken = parsed.map(String);
      } catch {
        actionsTaken = [];
      }
      return {
        id: row.id,
        sender: row.sender === "user" ? "user" : "jen",
        text: this.cipher.decrypt(row.text_enc),
        delegatedTo,
        actionsTaken,
        createdAt: row.created_at,
      };
    });
  }

  public clearChatMessages(): void {
    this.db.prepare("DELETE FROM chat_messages").run();
  }

  public close(): void {
    this.db.close();
  }
}
