import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createOwnershipPersistence,
  publishOwnershipSnapshot,
  ownershipJournalLimit,
  ownershipSnapshotLimit,
} from "./runtime-journal.ts";
import { readOwnershipJournal } from "./runtime-journal-reader.ts";
import {
  decodeOwnershipSnapshot,
  encodeOwnershipSnapshot,
  readSnapshotReceipt,
} from "./runtime-snapshot.ts";
import type { ListenerSnapshot, RuntimeReceipt } from "./runtime-types.ts";

/** Load the frozen failed run only as JSON serialization data. This function has
 * no process, network or RuntimeContext access. Historical PIDs never enter the
 * active wrapper registry or any cleanup/signaling candidate list.
 */
export function verifyHistoricalReceipt(out: string, historicalDirectory: string) {
  const original: RuntimeReceipt = JSON.parse(
    fs.readFileSync(path.join(historicalDirectory, "runner.json"), "utf8"),
  );
  const oldText = fs.readFileSync(path.join(historicalDirectory, "ownership-events.jsonl"), "utf8");
  const oldEvents = oldText
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const oldJournal = readOwnershipJournal(oldText);
  assert.deepEqual(oldJournal.events, oldEvents);
  assert.equal(original.ownedBirths.length, 444);
  const snapshots = original.ports
    .flatMap(({ listenerBefore, listenerAfter }) => [listenerBefore, listenerAfter])
    .concat((original.finalizationSnapshots ?? []).flatMap((item) => item.ports))
    .filter((item): item is ListenerSnapshot => item !== undefined);
  assert.equal(snapshots.length, 20);
  for (const snapshot of snapshots) assert.equal(snapshot.processes.length, 445);
  const oldSnapshots = oldJournal.events.filter((event) => event.kind === "listener-snapshot");
  assert.equal(oldSnapshots.length, 5);
  for (const event of oldSnapshots) {
    const recovered = oldJournal.snapshot(event.id);
    assert.deepEqual(
      recovered,
      snapshots.find(
        (snapshot) =>
          snapshot.port === recovered.port && snapshot.atMonotonicNs === recovered.atMonotonicNs,
      ),
    );
  }

  const directory = path.join(out, "historical-receipt");
  fs.mkdirSync(directory);
  // One self-contained file must recover both source JSON values, including old
  // event timestamps/order, without requiring any external dictionary or journal.
  const payload = { receipt: original, historicalEvents: oldEvents };
  publishOwnershipSnapshot(directory, payload);
  const snapshotFile = path.join(directory, "runner.partial.json");
  assert.deepEqual(decodeOwnershipSnapshot(fs.readFileSync(snapshotFile, "utf8")), payload);
  const preserved = fs.readFileSync(snapshotFile);
  fs.mkdirSync(snapshotFile + ".tmp");
  assert.throws(() => publishOwnershipSnapshot(directory, payload), { code: "EISDIR" });
  assert.deepEqual(fs.readFileSync(snapshotFile), preserved);
  fs.rmdirSync(snapshotFile + ".tmp");
  assert.throws(
    () => publishOwnershipSnapshot(directory, { padding: "x".repeat(ownershipSnapshotLimit) }),
    /latest snapshot budget exceeded/,
  );
  assert.deepEqual(fs.readFileSync(snapshotFile), preserved);

  const version3 = path.join(out, "historical-journal-v3");
  fs.mkdirSync(version3);
  const persist = createOwnershipPersistence(version3, original);
  persist("historical-full-receipt");
  const journalFile = path.join(version3, "ownership-events.jsonl");
  const bytesBeforeRepeat = fs.statSync(journalFile).size;
  for (let index = 0; index < 10; index++) persist("historical-full-receipt");
  assert.equal(fs.statSync(journalFile).size, bytesBeforeRepeat);
  const current = readOwnershipJournal(fs.readFileSync(journalFile, "utf8"));
  assert(current.events.every((event) => event.version === 3));
  const currentSnapshots = current.events.filter((event) => event.kind === "listener-snapshot");
  assert.equal(currentSnapshots.length, 20);
  assert.equal(
    current.events.filter((event) => event.kind === "process-observation-set").length,
    1,
  );
  for (const event of currentSnapshots) {
    const recovered = current.snapshot(event.id);
    assert.deepEqual(
      recovered,
      snapshots.find(
        (snapshot) =>
          snapshot.port === recovered.port && snapshot.atMonotonicNs === recovered.atMonotonicNs,
      ),
    );
  }
  const repeatedText = fs.readFileSync(path.join(version3, "runner.partial.json"), "utf8");
  assert.deepEqual(decodeOwnershipSnapshot(repeatedText), {
    receipt: original,
    ownershipEvents: current.events,
    journalPublishedBeforeSnapshot: current.events.map((event) => event.id),
  });
  assert(bytesBeforeRepeat < ownershipJournalLimit);
  assert(Buffer.byteLength(repeatedText) < ownershipSnapshotLimit);

  const overflow = path.join(out, "historical-journal-overflow");
  fs.mkdirSync(overflow);
  const filledJournal = Buffer.alloc(ownershipJournalLimit, " ");
  fs.writeFileSync(path.join(overflow, "ownership-events.jsonl"), filledJournal);
  assert.throws(
    () => createOwnershipPersistence(overflow, original)("full-journal"),
    /journal budget exceeded/,
  );
  assert.deepEqual(fs.readFileSync(path.join(overflow, "ownership-events.jsonl")), filledJournal);
  const pending = decodeOwnershipSnapshot(
    fs.readFileSync(path.join(overflow, "runner.partial.json"), "utf8"),
  );
  assert(pending && typeof pending === "object" && !Array.isArray(pending));
  assert.deepEqual(pending.receipt, original);
  assert.deepEqual(
    readSnapshotReceipt(fs.readFileSync(path.join(overflow, "runner.partial.json"), "utf8")),
    original,
  );
  assert.deepEqual(pending.journalPublishedBeforeSnapshot, []);
  assert(Array.isArray(pending.ownershipEvents) && pending.ownershipEvents.length > 0);
  verifyRejectedReceiptReferences();
  return {
    historicalBirths: 444,
    membersPerSnapshot: 445,
    snapshots: 20,
    oldJournalSnapshots: 5,
    journalBytes: bytesBeforeRepeat,
    snapshotBytes: Buffer.byteLength(repeatedText),
    repeatedCheckpoints: 10,
    scope: "Historical JSON only; no old PID is live process authority",
  };
}

/** Reject corrupt private formats by their exact validation errors. No unrelated
 * exception or file IO failure may satisfy these controlled negative predicates.
 */
function verifyRejectedReceiptReferences() {
  const envelope = {
    format: "paseo-owned-receipt/1",
    root: { ref: 0 },
    nodes: [{ kind: "array", items: [] }],
  };
  assert.deepEqual(decodeOwnershipSnapshot(encodeOwnershipSnapshot({ item: [1, null, "x"] })), {
    item: [1, null, "x"],
  });
  assert.throws(
    () => decodeOwnershipSnapshot(JSON.stringify({ ...envelope, format: "unknown" })),
    /Unsupported ownership snapshot format/,
  );
  for (const root of [{ ref: 1 }, { ref: -1 }, { ref: 0, extra: true }]) {
    assert.throws(
      () => decodeOwnershipSnapshot(JSON.stringify({ ...envelope, root })),
      /Invalid ownership snapshot reference/,
    );
  }
  assert.throws(
    () =>
      decodeOwnershipSnapshot(
        JSON.stringify({ ...envelope, nodes: [{ kind: "array", items: [{ ref: 0 }] }] }),
      ),
    /Invalid ownership snapshot reference/,
  );
  assert.throws(
    () =>
      decodeOwnershipSnapshot(
        JSON.stringify({
          ...envelope,
          nodes: [
            {
              kind: "object",
              entries: [
                ["x", 1],
                ["x", 2],
              ],
            },
          ],
        }),
      ),
    /Malformed ownership snapshot object/,
  );
  const birth = {
    version: 3,
    id: "birth:1/1",
    kind: "birth",
    monotonicNs: "1",
    value: { pid: 1, birth: "1" },
  };
  const processSet = {
    version: 3,
    id: "process-observation-set:test",
    kind: "process-observation-set",
    monotonicNs: "2",
    value: ["birth:1/1"],
  };
  const rows = (values: unknown[]) =>
    values.map((value) => JSON.stringify(value)).join("\n") + "\n";
  assert.throws(
    () => readOwnershipJournal(rows([birth, birth])),
    /Duplicate ownership event identity/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([birth, { ...birth, value: { pid: 2, birth: "1" } }])),
    /Duplicate ownership event identity/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([birth, { ...birth, version: 2, id: "birth:2/2" }])),
    /Mixed ownership journal formats/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([{ ...birth, extra: true }])),
    /Unknown ownership journal row fields/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([{ ...birth, version: 4 }])),
    /Malformed ownership journal row/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([birth, processSet])),
    /Unknown or mismatched ownership reference/,
  );
  assert.throws(
    () => readOwnershipJournal(rows([{ ...processSet, value: ["process-observation:missing"] }])),
    /Unknown or mismatched ownership reference/,
  );
  const publication = { receipt: {}, ownershipEvents: [birth], journalPublishedBeforeSnapshot: [] };
  for (const ids of [["birth:unknown"], [birth.id, birth.id]]) {
    assert.throws(
      () =>
        readSnapshotReceipt(
          encodeOwnershipSnapshot({ ...publication, journalPublishedBeforeSnapshot: ids }),
        ),
      /Invalid ownership snapshot publication references/,
    );
  }
  assert.throws(
    () =>
      readSnapshotReceipt(
        encodeOwnershipSnapshot({ ...publication, ownershipEvents: [birth, processSet] }),
      ),
    /Unknown or mismatched ownership reference/,
  );
  const observation = {
    version: 3,
    id: "process-observation:test",
    kind: "process-observation",
    monotonicNs: "2",
    value: { expected: birth.id },
  };
  assert.throws(
    () => readOwnershipJournal(rows([observation, birth])),
    /Forward ownership journal reference/,
  );
}
