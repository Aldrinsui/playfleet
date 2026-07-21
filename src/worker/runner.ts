import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { isAbsolute, join, normalize, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import type { JobPayload } from "../db/schema.js";
import type { WorkerEnv } from "../config.js";

export type RunResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  command: string;
  cwd: string;
  outputDir: string;
};

const DEFAULT_PROJECT = "examples/smoke";

export function resolveProjectDir(
  workspaceRoot: string,
  projectDir: string | undefined,
): string {
  const rel = projectDir?.trim() || DEFAULT_PROJECT;
  if (isAbsolute(rel)) {
    throw new Error("projectDir must be relative to workspace root");
  }
  const root = resolve(workspaceRoot);
  const candidate = normalize(resolve(root, rel));
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (candidate !== root && !candidate.startsWith(rootWithSep)) {
    throw new Error(`projectDir escapes workspace root: ${rel}`);
  }
  return candidate;
}

function resolveSuiteGrep(payload: JobPayload): string {
  if (payload.command?.trim()) return "";
  if (payload.suite === "flaky") return "@flaky";
  if (payload.suite === "expect-fail" || payload.expectFail === true) {
    return "@expect-fail";
  }
  return "@smoke";
}

export async function runPlaywrightJob(
  payload: JobPayload,
  env: WorkerEnv,
  ctx: { jobId: string; attemptNumber: number },
): Promise<RunResult> {
  const cwd = resolveProjectDir(env.WORKSPACE_ROOT, payload.projectDir);
  await access(join(cwd, "package.json")).catch(() => {
    throw new Error(`Playwright project not found at ${cwd}`);
  });

  const timeoutMs = payload.timeoutMs ?? env.DEFAULT_TIMEOUT_MS;
  const browser = payload.browser ?? "chromium";
  const grep = resolveSuiteGrep(payload);
  const collectTrace = payload.collectTrace !== false;

  const outputDir = join(
    tmpdir(),
    "playfleet-runs",
    ctx.jobId,
    `attempt-${ctx.attemptNumber}`,
  );
  await mkdir(outputDir, { recursive: true });

  const command =
    payload.command?.trim() ||
    [
      "npx",
      "playwright",
      "test",
      `--project=${browser}`,
      `--output=${outputDir}`,
      ...(grep ? ["--grep", grep] : []),
    ].join(" ");

  const flakeDir = join(tmpdir(), "playfleet-flakes", ctx.jobId);
  if (payload.suite === "flaky") {
    await mkdir(flakeDir, { recursive: true });
  }

  const result = await runShell(command, {
    cwd,
    timeoutMs,
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSER: browser,
      CI: "1",
      PLAYFLEET_JOB_ID: ctx.jobId,
      PLAYFLEET_ATTEMPT: String(ctx.attemptNumber),
      PLAYFLEET_FLAKE_DIR: flakeDir,
      PLAYFLEET_FLAKE_FAILS: String(payload.flakeFails ?? 2),
      PLAYFLEET_OUTPUT_DIR: outputDir,
      PLAYFLEET_TRACE: collectTrace ? "1" : "0",
    },
    logMaxChars: env.LOG_MAX_CHARS,
  });

  return { ...result, outputDir };
}

function runShell(
  command: string,
  opts: {
    cwd: string;
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
    logMaxChars: number;
  },
): Promise<Omit<RunResult, "outputDir">> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, {
      cwd: opts.cwd,
      env: opts.env,
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const append = (buf: Buffer, which: "out" | "err") => {
      const chunk = buf.toString("utf8");
      if (which === "out") stdout += chunk;
      else stderr += chunk;
      const max = opts.logMaxChars * 2;
      if (stdout.length > max) stdout = stdout.slice(-max);
      if (stderr.length > max) stderr = stderr.slice(-max);
    };

    child.stdout?.on("data", (b: Buffer) => append(b, "out"));
    child.stderr?.on("data", (b: Buffer) => append(b, "err"));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutMs);

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({
        exitCode,
        stdout: truncate(stdout, opts.logMaxChars),
        stderr: truncate(
          timedOut
            ? `${stderr}\n[playfleet] timed out after ${opts.timeoutMs}ms\n`
            : stderr,
          opts.logMaxChars,
        ),
        timedOut,
        command,
        cwd: opts.cwd,
      });
    };

    child.on("error", (err) => {
      stderr += `\n[playwright] spawn error: ${err.message}\n`;
      finish(1);
    });

    child.on("close", (code, signal) => {
      if (timedOut) {
        finish(124);
        return;
      }
      if (code === null) {
        finish(signal ? 128 : 1);
        return;
      }
      finish(code);
    });
  });
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const omitted = s.length - max;
  return `…[truncated ${omitted} chars]\n` + s.slice(-max);
}
