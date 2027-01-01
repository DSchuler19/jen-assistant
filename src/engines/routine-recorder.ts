import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export interface RoutineStep {
  readonly domain: "browser" | "desktop";
  readonly action: string;
  readonly params: Record<string, unknown>;
  readonly summary: string;
  readonly recordedAt: string;
}

export interface AutomationRoutine {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly steps: readonly RoutineStep[];
}

export interface RoutineReplayResult {
  readonly ok: boolean;
  readonly routineId: string;
  readonly routineName: string;
  readonly totalSteps: number;
  readonly completedSteps: number;
  readonly stoppedAtStep?: number | undefined;
  readonly message: string;
}

export type RoutineStepExecutor = (
  step: RoutineStep
) => Promise<{ readonly ok: boolean; readonly message?: string | undefined }>;

export class RoutineRecorder {
  private readonly storePath: string;
  private routines: AutomationRoutine[] = [];
  private activeRecording: {
    name: string;
    startedAt: string;
    steps: RoutineStep[];
  } | null = null;
  private aborted = false;

  constructor(options: { readonly storePath?: string | undefined } = {}) {
    this.storePath =
      options.storePath ?? join(process.cwd(), "data", "automation-routines.json");
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.storePath)) return;
      const raw = readFileSync(this.storePath, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        this.routines = parsed as AutomationRoutine[];
      }
    } catch {
      this.routines = [];
    }
  }

  private save(): void {
    try {
      const dir = dirname(this.storePath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      writeFileSync(this.storePath, JSON.stringify(this.routines, null, 2), "utf-8");
    } catch {
      // best-effort persistence
    }
  }

  public getStatus(): {
    readonly recording: boolean;
    readonly recordingName: string | null;
    readonly recordedStepsCount: number;
    readonly routines: readonly AutomationRoutine[];
  } {
    return {
      recording: this.activeRecording !== null,
      recordingName: this.activeRecording?.name ?? null,
      recordedStepsCount: this.activeRecording?.steps.length ?? 0,
      routines: this.routines,
    };
  }

  public listRoutines(): readonly AutomationRoutine[] {
    return this.routines;
  }

  public startRecording(name: string): {
    readonly recording: boolean;
    readonly name: string;
  } {
    const cleanName = name.trim() || `Rotina ${new Date().toLocaleTimeString("pt-BR")}`;
    this.activeRecording = {
      name: cleanName,
      startedAt: new Date().toISOString(),
      steps: [],
    };
    return { recording: true, name: cleanName };
  }

  public recordStep(step: Omit<RoutineStep, "recordedAt">): void {
    if (!this.activeRecording) return;
    this.activeRecording.steps.push({
      ...step,
      recordedAt: new Date().toISOString(),
    });
  }

  public stopRecording(): AutomationRoutine | null {
    if (!this.activeRecording) return null;
    const rec = this.activeRecording;
    this.activeRecording = null;
    if (rec.steps.length === 0) {
      return null;
    }
    const now = new Date().toISOString();
    const routine: AutomationRoutine = {
      id: randomUUID(),
      name: rec.name,
      createdAt: rec.startedAt,
      updatedAt: now,
      steps: rec.steps,
    };
    this.routines.unshift(routine);
    this.save();
    return routine;
  }

  public deleteRoutine(id: string): boolean {
    const before = this.routines.length;
    this.routines = this.routines.filter((r) => r.id !== id);
    if (this.routines.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  public abortReplay(): void {
    this.aborted = true;
  }

  public findRoutine(idOrName: string): AutomationRoutine | null {
    const q = idOrName.trim().toLowerCase();
    if (!q) return null;
    return (
      this.routines.find((r) => r.id.toLowerCase() === q) ??
      this.routines.find((r) => r.name.toLowerCase().includes(q)) ??
      null
    );
  }

  public async replayRoutine(
    idOrName: string,
    executor: RoutineStepExecutor
  ): Promise<RoutineReplayResult> {
    const routine = this.findRoutine(idOrName);
    if (!routine) {
      return {
        ok: false,
        routineId: "",
        routineName: idOrName,
        totalSteps: 0,
        completedSteps: 0,
        message: `Rotina "${idOrName}" não encontrada.`,
      };
    }

    this.aborted = false;
    let completed = 0;

    for (let i = 0; i < routine.steps.length; i += 1) {
      if (this.aborted) {
        return {
          ok: false,
          routineId: routine.id,
          routineName: routine.name,
          totalSteps: routine.steps.length,
          completedSteps: completed,
          stoppedAtStep: i + 1,
          message: `Replay interrompido pelo kill-switch no passo ${i + 1}.`,
        };
      }

      const step = routine.steps[i]!;
      const res = await executor(step);
      if (!res.ok) {
        return {
          ok: false,
          routineId: routine.id,
          routineName: routine.name,
          totalSteps: routine.steps.length,
          completedSteps: completed,
          stoppedAtStep: i + 1,
          message:
            res.message ||
            `Passo ${i + 1} (${step.summary}) não foi concluído.`,
        };
      }
      completed += 1;
    }

    return {
      ok: true,
      routineId: routine.id,
      routineName: routine.name,
      totalSteps: routine.steps.length,
      completedSteps: completed,
      message: `Rotina "${routine.name}" executada sem LLM (${completed}/${routine.steps.length} passos).`,
    };
  }
}
