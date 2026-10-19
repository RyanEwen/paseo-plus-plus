import { Worker } from "node:worker_threads";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { InputVerification } from "./runtime-types.ts";

export type FrozenInput =
  | { kind: "file"; path: string; sha256: string }
  | { kind: "link"; path: string; target: string; resolved: string };
export interface VerificationWorkerEvidence {
  threadId: number;
  createdMonotonicNs: string;
  startedMonotonicNs?: string;
  affinity?: string;
  exitedMonotonicNs?: string;
  exitCode?: number;
  files: number;
  bytesRead?: number;
  maxChunkBytes?: number;
  error?: string;
}
interface WorkerResult {
  files: number;
  changed: string[];
  bytesRead: number;
  maxChunkBytes: number;
}
interface WorkerJob {
  worker: Worker;
  evidence: VerificationWorkerEvidence;
  done: Promise<WorkerResult>;
  failure?: unknown;
  termination?: Promise<number | undefined>;
}
interface VerificationOptions {
  signal?: AbortSignal;
  workers?: 1 | 2;
  recordWorkers?(evidence: VerificationWorkerEvidence[]): void;
  /** Only the existing controlled probe uses a held worker and ready-event hook. */
  gate?: SharedArrayBuffer;
  onStarted?(threadId: number): void;
}

/** Keep the complete pinned entry set; reject malformed or duplicate records. */
export async function readFrozenInputs(file: string): Promise<FrozenInput[]> {
  const value: unknown = JSON.parse(await fs.readFile(file, "utf8"));
  if (!Array.isArray(value) || !value.length) throw new Error("Frozen input entries required");
  const paths = new Set<string>();
  return value.map((entry: unknown): FrozenInput => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid frozen input");
    const row = entry as Record<string, unknown>;
    if (
      typeof row.path !== "string" ||
      !path.isAbsolute(row.path) ||
      path.normalize(row.path) !== row.path ||
      paths.has(row.path)
    )
      throw new Error("Invalid or duplicate frozen input path");
    paths.add(row.path);
    if (row.kind === "file" && typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256))
      return { kind: "file", path: row.path, sha256: row.sha256 };
    if (
      row.kind === "link" &&
      typeof row.target === "string" &&
      typeof row.resolved === "string" &&
      path.isAbsolute(row.resolved) &&
      path.normalize(row.resolved) === row.resolved
    )
      return { kind: "link", path: row.path, target: row.target, resolved: row.resolved };
    throw new Error("Invalid frozen input fields");
  });
}

/** Termination is awaited later even when a worker has already failed. */
function retire(job: WorkerJob) {
  if (job.evidence.exitedMonotonicNs || job.termination) return;
  job.termination = job.worker.terminate().catch((error: unknown) => {
    job.failure ??= error;
    return undefined;
  });
}

/** Accept only complete, bounded results from the exact immutable worker. */
function resultMessage(value: Record<string, unknown>, paths: Set<string>): WorkerResult {
  if (
    value.files !== paths.size ||
    !Array.isArray(value.changed) ||
    value.changed.some((item: unknown) => typeof item !== "string" || !paths.has(item)) ||
    new Set(value.changed).size !== value.changed.length ||
    typeof value.bytesRead !== "number" ||
    !Number.isSafeInteger(value.bytesRead) ||
    value.bytesRead < 0 ||
    typeof value.maxChunkBytes !== "number" ||
    !Number.isSafeInteger(value.maxChunkBytes) ||
    value.maxChunkBytes < 0 ||
    value.maxChunkBytes > 256 * 1024 ||
    value.bufferBytes !== 256 * 1024
  )
    throw new Error("Invalid verifier worker result");
  return {
    files: paths.size,
    changed: value.changed as string[],
    bytesRead: value.bytesRead,
    maxChunkBytes: value.maxChunkBytes,
  };
}

function startWorker(
  entries: FrozenInput[],
  affinity: string,
  options: VerificationOptions,
): WorkerJob {
  const worker = new Worker(new URL("./runtime-inputs-worker.mjs", import.meta.url), {
    execArgv: [],
    trackUnmanagedFds: true,
    workerData: { entries, gate: options.gate },
  });
  const evidence: VerificationWorkerEvidence = {
    threadId: worker.threadId,
    createdMonotonicNs: process.hrtime.bigint().toString(),
    files: entries.length,
  };
  let result: WorkerResult | undefined;
  const job: WorkerJob = {
    worker,
    evidence,
    done: Promise.resolve({ files: 0, changed: [], bytesRead: 0, maxChunkBytes: 0 }),
  };
  job.done = new Promise((resolve, reject) => {
    worker.on("message", (message: unknown) => {
      try {
        if (!message || typeof message !== "object") throw new Error("Invalid verifier message");
        const value = message as Record<string, unknown>;
        if (value.kind === "started") {
          if (
            evidence.startedMonotonicNs ||
            value.threadId !== evidence.threadId ||
            value.affinity !== affinity
          )
            throw new Error("Verifier worker identity/affinity changed");
          evidence.startedMonotonicNs = process.hrtime.bigint().toString();
          evidence.affinity = affinity;
          options.onStarted?.(evidence.threadId);
        } else if (value.kind === "complete") {
          if (!evidence.startedMonotonicNs || result)
            throw new Error("Unexpected verifier completion");
          result = resultMessage(value, new Set(entries.map((entry) => entry.path)));
          evidence.bytesRead = result.bytesRead;
          evidence.maxChunkBytes = result.maxChunkBytes;
        } else if (value.kind === "failure" && typeof value.error === "string") {
          throw new Error(value.error.slice(0, 2048));
        } else throw new Error("Unknown verifier message");
      } catch (error) {
        job.failure ??= error;
        retire(job);
      }
    });
    worker.once("error", (error) => {
      job.failure ??= error;
    });
    worker.once("exit", (code) => {
      evidence.exitCode = code;
      evidence.exitedMonotonicNs = process.hrtime.bigint().toString();
      if (job.failure || code !== 0 || !result) {
        const error =
          job.failure ?? new Error(`Verifier worker exited without a complete result: ${code}`);
        evidence.error = String(error).slice(0, 2048);
        reject(error);
      } else resolve(result);
    });
  });
  // A later constructor can fail before Promise.all attaches its handlers.
  void job.done.catch(() => {});
  return job;
}

function verifierAdmission(entries: FrozenInput[], options: VerificationOptions) {
  const count = options.workers ?? 2;
  if ((count !== 1 && count !== 2) || !entries.length)
    throw new Error("One or two verifier workers required");
  const status = readFileSync("/proc/thread-self/status", "utf8");
  const affinity = /^Cpus_allowed_list:\s*(.+)$/m.exec(status)?.[1]?.trim();
  if (affinity !== "0-1") throw new Error("Verifier requires the admitted CPU0,1 affinity");
  return { count, affinity };
}

/** Full streaming checks, two workers maximum and one 256KiB buffer per worker.
 * Every result waits for actual worker exit. Cancellation/failure never abandons
 * a handle or substitutes a cached hash; the caller owns the inclusive deadline.
 */
export async function verifyFrozenInputs(
  entries: FrozenInput[],
  options: VerificationOptions = {},
): Promise<InputVerification> {
  options.signal?.throwIfAborted();
  const { count, affinity } = verifierAdmission(entries, options);
  const jobs: WorkerJob[] = [];
  let failure: unknown;
  let results: WorkerResult[] = [];
  const cancel = () => {
    failure ??= options.signal?.reason ?? new Error("Verifier cancelled");
    for (const job of jobs) retire(job);
  };
  options.signal?.addEventListener("abort", cancel, { once: true });
  try {
    options.signal?.throwIfAborted();
    for (let index = 0; index < Math.min(count, entries.length); index++) {
      jobs.push(
        startWorker(
          entries.filter((_, offset) => offset % count === index),
          affinity,
          options,
        ),
      );
    }
    results = await Promise.all(jobs.map((job) => job.done));
    options.signal?.throwIfAborted();
    const changed = results.flatMap((result) => result.changed);
    if (changed.length)
      throw new Error(`Frozen runtime input mismatch: ${JSON.stringify(changed)}`);
  } catch (error) {
    failure ??= error;
  } finally {
    for (const job of jobs) retire(job);
    await Promise.allSettled(jobs.map((job) => job.done));
    await Promise.all(jobs.map((job) => job.termination));
    options.signal?.removeEventListener("abort", cancel);
    try {
      options.recordWorkers?.(jobs.map((job) => job.evidence));
    } catch (error) {
      failure = new AggregateError([failure, error], "Verifier receipt failed", { cause: error });
    }
  }
  if (failure) throw failure;
  return { files: entries.length, changed: [] };
}
