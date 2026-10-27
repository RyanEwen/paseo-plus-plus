import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createOwnershipPersistence,
  ownershipJournalLimit,
  ownershipSnapshotLimit,
} from "./runtime-journal.ts";
import { readOwnershipRecovery } from "./runtime-snapshot.ts";
import {
  verifyFrozenInputs,
  type FrozenInput,
  type VerificationWorkerEvidence,
} from "./runtime-inputs.ts";
import { createHash } from "node:crypto";
import { readSnapshotReceipt } from "./runtime-snapshot.ts";
import type {
  ChildLifecycle,
  ProcessIdentity,
  RuntimeReceipt,
  RuntimeContext,
} from "./runtime-types.ts";

/** Exercise 74 historical birth records as inert serialization data, never signals.
 * This opt-in branch of the existing controlled probe stresses every child event,
 * repeated observations and full port snapshots before any live fault injection.
 */
export function verifyOwnershipJournalVolume(out: string) {
  const started = process.hrtime.bigint();
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "ownership-volume.fixture.json",
  );
  const historical: {
    ownedBirths: ProcessIdentity[];
    actualPorts: { name: string; port: number }[];
  } = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(historical.ownedBirths.length, 74);
  const directory = path.join(out, "journal-volume");
  fs.mkdirSync(directory);
  const receipt: RuntimeReceipt = {
    label: "inert-historical-volume-probe",
    startedAtUtc: new Date().toISOString(),
    measurements: [],
    ownedBirths: [],
    childLifecycles: [],
    survivors: [],
    ports: [],
  };
  const persist = createOwnershipPersistence(directory, receipt);
  for (const identity of historical.ownedBirths) {
    receipt.ownedBirths.push(identity);
    persist("owned-descendant-observed");
  }
  receipt.createdPorts = historical.actualPorts.map(({ name, port }) => [name, port]);
  persist("ports-created");
  // All 74 observed births get tracked lifecycles here, exceeding the real tracked count.
  for (const identity of historical.ownedBirths) {
    const child: ChildLifecycle = {
      role: "inert-volume-child",
      identity,
      registeredMonotonicNs: `${identity.pid}0`,
    };
    receipt.childLifecycles.push(child);
    persist("child-handle-registered");
    child.exit = { atMonotonicNs: `${identity.pid}1`, code: 1, signal: null };
    persist("child-exit-observed");
    child.close = { atMonotonicNs: `${identity.pid}2`, code: 1, signal: null };
    persist("child-close-observed");
  }
  for (const phase of ["before-signals", "after-child-close", "after-port-check"]) {
    (receipt.finalizationSnapshots ??= []).push({
      phase,
      atMonotonicNs: phase,
      ports: historical.actualPorts.map(({ port }) => ({
        port,
        atMonotonicNs: `${phase}/${port}`,
        listeners: [],
        processes: historical.ownedBirths.map((expected) => ({
          expected,
          readError: { code: "ENOENT", message: "inert historical observation" },
        })),
      })),
    });
    persist("finalization-snapshot");
  }
  const journal = path.join(directory, "ownership-events.jsonl");
  const beforeRepeated = fs.statSync(journal).size;
  for (let index = 0; index < 10; index++) persist("finalization-snapshot");
  assert.equal(fs.statSync(journal).size, beforeRepeated);
  receipt.stop = { kind: "volume-probe-finished" };
  persist("cleanup-entered");
  const events: { id: string; kind: string; value: unknown }[] = fs
    .readFileSync(journal, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(new Set(events.map((event) => event.id)).size, events.length);
  for (const kind of [
    "birth",
    "child-registered",
    "child-exit",
    "child-close",
    "process-observation",
  ]) {
    assert.equal(events.filter((event) => event.kind === kind).length, 74);
  }
  for (const identity of historical.ownedBirths) {
    assert.deepEqual(
      events.find((event) => event.id === `birth:${identity.pid}/${identity.birth}`)?.value,
      identity,
    );
  }
  for (const child of receipt.childLifecycles) {
    const registration = events.find(
      (event) =>
        event.kind === "child-registered" &&
        JSON.stringify(event.value) ===
          JSON.stringify({
            role: child.role,
            identity: `birth:${child.identity.pid}/${child.identity.birth}`,
            registeredMonotonicNs: child.registeredMonotonicNs,
          }),
    );
    assert(registration);
    assert.deepEqual(
      events.find((event) => event.id === `child-exit:${registration.id}`)?.value,
      child.exit,
    );
    assert.deepEqual(
      events.find((event) => event.id === `child-close:${registration.id}`)?.value,
      child.close,
    );
  }
  assert.equal(events.filter((event) => event.kind === "port-created").length, 5);
  assert.equal(events.filter((event) => event.kind === "listener-snapshot").length, 15);
  const stopIndex = events.findIndex((event) => event.kind === "stop");
  assert(stopIndex > events.map((event) => event.kind).lastIndexOf("child-close"));
  assert(stopIndex > events.map((event) => event.kind).lastIndexOf("port-created"));
  const latest = readSnapshotReceipt(
    fs.readFileSync(path.join(directory, "runner.partial.json"), "utf8"),
  );
  assert.deepEqual(latest, receipt);
  const journalBytes = fs.statSync(journal).size;
  const snapshotBytes = fs.statSync(path.join(directory, "runner.partial.json")).size;
  assert(journalBytes < ownershipJournalLimit);
  assert(snapshotBytes < ownershipSnapshotLimit);

  // Overflow must throw while leaving the new full ownership snapshot recoverable.
  const overflow = path.join(out, "journal-overflow");
  fs.mkdirSync(overflow);
  fs.writeFileSync(
    path.join(overflow, "ownership-events.jsonl"),
    JSON.stringify({
      padding: "x".repeat(
        ownershipJournalLimit - Buffer.byteLength(JSON.stringify({ padding: "" }) + "\n"),
      ),
    }) + "\n",
  );
  assert.throws(
    () => createOwnershipPersistence(overflow, receipt)("overflow-check"),
    /journal budget exceeded/,
  );
  assert.deepEqual(
    readSnapshotReceipt(fs.readFileSync(path.join(overflow, "runner.partial.json"), "utf8")),
    receipt,
  );
  const beforeOverflow = fs.readFileSync(path.join(directory, "runner.partial.json"), "utf8");
  receipt.volumePadding = "x".repeat(ownershipSnapshotLimit);
  assert.throws(() => persist("snapshot-overflow"), /latest snapshot budget exceeded/);
  delete receipt.volumePadding;
  assert.equal(
    fs.readFileSync(path.join(directory, "runner.partial.json"), "utf8"),
    beforeOverflow,
  );
  const result = {
    elapsedMs: Number(process.hrtime.bigint() - started) / 1e6,
    historicalBirths: 74,
    trackedLifecycles: 74,
    events: events.length,
    journalBytes,
    snapshotBytes,
    repeatedCheckpoints: 10,
    overflowThrowsWithLatestRetained: true,
    scope: "Inert serialization regression; none of these historical PIDs are cleanup targets",
  };
  fs.writeFileSync(
    path.join(out, "journal-volume-result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  return result;
}

/** Inert serialization records only: never admitted to the runtime PID registry. */
function verifyTransitionTail(out: string) {
  const directory = path.join(out, "transition-tail-probe");
  fs.mkdirSync(directory);
  const receipt: RuntimeReceipt = {
    label: "inert-transition-tail",
    startedAtUtc: new Date().toISOString(),
    measurements: [],
    ownedBirths: [],
    childLifecycles: [],
    survivors: [],
    ports: [],
  };
  const publish = createOwnershipPersistence(directory, receipt);
  assert.throws(() => publish("without-base", true), /Initial ownership snapshot required/);
  publish("initial");
  const latest = path.join(directory, "runner.partial.json");
  const journal = path.join(directory, "ownership-events.jsonl");
  const before = fs.readFileSync(latest, "utf8");
  const inert: ProcessIdentity = {
    pid: 2147483001,
    birth: "inert",
    parent: 0,
    group: 0,
    session: 0,
    state: "S",
  };
  receipt.ownedBirths.push(inert);
  publish("owned-process-created", true);
  const child: ChildLifecycle = { role: "inert-only", identity: inert, registeredMonotonicNs: "1" };
  receipt.childLifecycles.push(child);
  publish("child-handle-registered", true);
  child.exit = { code: 0, signal: null, atMonotonicNs: "2" };
  publish("child-exit-observed", true);
  child.close = { code: 0, signal: null, atMonotonicNs: "3" };
  publish("child-close-observed", true);
  assert.equal(
    fs.readFileSync(latest, "utf8"),
    before,
    "no inline full snapshot during transitions",
  );
  const completeJournal = fs.readFileSync(journal, "utf8");
  const recovered = readOwnershipRecovery(before, completeJournal);
  for (const [kind, expected] of [
    ["birth", inert],
    ["child-exit", child.exit],
    ["child-close", child.close],
  ] as const) {
    assert.deepEqual(recovered.events.find((event) => event.kind === kind)?.value, expected);
  }
  assert.ok(recovered.journalTail.some((event) => event.kind === "child-registered"));
  assert.equal(recovered.snapshotOnlyPendingEvents.length, 0);
  const conflicted = completeJournal.replace(
    '"registeredMonotonicNs":"1"',
    '"registeredMonotonicNs":"9"',
  );
  publish("logical-completion");
  const fresh = fs.readFileSync(latest, "utf8");
  assert.throws(() => readOwnershipRecovery(fresh, conflicted), /prefix conflict/);
  assert.throws(() => readOwnershipRecovery(fresh, ""), /lost its attested prefix/);
  const savedJournal = fs.readFileSync(journal, "utf8");
  const savedLatest = fs.readFileSync(latest, "utf8");
  receipt.stop = { kind: "inert-overflow", error: "x".repeat(ownershipJournalLimit) };
  assert.throws(() => publish("overflow", true), /creation journal budget exceeded/);
  assert.equal(fs.readFileSync(journal, "utf8"), savedJournal);
  assert.equal(fs.readFileSync(latest, "utf8"), savedLatest);
  return {
    recoveredEvents: recovered.events.length,
    tailEvents: recovered.journalTail.length,
    snapshotUnchangedDuringTransitions: true,
    boundedPublicationFailure: true,
    scope: "Inert identity data only, no process authority",
  };
}

/** Tiny owned input faults use actual worker threads; full real input timing is
 * measured afterward by the existing common post-retirement finalizer itself.
 */
async function verifyStreamingFaults(context: RuntimeContext) {
  const directory = path.join(context.resources.runtimeRoot, "streaming-input-probe");
  fs.mkdirSync(directory);
  const file = path.join(directory, "data");
  fs.writeFileSync(file, Buffer.alloc(512 * 1024, 27));
  const link = path.join(directory, "alias");
  fs.symlinkSync(file, link);
  const entries: FrozenInput[] = [
    {
      kind: "file",
      path: file,
      sha256: createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
    },
    { kind: "link", path: link, target: file, resolved: file },
  ];
  const observations: VerificationWorkerEvidence[][] = [];
  const recordWorkers = (workers: VerificationWorkerEvidence[]) => {
    observations.push(workers);
  };
  assert.deepEqual(await verifyFrozenInputs(entries, { recordWorkers }), { files: 2, changed: [] });
  await assert.rejects(
    verifyFrozenInputs([{ ...entries[0], kind: "file", sha256: "0".repeat(64) }], {
      recordWorkers,
    }),
    /input mismatch/,
  );
  await assert.rejects(
    verifyFrozenInputs([{ kind: "file", path: file + "-missing", sha256: "0".repeat(64) }], {
      recordWorkers,
    }),
    /ENOENT/,
  );
  await assert.rejects(
    verifyFrozenInputs([{ kind: "link", path: link, target: file + "-wrong", resolved: file }], {
      recordWorkers,
    }),
    /input mismatch/,
  );
  const controller = new AbortController();
  await assert.rejects(
    verifyFrozenInputs(entries, {
      workers: 1,
      gate: new SharedArrayBuffer(4),
      signal: controller.signal,
      onStarted: () => controller.abort(new Error("Controlled verifier cancellation")),
      recordWorkers,
    }),
    /Controlled verifier cancellation/,
  );
  assert.equal(observations.length, 5);
  assert.ok(observations.every((workers) => workers.length > 0 && workers.length <= 2));
  assert.ok(
    observations
      .flat()
      .every((worker) => worker.exitedMonotonicNs && worker.exitCode !== undefined),
  );
  assert.ok(
    observations
      .flat()
      .filter((worker) => worker.startedMonotonicNs)
      .every((worker) => worker.affinity === "0-1"),
  );
  assert.ok(observations.flat().every((worker) => (worker.maxChunkBytes ?? 0) <= 256 * 1024));
  return {
    cases: ["complete", "changed", "missing", "link mismatch", "held-worker cancellation"],
    workers: observations,
    maxWorkersPerCall: 2,
    streamBufferBytes: 256 * 1024,
  };
}

/** Focused branch of the SAME controlled entrypoint, with no prior green probes.
 * The existing finally retires the live disposable child before checking every
 * real manifest entry; its TOTAL five-second verdict is the qualification gate.
 */
export async function verifySupervisorCorrection(context: RuntimeContext) {
  const result = {
    tail: verifyTransitionTail(context.out),
    streaming: await verifyStreamingFaults(context),
  };
  context.receipt.supervisorCorrectionProbe = result;
  context.persist("supervisor-controls-complete");
  return result;
}
