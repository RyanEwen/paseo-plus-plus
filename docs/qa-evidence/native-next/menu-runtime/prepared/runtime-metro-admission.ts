import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { ChildProcess } from "node:child_process";
import {
  readListeningSockets,
  admitListeningOwner,
  snapshotAdmittedPort,
} from "./runtime-port-ownership.ts";
import type { PortOwnerAdmission } from "./runtime-types.ts";
import type { RuntimeContext } from "./runtime-types.ts";

/** Observe the real owned listener, rejecting wildcard binds before HTTP requests.
 * The reserved-port handoff has no atomic OS transfer; inode ownership prevents
 * accidentally warming another process which wins that small handoff race.
 */
export async function admitLoopbackListener(
  context: Pick<RuntimeContext, "out" | "control" | "receipt" | "persist">,
  child: ChildProcess,
  port: number,
) {
  const deadline = performance.now() + 20_000;
  const expected = context.receipt.ownedBirths.find((entry) => entry.pid === child.pid);
  if (!expected) throw new Error("Exact Metro launch birth required before admission");
  let admission: PortOwnerAdmission | undefined;
  while (performance.now() < deadline) {
    context.control.throwIfStopped();
    const table = readListeningSockets();
    const initial = admission ? undefined : admitListeningOwner("metroPort", port, expected, table);
    if (initial?.admission) {
      admission = initial.admission;
      (context.receipt.portOwnerAdmissions ??= []).push(admission);
    }
    const snapshot = admission ? snapshotAdmittedPort(port, admission, table) : initial!.snapshot;
    const { listeners } = snapshot;
    if (listeners.length) {
      const loopback = listeners.every(({ address }) =>
        ["0100007F", "00000000000000000000000001000000"].includes(address),
      );
      const owned = listeners.every(({ ownedBy }) =>
        ownedBy.some((entry) => entry.pid === child.pid),
      );
      context.receipt.metroListener = { ...snapshot, loopback, owned };
      context.persist("metro-listener-observed");
      if (!loopback || !owned || snapshot.ownership !== "owned")
        throw new Error("Metro listener is not exclusively owned loopback");
      const birth = fs
        .readFileSync(`/proc/${child.pid}/stat`, "utf8")
        .split(") ")
        .at(-1)!
        .split(" ")[19];
      const admittedBirth = context.receipt.ownedBirths.find(
        (entry) => entry.pid === child.pid,
      )?.birth;
      if (!admittedBirth || birth !== admittedBirth)
        throw new Error("Owned Metro PID birth changed");
      if (hasPreloadBinding(context.out, child.pid, port, birth)) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Metro listener admission exceeded20seconds");
}

/** Wait for the preload's real acknowledgement within the same admission bound.
 * The kernel may publish its listener before Node dispatches `listening`. Missing
 * acknowledgement is pending evidence, never permission to request a bundle.
 */
function hasPreloadBinding(out: string, pid: number | undefined, port: number, birth: string) {
  const receipt = path.join(out, "metro-bind.jsonl");
  if (!fs.existsSync(receipt)) return false;
  const rows: unknown[] = fs
    .readFileSync(receipt, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  let requested = false;
  let listening = false;
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new Error("Malformed Metro bind receipt");
    const entry = row as Record<string, unknown>;
    if (
      entry.pid !== pid ||
      entry.birth !== birth ||
      entry.port !== port ||
      entry.address !== "127.0.0.1"
    )
      throw new Error("Metro bind receipt identity mismatch");
    if (entry.phase === "requested" && !requested && !listening) requested = true;
    else if (entry.phase === "listening" && requested && !listening) listening = true;
    else throw new Error("Unexpected Metro bind acknowledgement order");
  }
  return requested && listening;
}
