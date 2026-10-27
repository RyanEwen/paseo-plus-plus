import fs from "node:fs";
import net from "node:net";
import { readListeningSockets, snapshotAdmittedPort } from "./runtime-port-ownership.ts";
import type { ConnectObservation, FinalizationContext, PortReceipt } from "./runtime-types.ts";

/** One raw loopback connect observation. Only ECONNREFUSED establishes refusal.
 * Destroy our socket on every outcome; preserve timeout and every other error as
 * their actual results, never translating them into a closed-port claim.
 */
export async function observeConnection(
  port: number,
  timeoutMs: number,
): Promise<ConnectObservation> {
  const startedMonotonicNs = process.hrtime.bigint().toString();
  const socket = new net.Socket();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<ConnectObservation>((resolve) => {
      let settled = false;
      const finish = (
        observation: Omit<ConnectObservation, "startedMonotonicNs" | "endedMonotonicNs">,
      ) => {
        if (settled) return;
        settled = true;
        resolve({
          ...observation,
          startedMonotonicNs,
          endedMonotonicNs: process.hrtime.bigint().toString(),
        });
      };
      timer = setTimeout(() => finish({ outcome: "timeout" }), Math.max(1, timeoutMs));
      socket.once("connect", () => finish({ outcome: "connected" }));
      socket.once("error", (error: NodeJS.ErrnoException) =>
        finish({
          outcome: "error",
          code: error.code,
          errno: error.errno,
          syscall: error.syscall,
          message: error.message.slice(0, 1024),
        }),
      );
      try {
        socket.connect({ host: "127.0.0.1", port });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        const cause = error as NodeJS.ErrnoException;
        finish({
          outcome: "error",
          code: cause.code,
          errno: cause.errno,
          syscall: cause.syscall,
          message: cause.message.slice(0, 1024),
        });
      }
    });
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

/** Validate only the fixture's published port inventory, without default ports. */
export function readPublishedPorts(file: string): { name: string; port: number }[] {
  if (!fs.existsSync(file)) return [];
  const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Malformed runtime context");
  const published = value as Record<string, unknown>;
  const result: { name: string; port: number }[] = [];
  function add(name: string, port: unknown) {
    if (typeof port !== "number" || !Number.isInteger(port) || port <= 0 || port > 65535)
      throw new Error(`Invalid owned port: ${name}`);
    result.push({ name, port });
  }
  for (const [name, port] of Object.entries(published)) if (name.endsWith("Port")) add(name, port);
  if (published.targetUrl !== undefined) {
    if (typeof published.targetUrl !== "string")
      throw new Error("Invalid owned target URL metadata");
    add("targetPort", Number(new URL(published.targetUrl).port));
  }
  return result;
}

/** One post-close connection per fixture port; missing/refused evidence fails.
 * A rebound or unattributed listener is recorded without connecting or signaling.
 */
export async function verifyFixturePorts(context: FinalizationContext, remaining: () => number) {
  const named = readPublishedPorts(context.out + "/runtime-context.json");
  context.receipt.ports = [];
  const tableBefore = readListeningSockets();
  for (const { name, port } of named) {
    const admission = context.receipt.portOwnerAdmissions?.find(
      (entry) => entry.name === name && entry.port === port,
    );
    const listenerBefore = snapshotAdmittedPort(port, admission, tableBefore);
    const record: PortReceipt = { name, port, refused: false, listenerBefore };
    context.receipt.ports.push(record);
    if (listenerBefore.ownership !== "absent") {
      record.notAttemptedReason =
        "Listener present or ownership UNKNOWN; no connection or signal attempted";
    } else if (remaining() < 1) {
      record.notAttemptedReason = "Global cleanup deadline exhausted";
    } else {
      record.observation = await observeConnection(port, Math.min(500, remaining()));
      record.refused =
        record.observation.outcome === "error" && record.observation.code === "ECONNREFUSED";
    }
  }
  const tableAfter = readListeningSockets();
  for (const record of context.receipt.ports) {
    const admission = context.receipt.portOwnerAdmissions?.find(
      (entry) => entry.name === record.name && entry.port === record.port,
    );
    record.listenerAfter = snapshotAdmittedPort(record.port, admission, tableAfter);
    if (record.listenerAfter.ownership !== "absent") record.refused = false;
  }
  if (context.receipt.ports.some((port) => !port.refused))
    throw new Error("Named fixture TCP port remains open or unknown");
}
