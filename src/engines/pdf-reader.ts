import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface LocalDocumentReadResult {
  readonly fileName: string;
  readonly pageCount: number;
  readonly charCount: number;
  readonly highlights: readonly string[];
  readonly preview: string;
}

export class LocalPdfReader {
  private readonly projectRoot: string;
  private readonly tmpDir: string;
  private readonly pythonExe: string;
  private readonly scriptPath: string;

  public constructor(projectRoot: string) {
    this.projectRoot = projectRoot;
    this.tmpDir = join(projectRoot, "data", "tmp-docs");
    const pythonW = join(projectRoot, ".venv", "Scripts", "pythonw.exe");
    this.pythonExe = existsSync(pythonW)
      ? pythonW
      : join(projectRoot, ".venv", "Scripts", "python.exe");
    this.scriptPath = join(projectRoot, "scripts", "read_pdf.py");
  }

  public async readBuffer(
    buffer: Buffer,
    fileName: string
  ): Promise<LocalDocumentReadResult> {
    if (!existsSync(this.pythonExe) || !existsSync(this.scriptPath)) {
      throw new Error("Leitor local de PDF não encontrado no ambiente da Jen.");
    }

    mkdirSync(this.tmpDir, { recursive: true });
    const rawExt = extname(fileName).toLowerCase();
    const safeExt = [".pdf", ".txt", ".md", ".csv", ".json"].includes(rawExt)
      ? rawExt
      : ".txt";
    const tmpPath = join(this.tmpDir, `doc-${randomUUID()}${safeExt}`);
    writeFileSync(tmpPath, buffer);

    try {
      const { stdout } = await execFileAsync(
        this.pythonExe,
        [this.scriptPath, tmpPath],
        {
          cwd: this.projectRoot,
          timeout: 30000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        }
      );

      const parsed = JSON.parse(stdout.trim()) as {
        ok: boolean;
        error?: string;
        pageCount?: number;
        charCount?: number;
        highlights?: string[];
        preview?: string;
      };

      if (!parsed.ok) {
        throw new Error(parsed.error ?? "Não consegui ler este arquivo.");
      }

      return {
        fileName,
        pageCount: parsed.pageCount ?? 1,
        charCount: parsed.charCount ?? 0,
        highlights: parsed.highlights ?? [],
        preview: parsed.preview ?? "",
      };
    } finally {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    }
  }
}
