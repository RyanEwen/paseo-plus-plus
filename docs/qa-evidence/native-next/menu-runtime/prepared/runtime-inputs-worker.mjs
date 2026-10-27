/** Private QA verifier: one bounded stream per worker, no product code loading. */
import { readFileSync } from "node:fs";
import { lstat, readlink, realpath, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parentPort, threadId, workerData } from "node:worker_threads";

/** @typedef {import('./runtime-inputs.ts').FrozenInput} FrozenInput */
/** @type {{ entries: FrozenInput[]; gate?: SharedArrayBuffer }} */
const data = workerData;
if (!parentPort || !Array.isArray(data.entries))
  throw new Error("Verifier worker admission missing");
const port = parentPort;
const bufferBytes = 256 * 1024;
let bytesRead = 0;
let maxChunkBytes = 0;

async function verify() {
  // Tiny synchronous metadata read identifies THIS worker thread, not a libuv I/O thread.
  const status = readFileSync("/proc/thread-self/status", "utf8");
  const affinity = /^Cpus_allowed_list:\s*(.+)$/m.exec(status)?.[1]?.trim();
  if (!affinity) throw new Error("Verifier affinity unavailable");
  port.postMessage({ kind: "started", threadId, affinity });
  // Existing controlled-probe seam only. Native verification supplies no gate.
  if (data.gate) Atomics.wait(new Int32Array(data.gate), 0, 0);
  const buffer = Buffer.allocUnsafe(bufferBytes);
  const changed = [];
  for (const entry of data.entries) {
    if (entry.kind === "link") {
      const stat = await lstat(entry.path);
      if (
        !stat.isSymbolicLink() ||
        (await readlink(entry.path)) !== entry.target ||
        (await realpath(entry.path)) !== entry.resolved
      )
        changed.push(entry.path);
      continue;
    }
    const hash = createHash("sha256");
    const handle = await open(entry.path, "r");
    let readFailure;
    try {
      while (true) {
        const block = await handle.read(buffer, 0, buffer.length, null);
        if (block.bytesRead === 0) break;
        if (block.bytesRead < 0 || block.bytesRead > bufferBytes)
          throw new Error("Verifier stream buffer bound exceeded");
        maxChunkBytes = Math.max(maxChunkBytes, block.bytesRead);
        bytesRead += block.bytesRead;
        if (!Number.isSafeInteger(bytesRead)) throw new Error("Unsafe verifier byte count");
        hash.update(buffer.subarray(0, block.bytesRead));
      }
    } catch (error) {
      readFailure = error;
    } finally {
      try {
        await handle.close();
      } catch (error) {
        readFailure = new AggregateError([readFailure, error], "Verifier read/close failed", {
          cause: error,
        });
      }
    }
    if (readFailure) throw readFailure;
    if (hash.digest("hex") !== entry.sha256) changed.push(entry.path);
  }
  port.postMessage({
    kind: "complete",
    files: data.entries.length,
    changed,
    bytesRead,
    maxChunkBytes,
    bufferBytes,
  });
}

try {
  await verify();
} catch (error) {
  const detail =
    error instanceof AggregateError
      ? `${String(error)}: ${error.errors.map(String).join("; ")}`
      : String(error);
  port.postMessage({ kind: "failure", error: detail.slice(0, 2048) });
  process.exitCode = 1;
} finally {
  port.close();
}
