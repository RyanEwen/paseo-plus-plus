import { readOwnershipJournal } from "./runtime-journal-reader.ts";

/** The private receipt is JSON data. Intern containers only; preserve every JSON
 * value and order without supporting arbitrary JS graphs or Error prototypes.
 */
type Primitive = string | number | boolean | null;
type JsonValue = Primitive | JsonValue[] | { [key: string]: JsonValue };
type Reference = Primitive | { ref: number };
type SnapshotNode =
  | { kind: "array"; items: Reference[] }
  | { kind: "object"; entries: [string, Reference][] };
const format = "paseo-owned-receipt/1";

/** Narrow JSON primitives explicitly, including when a standalone fixture check
 * does not enable strictNullChecks. Nonfinite numbers remain invalid references.
 */
function isPrimitive(value: unknown): value is Primitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

/** Build a self-contained, deterministic JSON DAG. Child references always point
 * backwards, so validation needs no cycle detector or external dictionaries.
 */
export function encodeOwnershipSnapshot(payload: unknown): string {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new Error("Ownership snapshot requires a JSON value");
  const value: JsonValue = JSON.parse(serialized);
  const nodes: SnapshotNode[] = [];
  const interned = new Map<string, number>();
  function encode(item: JsonValue): Reference {
    if (isPrimitive(item)) return item;
    const node: SnapshotNode = Array.isArray(item)
      ? { kind: "array", items: item.map(encode) }
      : {
          kind: "object",
          entries: Object.entries(item).map(([key, child]) => [key, encode(child)]),
        };
    const key = JSON.stringify(node);
    let index = interned.get(key);
    if (index === undefined) {
      index = nodes.length;
      nodes.push(node);
      interned.set(key, index);
    }
    return { ref: index };
  }
  const root = encode(value);
  return JSON.stringify({ format, root, nodes }) + "\n";
}

/** Validate a container reference before any dictionary lookup. */
function readReferenceIndex(reference: unknown, before: number): number {
  if (!reference || typeof reference !== "object" || Array.isArray(reference))
    throw new Error("Invalid ownership snapshot reference");
  const value = reference as Record<string, unknown>;
  if (
    Object.keys(value).join() !== "ref" ||
    !Number.isInteger(value.ref) ||
    typeof value.ref !== "number" ||
    value.ref < 0 ||
    value.ref >= before
  ) {
    throw new Error("Invalid ownership snapshot reference");
  }
  return value.ref;
}

/** Recover only this explicit format. Reject malformed, forward, cyclic, missing
 * and extra-field references. Expand each occurrence into independent JSON values,
 * so modifying a recovered current field cannot rewrite a historical observation.
 */
export function decodeOwnershipSnapshot(text: string): JsonValue {
  const envelope: unknown = JSON.parse(text);
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope))
    throw new Error("Malformed ownership snapshot");
  const source = envelope as Record<string, unknown>;
  if (
    source.format !== format ||
    !Array.isArray(source.nodes) ||
    Object.keys(source).sort().join() !== "format,nodes,root"
  ) {
    throw new Error("Unsupported ownership snapshot format");
  }
  const nodes: unknown[] = source.nodes;
  function decode(reference: unknown, before: number): JsonValue {
    if (isPrimitive(reference)) return reference;
    const index = readReferenceIndex(reference, before);
    const node = nodes[index];
    if (!node || typeof node !== "object" || Array.isArray(node))
      throw new Error("Malformed ownership snapshot node");
    const entry = node as Record<string, unknown>;
    if (
      entry.kind === "array" &&
      Object.keys(entry).sort().join() === "items,kind" &&
      Array.isArray(entry.items)
    ) {
      return entry.items.map((child) => decode(child, index));
    }
    if (
      entry.kind !== "object" ||
      Object.keys(entry).sort().join() !== "entries,kind" ||
      !Array.isArray(entry.entries)
    ) {
      throw new Error("Malformed ownership snapshot node");
    }
    const keys = new Set<string>();
    const entries: [string, JsonValue][] = entry.entries.map((pair: unknown) => {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        keys.has(pair[0])
      )
        throw new Error("Malformed ownership snapshot object");
      keys.add(pair[0]);
      return [pair[0], decode(pair[1], index)];
    });
    return Object.fromEntries(entries);
  }
  // Validate even unreachable definitions, not only the root's reachable subset.
  for (let index = 0; index < nodes.length; index++) decode({ ref: index }, index + 1);
  return decode(source.root, nodes.length);
}

/** Read current receipt values while retaining the full event/publication payload. */
export function readSnapshotReceipt(text: string): JsonValue {
  const payload = decodeOwnershipSnapshot(text);
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("receipt" in payload))
    throw new Error("Ownership snapshot receipt missing");
  if (
    !Array.isArray(payload.ownershipEvents) ||
    !Array.isArray(payload.journalPublishedBeforeSnapshot)
  )
    throw new Error("Ownership snapshot publication data missing");
  const journal = readOwnershipJournal(
    payload.ownershipEvents.map((event) => JSON.stringify(event)).join("\n") + "\n",
  );
  if (journal.events.some((event) => event.version !== 3))
    throw new Error("Ownership snapshot requires version3 events");
  const published = payload.journalPublishedBeforeSnapshot;
  if (
    published.length > journal.events.length ||
    published.some((id, index) => typeof id !== "string" || journal.events[index].id !== id)
  ) {
    throw new Error("Invalid ownership snapshot publication references");
  }
  return payload.receipt;
}

/** Recover the complete ordered ownership log alongside the last full receipt.
 * A snapshot can contain its still-pending append batch. Require identical common
 * prefixes, retain that batch without calling it journal-fsynced, and validate all
 * tail references against the self-contained journal. This data never authorizes
 * signaling without the existing current-birth/role checks.
 */
export function readOwnershipRecovery(snapshotText: string, journalText: string) {
  const receipt = readSnapshotReceipt(snapshotText);
  const payload = decodeOwnershipSnapshot(snapshotText);
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !Array.isArray(payload.ownershipEvents) ||
    !Array.isArray(payload.journalPublishedBeforeSnapshot)
  ) {
    throw new Error("Ownership recovery snapshot missing");
  }
  const snapshotEvents = readOwnershipJournal(
    payload.ownershipEvents.map((event) => JSON.stringify(event)).join("\n") + "\n",
  ).events;
  const journalEvents = readOwnershipJournal(journalText).events;
  if (journalEvents.some((event) => event.version !== 3))
    throw new Error("Ownership recovery requires version3 journal");
  if (journalEvents.length < payload.journalPublishedBeforeSnapshot.length)
    throw new Error("Ownership recovery journal lost its attested prefix");
  for (let index = 0; index < Math.min(snapshotEvents.length, journalEvents.length); index++) {
    if (JSON.stringify(snapshotEvents[index]) !== JSON.stringify(journalEvents[index]))
      throw new Error("Ownership recovery prefix conflict");
  }
  const combined = journalEvents.length > snapshotEvents.length ? journalEvents : snapshotEvents;
  const events = readOwnershipJournal(
    combined.map((event) => JSON.stringify(event)).join("\n") + "\n",
  ).events;
  return {
    receipt,
    events,
    journalTail: journalEvents.slice(snapshotEvents.length),
    snapshotOnlyPendingEvents: snapshotEvents.slice(journalEvents.length),
    snapshotAttestedJournalIds: payload.journalPublishedBeforeSnapshot,
  };
}
