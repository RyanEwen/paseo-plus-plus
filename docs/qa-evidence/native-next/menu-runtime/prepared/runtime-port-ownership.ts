import fs from "node:fs";
import { observeProcessIdentity } from "./runtime-process.ts";
import type {
  ListeningSocket,
  ListenerSnapshot,
  PortOwnerAdmission,
  ProcessIdentity,
  OwnershipIssue,
} from "./runtime-types.ts";

/** Read the kernel tables once per observation round. Callers retain only their
 * explicitly published ports; other local listeners are never recorded or acted on.
 */
export function readListeningSockets(): ListeningSocket[] {
  return ["tcp", "tcp6"].flatMap((table) =>
    fs
      .readFileSync(`/proc/net/${table}`, "utf8")
      .trim()
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((fields) => fields[3] === "0A")
      .map((fields) => ({
        port: Number.parseInt(fields[1].split(":")[1], 16),
        address: fields[1].split(":")[0],
        inode: fields[9],
      })),
  );
}

/** Preserve the actual permission/IO outcome. Missing evidence never means absent. */
function issue(error: unknown, file?: string): OwnershipIssue {
  const cause = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
  return { code: cause?.code, message: String(error), path: file };
}

function emptySnapshot(port: number): ListenerSnapshot {
  return {
    port,
    atMonotonicNs: process.hrtime.bigint().toString(),
    listeners: [],
    processes: [],
    ownership: "unknown",
    issues: [],
    descriptorChecks: [],
  };
}

function matchingBirth(snapshot: ListenerSnapshot, expected: ProcessIdentity): boolean {
  const observation = observeProcessIdentity(expected.pid);
  snapshot.processes.push({ expected, ...observation });
  if (observation.actual?.birth === expected.birth) return true;
  snapshot.issues!.push(
    observation.readError ?? { message: "Expected port owner PID birth does not match" },
  );
  return false;
}

/** Admit only one explicitly launched role/PID/birth against actual listening
 * inodes. The directory handle stays open during enumeration (including self)
 * so the observer does not manufacture an ENOENT for its own directory FD.
 * Every descriptor error stays UNKNOWN; no other PID is searched as a fallback.
 */
export function admitListeningOwner(
  name: string,
  port: number,
  expected: ProcessIdentity,
  table: ListeningSocket[],
): { admission?: PortOwnerAdmission; snapshot: ListenerSnapshot } {
  const snapshot = emptySnapshot(port);
  const rows = table.filter((row) => row.port === port);
  snapshot.listeners = rows.map(({ address, inode }) => ({ address, inode, ownedBy: [] }));
  if (!rows.length) return { snapshot };
  if (
    rows.some(({ address }) => !["0100007F", "00000000000000000000000001000000"].includes(address))
  ) {
    snapshot.issues!.push({ message: "Published listener is not exclusively loopback" });
    return { snapshot };
  }
  if (!matchingBirth(snapshot, expected)) return { snapshot };
  const missing = new Set(rows.map((row) => row.inode));
  const descriptors: { fd: string; inode: string }[] = [];
  const directoryPath = `/proc/${expected.pid}/fd`;
  let directory: fs.Dir | undefined;
  let observedPath = directoryPath;
  try {
    directory = fs.opendirSync(directoryPath);
    for (let entry = directory.readSync(); entry && missing.size; entry = directory.readSync()) {
      if (!/^\d+$/.test(entry.name)) continue;
      const file = `${directoryPath}/${entry.name}`;
      observedPath = file;
      const target = fs.readlinkSync(file);
      const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1];
      if (!inode || !missing.has(inode)) continue;
      descriptors.push({ fd: entry.name, inode });
      snapshot.descriptorChecks!.push({ fd: entry.name, inode, target });
      missing.delete(inode);
    }
  } catch (error) {
    snapshot.issues!.push(issue(error, observedPath));
  } finally {
    try {
      directory?.closeSync();
    } catch (error) {
      snapshot.issues!.push(issue(error, directoryPath));
    }
  }
  if (!matchingBirth(snapshot, expected) || missing.size || snapshot.issues!.length) {
    if (missing.size)
      snapshot.issues!.push({
        message: "Listening inode not found in the explicit owner descriptors",
      });
    return { snapshot };
  }
  const admission = {
    name,
    port,
    identity: expected,
    descriptors,
    admittedMonotonicNs: process.hrtime.bigint().toString(),
  };
  snapshot.listeners = rows.map(({ address, inode }) => ({ address, inode, ownedBy: [expected] }));
  snapshot.ownership = "owned";
  return { admission, snapshot };
}

/** Observe only previously admitted descriptors for the inodes still listening.
 * A foreign/rebound inode, unreadable FD or changed birth remains UNKNOWN. This
 * function never connects, signals, discovers another PID or broadens candidates.
 * readDescriptor is a narrow controlled EACCES fault seam, not production fallback.
 */
export function snapshotAdmittedPort(
  port: number,
  admission: PortOwnerAdmission | undefined,
  table: ListeningSocket[],
  readDescriptor: (file: string) => string = fs.readlinkSync,
): ListenerSnapshot {
  const snapshot = emptySnapshot(port);
  const rows = table.filter((row) => row.port === port);
  snapshot.listeners = rows.map(({ address, inode }) => ({ address, inode, ownedBy: [] }));
  if (!admission || admission.port !== port) {
    snapshot.issues!.push({ message: "Published port has no exact owner admission" });
    return snapshot;
  }
  if (
    !Number.isInteger(admission.identity.pid) ||
    admission.identity.pid <= 0 ||
    !/^\d+$/.test(admission.identity.birth) ||
    !admission.descriptors.length ||
    admission.descriptors.some(({ fd, inode }) => !/^\d+$/.test(fd) || !/^\d+$/.test(inode))
  ) {
    snapshot.issues!.push({ message: "Malformed exact owner admission" });
    return snapshot;
  }
  if (!rows.length) {
    snapshot.ownership = "absent";
    return snapshot;
  }
  if (
    rows.some(({ address }) => !["0100007F", "00000000000000000000000001000000"].includes(address))
  ) {
    snapshot.issues!.push({ message: "Admitted listener is no longer exclusively loopback" });
    return snapshot;
  }
  const relevant = admission.descriptors.filter((descriptor) =>
    rows.some((row) => row.inode === descriptor.inode),
  );
  if (rows.some((row) => !relevant.some((descriptor) => descriptor.inode === row.inode))) {
    snapshot.issues!.push({
      message: "Listener inode differs from its admitted owner; foreign/rebound is unverified",
    });
    return snapshot;
  }
  if (!matchingBirth(snapshot, admission.identity)) return snapshot;
  for (const descriptor of relevant) {
    const file = `/proc/${admission.identity.pid}/fd/${descriptor.fd}`;
    try {
      const target = readDescriptor(file);
      snapshot.descriptorChecks!.push({ ...descriptor, target });
      if (target !== `socket:[${descriptor.inode}]`)
        snapshot.issues!.push({ message: "Admitted descriptor inode changed", path: file });
    } catch (error) {
      const failure = issue(error, file);
      snapshot.descriptorChecks!.push({ ...descriptor, error: failure });
      snapshot.issues!.push(failure);
    }
  }
  if (!matchingBirth(snapshot, admission.identity) || snapshot.issues!.length) return snapshot;
  snapshot.listeners = rows.map(({ address, inode }) => ({
    address,
    inode,
    ownedBy: [admission.identity],
  }));
  snapshot.ownership = "owned";
  return snapshot;
}

/** One table read for a whole round, without inspecting unrelated owned processes. */
export function snapshotPublishedPorts(
  ports: { name: string; port: number }[],
  admissions: PortOwnerAdmission[],
): ListenerSnapshot[] {
  const table = readListeningSockets();
  return ports.map(({ name, port }) =>
    snapshotAdmittedPort(
      port,
      admissions.find((entry) => entry.name === name && entry.port === port),
      table,
    ),
  );
}
