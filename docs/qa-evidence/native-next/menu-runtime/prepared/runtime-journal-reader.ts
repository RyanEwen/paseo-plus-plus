/** Private QA journal formats: v2 stores process-reference arrays per snapshot;
 * v3 references one interned process-observation-set. Neither is process authority.
 */
export interface OwnershipEvent {
  version: 2 | 3;
  id: string;
  kind: string;
  monotonicNs: string;
  value: unknown;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Malformed ownership event value");
  return value as Record<string, unknown>;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Malformed ownership event references");
  return value;
}

/** Validate the versioned row envelope before publishing its ID into the reader. */
function readEvent(line: string): OwnershipEvent {
  const kinds = new Set([
    "birth",
    "resources",
    "checkpoint",
    "port-created",
    "child-registered",
    "child-exit",
    "child-close",
    "child-error",
    "process-observation",
    "process-observation-set",
    "listener",
    "listener-snapshot",
    "port-result",
    "finalization",
    "connection-before-stop",
    "stop",
    "cleanup-step",
    "port-owner-admitted",
    "allocation-race",
  ]);
  const source = record(JSON.parse(line));
  if (Object.keys(source).sort().join() !== "id,kind,monotonicNs,value,version")
    throw new Error("Unknown ownership journal row fields");
  if (
    (source.version !== 2 && source.version !== 3) ||
    typeof source.id !== "string" ||
    typeof source.kind !== "string" ||
    !kinds.has(source.kind) ||
    typeof source.monotonicNs !== "string" ||
    !/^\d+$/.test(source.monotonicNs) ||
    !source.id.startsWith(source.kind + ":") ||
    !("value" in source)
  )
    throw new Error("Malformed ownership journal row");
  return {
    version: source.version,
    id: source.id,
    kind: source.kind,
    monotonicNs: source.monotonicNs,
    value: source.value,
  };
}

/** Validate every row/reference, including unreferenced definitions, before
 * recovering values. Reject duplicate IDs, mixed formats and wrong-kind targets.
 * Historical v2 files remain untouched and are read using their explicit schema.
 */
export function readOwnershipJournal(text: string) {
  const events: OwnershipEvent[] = [];
  const byId = new Map<string, OwnershipEvent>();
  for (const line of text.split("\n").filter(Boolean)) {
    const event = readEvent(line);
    if (byId.has(event.id)) throw new Error("Duplicate ownership event identity");
    if (events.length && events[0].version !== event.version)
      throw new Error("Mixed ownership journal formats");
    events.push(event);
    byId.set(event.id, event);
  }
  const positions = new Map(events.map((event, index) => [event.id, index]));
  const reference = (value: unknown, kind: string, owner?: OwnershipEvent): OwnershipEvent => {
    if (typeof value !== "string") throw new Error("Malformed ownership reference");
    const target = byId.get(value);
    if (!target || target.kind !== kind)
      throw new Error("Unknown or mismatched ownership reference");
    if (owner && positions.get(target.id)! >= positions.get(owner.id)!)
      throw new Error("Forward ownership journal reference");
    return target;
  };
  const processReferences = (event: OwnershipEvent, value: Record<string, unknown>) => {
    if (event.version === 2) {
      if ("processSet" in value) throw new Error("Version2 snapshot has version3 references");
      return array(value.processes);
    }
    if ("processes" in value) throw new Error("Version3 snapshot has ambiguous process references");
    return array(reference(value.processSet, "process-observation-set", event).value);
  };
  function validateEvent(event: OwnershipEvent) {
    if (event.kind === "process-observation-set") {
      if (event.version !== 3) throw new Error("Version2 journal cannot define process sets");
      for (const member of array(event.value)) reference(member, "process-observation", event);
      return;
    }
    const value = record(event.value);
    if (event.kind === "allocation-race") reference(value.identity, "birth", event);
    if (event.kind === "child-registered") reference(value.identity, "birth", event);
    if (event.kind === "child-exit" || event.kind === "child-close")
      reference(event.id.slice(event.kind.length + 1), "child-registered", event);
    if (event.kind === "process-observation") reference(value.expected, "birth", event);
    if (event.kind === "listener")
      for (const member of array(value.ownedBy)) reference(member, "birth", event);
    if (event.kind === "listener-snapshot") {
      for (const member of processReferences(event, value))
        reference(member, "process-observation", event);
      for (const member of array(value.listeners)) reference(member, "listener", event);
    }
    if (event.kind === "port-result") {
      for (const field of ["listenerBefore", "listenerAfter"])
        if (field in value) reference(value[field], "listener-snapshot", event);
    }
    if (event.kind === "finalization")
      for (const member of array(value.ports)) reference(member, "listener-snapshot", event);
  }
  for (const event of events) validateEvent(event);
  return {
    events,
    /** Expand a snapshot's exact JSON values without losing ordering or errors. */
    snapshot(id: string): Record<string, unknown> {
      const event = reference(id, "listener-snapshot");
      const value = record(event.value);
      const { processes: _legacy, processSet: _set, listeners: _listeners, ...details } = value;
      const processes = processReferences(event, value).map((member) => {
        const observation = record(reference(member, "process-observation").value);
        return Object.assign({}, observation, {
          expected: reference(observation.expected, "birth").value,
        });
      });
      const listeners = array(value.listeners).map((member) => {
        const listener = record(reference(member, "listener").value);
        return Object.assign({}, listener, {
          ownedBy: array(listener.ownedBy).map((owner) => reference(owner, "birth").value),
        });
      });
      return { ...details, processes, listeners };
    },
  };
}
