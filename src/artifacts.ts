import { access, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { spawn } from "node:child_process";
import { eq, desc } from "drizzle-orm";
import { db } from "./db/client.js";
import { artifacts, type Artifact } from "./db/schema.js";

function artifactsRoot(baseDir: string): string {
  return resolve(baseDir);
}

export async function ensureArtifactsRoot(baseDir: string): Promise<string> {
  const root = artifactsRoot(baseDir);
  await mkdir(root, { recursive: true });
  return root;
}

export async function archiveDirectory(
  sourceDir: string,
  destFile: string,
): Promise<{ path: string; contentType: string; filename: string }> {
  await mkdir(resolve(destFile, ".."), { recursive: true });

  const zipPath = destFile.endsWith(".zip") ? destFile : `${destFile}.zip`;
  const zipOk = await new Promise<boolean>((resolveP) => {
    const child = spawn("zip", ["-r", "-q", zipPath, "."], {
      cwd: sourceDir,
      stdio: "ignore",
    });
    child.on("error", () => resolveP(false));
    child.on("close", (code) => resolveP(code === 0));
  });

  if (zipOk) {
    return {
      path: zipPath,
      contentType: "application/zip",
      filename: zipPath.split("/").pop()!,
    };
  }

  const tarPath = destFile.replace(/\.zip$/i, "") + ".tar.gz";
  const tarOk = await new Promise<boolean>((resolveP) => {
    const child = spawn("tar", ["-czf", tarPath, "-C", sourceDir, "."], {
      stdio: "ignore",
    });
    child.on("error", () => resolveP(false));
    child.on("close", (code) => resolveP(code === 0));
  });

  if (tarOk) {
    return {
      path: tarPath,
      contentType: "application/gzip",
      filename: tarPath.split("/").pop()!,
    };
  }

  const txt = destFile.replace(/\.zip$/i, "") + ".txt";
  await writeFile(txt, `Could not archive ${sourceDir}\n`, "utf8");
  return { path: txt, contentType: "text/plain", filename: txt.split("/").pop()! };
}

export async function persistRunArtifacts(opts: {
  artifactsDir: string;
  tenantId: string;
  jobId: string;
  attemptId: string;
  attemptNumber: number;
  outputDir: string;
  stdout: string;
  stderr: string;
}): Promise<Artifact[]> {
  const root = await ensureArtifactsRoot(opts.artifactsDir);
  const relBase = join(
    opts.tenantId,
    opts.jobId,
    `attempt-${opts.attemptNumber}`,
  );
  const absBase = join(root, relBase);
  await mkdir(absBase, { recursive: true });

  const created: Artifact[] = [];

  const logName = "attempt.log";
  const logRel = join(relBase, logName);
  const logAbs = join(root, logRel);
  await writeFile(
    logAbs,
    ["=== stdout ===", opts.stdout || "", "", "=== stderr ===", opts.stderr || "", ""].join(
      "\n",
    ),
    "utf8",
  );
  const logStat = await stat(logAbs);
  const [logRow] = await db
    .insert(artifacts)
    .values({
      tenantId: opts.tenantId,
      jobId: opts.jobId,
      attemptId: opts.attemptId,
      kind: "log",
      filename: logName,
      contentType: "text/plain; charset=utf-8",
      storagePath: logRel.replace(/\\/g, "/"),
      sizeBytes: logStat.size,
    })
    .returning();
  if (logRow) created.push(logRow);

  try {
    await access(opts.outputDir);
    const entries = await readdir(opts.outputDir);
    if (entries.length > 0) {
      const bundleAbs = join(absBase, "playwright-output.zip");
      const archived = await archiveDirectory(opts.outputDir, bundleAbs);
      const st = await stat(archived.path);
      const finalRel = relative(root, archived.path).replace(/\\/g, "/");
      const [row] = await db
        .insert(artifacts)
        .values({
          tenantId: opts.tenantId,
          jobId: opts.jobId,
          attemptId: opts.attemptId,
          kind: "trace",
          filename: archived.filename,
          contentType: archived.contentType,
          storagePath: finalRel,
          sizeBytes: st.size,
        })
        .returning();
      if (row) created.push(row);
    }
  } catch {
    /* no output */
  }

  await rm(opts.outputDir, { recursive: true, force: true }).catch(() => undefined);
  return created;
}

export function resolveArtifactAbsolute(
  artifactsDir: string,
  storagePath: string,
): string {
  const root = artifactsRoot(artifactsDir);
  const abs = resolve(root, storagePath);
  if (!abs.startsWith(root + "/") && abs !== root) {
    throw new Error("Invalid artifact path");
  }
  return abs;
}

export async function listArtifactsForJob(jobId: string): Promise<Artifact[]> {
  return db
    .select()
    .from(artifacts)
    .where(eq(artifacts.jobId, jobId))
    .orderBy(desc(artifacts.createdAt));
}
