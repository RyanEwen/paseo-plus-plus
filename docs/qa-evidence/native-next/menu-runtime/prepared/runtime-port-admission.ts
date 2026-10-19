import fs from "node:fs";
import path from "node:path";
import { readProcessIdentity } from "./runtime-process.ts";
import { readPublishedPorts } from "./runtime-sockets.ts";
import { readListeningSockets, admitListeningOwner } from "./runtime-port-ownership.ts";
import type { RuntimeContext, ProcessIdentity } from "./runtime-types.ts";

type AdmissionContext = Pick<RuntimeContext, "out" | "receipt" | "persist">;

/** Accept complete launch records only. A partial last append has no admission
 * authority; if it never completes, the port remains UNKNOWN at final verification.
 * Candidate roles are explicit and must also have an already owned process birth.
 */
function launchedRole(context: AdmissionContext, role: string): ProcessIdentity | undefined {
  const file = path.join(context.out, "owned-process-births.jsonl");
  if (!fs.existsSync(file)) return undefined;
  const text = fs.readFileSync(file, "utf8");
  const complete = text.slice(0, text.lastIndexOf("\n") + 1).trim();
  let candidate: ProcessIdentity | undefined;
  for (const line of complete.split("\n").filter(Boolean)) {
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Malformed fixture launch identity");
    const entry = value as Record<string, unknown>;
    if (entry.name !== role) continue;
    if (
      !Number.isInteger(entry.pid) ||
      typeof entry.pid !== "number" ||
      entry.pid <= 0 ||
      typeof entry.birthStat !== "string"
    )
      throw new Error("Malformed fixture role birth");
    const marker = entry.birthStat.lastIndexOf(") ");
    if (marker < 0 || Number(entry.birthStat.slice(0, entry.birthStat.indexOf(" "))) !== entry.pid)
      throw new Error("Fixture role PID does not match birth record");
    const birth = entry.birthStat.slice(marker + 2).split(" ")[19];
    if (!/^\d+$/.test(birth)) throw new Error("Malformed fixture process birth");
    const known = context.receipt.ownedBirths.find(
      (identity) => identity.pid === entry.pid && identity.birth === birth,
    );
    if (!known) continue;
    if (candidate && (candidate.pid !== known.pid || candidate.birth !== known.birth))
      throw new Error("Fixture port role identity changed");
    candidate = known;
  }
  return candidate;
}

/** Reserved ports are not owned listeners. Only the matching launch role can
 * become a candidate; Metro's temporary reservation is never admitted as Expo.
 */
function expectedOwner(context: AdmissionContext, name: string): ProcessIdentity | undefined {
  if (name === "diagnosticPort") return readProcessIdentity(process.pid);
  if (name === "targetPort")
    return context.receipt.childLifecycles.find((child) => child.role === "native-journey")
      ?.identity;
  if (name === "metroPort")
    return context.receipt.childLifecycles.find((child) => child.role === "metro")?.identity;
  if (name === "daemonPort") return launchedRole(context, "daemon");
  if (name === "expoPort") return launchedRole(context, "metro");
  if (name === "cdpPort" || name === "inspectorPort") return launchedRole(context, "desktop");
  return undefined;
}

/** Observe explicit pending roles without broadening PID discovery. A missing
 * role/listener stays unadmitted, never PASS. Actual descriptor/identity failures
 * are saved then fail immediately; final verification rejects missing admission.
 */
export function recordPublishedPortOwners(context: AdmissionContext): void {
  const named = readPublishedPorts(path.join(context.out, "runtime-context.json"));
  const admissions = (context.receipt.portOwnerAdmissions ??= []);
  const pending = named.filter(
    ({ name, port }) => !admissions.some((entry) => entry.name === name && entry.port === port),
  );
  if (!pending.length) return;
  const table = readListeningSockets();
  for (const { name, port } of pending) {
    const expected = expectedOwner(context, name);
    if (!expected || !table.some((row) => row.port === port)) continue;
    const { admission, snapshot } = admitListeningOwner(name, port, expected, table);
    if (!admission) {
      (context.receipt.portAdmissionFailures ??= []).push(snapshot);
      context.persist("port-owner-admission-failed");
      throw new Error("Explicit fixture port owner could not be admitted");
    }
    admissions.push(admission);
    context.persist("port-owner-admitted");
  }
}
