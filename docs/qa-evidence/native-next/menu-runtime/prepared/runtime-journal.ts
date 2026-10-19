import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { encodeOwnershipSnapshot } from "./runtime-snapshot.ts";
import type { ListenerSnapshot, ProcessIdentity, RuntimeReceipt } from "./runtime-types.ts";

export const ownershipJournalLimit = 512 * 1024;
export const ownershipSnapshotLimit = 2 * 1024 * 1024;

import type { createMonitorTimings } from "./runtime-timing.ts";

import type { OwnershipEvent } from "./runtime-journal-reader.ts";

/** Identify immutable observation values without embedding growing parent lists. */
function contentId(value: unknown) {
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error("Unserializable ownership observation");
  return createHash("sha256").update(text).digest("hex");
}

/** Replace a complete latest snapshot atomically, retaining the prior file on overflow.
 * The fixed bound counts against the same overall artifact budget. Journal failures
 * remain admission failures; this snapshot and the live registry retain cleanup data.
 */
export function publishOwnershipSnapshot(out: string, payload: unknown) {
  const text = encodeOwnershipSnapshot(payload);
  if (Buffer.byteLength(text) > ownershipSnapshotLimit) {
    throw new Error("Owned latest snapshot budget exceeded");
  }
  const temporary = path.join(out, "runner.partial.json.tmp");
  const fd = fs.openSync(temporary, "w", 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporary, path.join(out, "runner.partial.json"));
}

/** Intern immutable observations once per checkpoint, then once per runtime. */
function createEventBatch(emitted: Set<string>, observed: Map<string, OwnershipEvent>) {
  const pending = new Map<string, OwnershipEvent>();
  const monotonicNs = process.hrtime.bigint().toString();
  const event = (kind: string, key: string, value: unknown) => {
    const id = `${kind}:${key}`;
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error("Ownership event requires a JSON value");
    const previous = observed.get(id);
    if (previous && JSON.stringify(previous.value) !== serialized) {
      throw new Error("Ownership event identity changed");
    }
    const record = previous ?? {
      version: 3 as const,
      id,
      kind,
      monotonicNs,
      value: JSON.parse(serialized),
    };
    observed.set(id, record);
    if (!emitted.has(id) && !pending.has(id)) pending.set(id, record);
    return id;
  };
  const observation = (kind: string, value: unknown) => event(kind, contentId(value), value);
  const birth = (identity: ProcessIdentity) =>
    event("birth", `${identity.pid}/${identity.birth}`, identity);
  const listenerSnapshot = (snapshot: ListenerSnapshot) => {
    const { processes: processRows, listeners: listenerRows, ...details } = snapshot;
    const processes = processRows.map(({ expected, ...processDetails }) =>
      observation("process-observation", { expected: birth(expected), ...processDetails }),
    );
    const listeners = listenerRows.map(({ ownedBy, ...listener }) =>
      observation("listener", { ...listener, ownedBy: ownedBy.map(birth) }),
    );
    return observation("listener-snapshot", {
      ...details,
      processSet: observation("process-observation-set", processes),
      listeners,
    });
  };
  return { pending, event, observation, birth, listenerSnapshot };
}

type EventBatch = ReturnType<typeof createEventBatch>;

/** Keep actual registration, exit and close transitions separate and ordered. */
function recordChildTransitions(receipt: RuntimeReceipt, batch: EventBatch) {
  const { event, observation, birth } = batch;
  for (const child of receipt.childLifecycles) {
    const registered = event(
      "child-registered",
      contentId({
        role: child.role,
        identity: birth(child.identity),
        registeredMonotonicNs: child.registeredMonotonicNs,
      }),
      {
        role: child.role,
        identity: birth(child.identity),
        registeredMonotonicNs: child.registeredMonotonicNs,
      },
    );
    for (const name of ["exit", "close"] as const) {
      if (child[name]) event(`child-${name}`, registered, child[name]);
    }
  }
  for (const error of receipt.childLifecycleErrors ?? []) observation("child-error", error);
}

/** Snapshot records reference shared observations instead of copying PID lists. */
function recordPortTransitions(receipt: RuntimeReceipt, batch: EventBatch) {
  const { event, observation, listenerSnapshot } = batch;
  for (const [name, port] of receipt.createdPorts ?? []) {
    event("port-created", `${name}/${port}`, { name, port });
  }
  for (const admission of receipt.portOwnerAdmissions ?? [])
    observation("port-owner-admitted", admission);
  for (const failure of receipt.portAdmissionFailures ?? []) listenerSnapshot(failure);
  for (const port of receipt.ports) {
    const { listenerBefore, listenerAfter, ...result } = port;
    observation("port-result", {
      ...result,
      listenerBefore: listenerBefore ? listenerSnapshot(listenerBefore) : undefined,
      listenerAfter: listenerAfter ? listenerSnapshot(listenerAfter) : undefined,
    });
  }
  for (const snapshot of receipt.finalizationSnapshots ?? []) {
    event("finalization", `${snapshot.phase}/${snapshot.atMonotonicNs}`, {
      phase: snapshot.phase,
      atMonotonicNs: snapshot.atMonotonicNs,
      ports: snapshot.ports.map(listenerSnapshot),
    });
  }
}

/** Append a whole admitted batch and publish deduplication only after fsync. */
function appendEvents(out: string, pending: Map<string, OwnershipEvent>, emitted: Set<string>) {
  const journal = path.join(out, "ownership-events.jsonl");
  const text = [...pending.values()].map((row) => JSON.stringify(row) + "\n").join("");
  const bytes = fs.existsSync(journal) ? fs.statSync(journal).size : 0;
  if (bytes + Buffer.byteLength(text) > ownershipJournalLimit) {
    throw new Error("Owned creation journal budget exceeded");
  }
  if (!text) return;
  const fd = fs.openSync(journal, "a", 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (const id of pending.keys()) emitted.add(id);
}

/** Persist each birth, lifecycle and port transition once with stable references.
 * Complete state stays in the bounded atomic latest snapshot. Each checkpoint
 * fsyncs new events before returning to the resource launcher or stop injector.
 * A write/size failure propagates through the existing central stop and finally.
 */
export function createOwnershipPersistence(
  out: string,
  receipt: RuntimeReceipt,
  timings?: ReturnType<typeof createMonitorTimings>,
) {
  const emitted = new Set<string>();
  const observed = new Map<string, OwnershipEvent>();
  let hasSnapshot = false;
  return (phase: string, transitionsOnly = false) => {
    if (transitionsOnly && (!hasSnapshot || !fs.existsSync(path.join(out, "runner.partial.json"))))
      throw new Error("Initial ownership snapshot required before transition-only publication");
    const batch = createEventBatch(emitted, observed);
    const { event, observation, birth } = batch;
    for (const identity of receipt.ownedBirths) birth(identity);
    recordChildTransitions(receipt, batch);
    recordPortTransitions(receipt, batch);
    for (const race of receipt.acceptedAllocationRaces ?? []) {
      const { identity, ...output } = race;
      observation("allocation-race", { ...output, identity: birth(identity) });
    }
    if (receipt.diagnosticConnectionBeforeStop) {
      observation("connection-before-stop", receipt.diagnosticConnectionBeforeStop);
    }
    if (receipt.runtimeRoot || receipt.shortAlias || receipt.privateDisplay) {
      observation("resources", {
        runtimeRoot: receipt.runtimeRoot,
        shortAlias: receipt.shortAlias,
        privateDisplay: receipt.privateDisplay,
      });
    }
    if (receipt.stop) observation("stop", receipt.stop);
    for (const step of receipt.cleanup ?? []) {
      observation("cleanup-step", step);
    }

    // Repeated samples/checkpoints do not duplicate ownership state or grow the journal.
    event("checkpoint", phase, { phase });
    // Snapshot records every observed event. Only these prior IDs are attested
    // fsynced: the current batch is still pending until appendEvents succeeds.
    if (!transitionsOnly) {
      const snapshot = () =>
        publishOwnershipSnapshot(out, {
          receipt,
          ownershipEvents: [...observed.values()],
          journalPublishedBeforeSnapshot: [...emitted],
        });
      if (timings) timings.measure("snapshot", snapshot);
      else snapshot();
      hasSnapshot = true;
    }
    // Lifecycle callbacks append/fsync only the self-contained event delta.
    // The last valid snapshot plus this journal tail retains every new identity.
    const append = () => appendEvents(out, batch.pending, emitted);
    if (timings) timings.measure("journal-append", append);
    else append();
  };
}
