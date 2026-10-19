import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { readListeningSockets, snapshotAdmittedPort } from "./runtime-port-ownership.ts";
import { readPublishedPorts } from "./runtime-sockets.ts";
import type { RuntimeContext } from "./runtime-types.ts";

/** Exercise the already-owned live diagnostic port, then an actual new listener
 * on that port with a different inode. The rebound is fixture-owned in this same
 * process, but intentionally has NO admission. This proves the admission boundary,
 * not observation of or permission to operate another user's process/listener.
 * Only the existing finalizer closes the retained rebound server; the validator
 * never connects to or signals it. No historical identity enters this function.
 */
export async function verifyPortOwnership(context: RuntimeContext) {
  const { receipt, resources, out, persist, control } = context;
  const published = readPublishedPorts(path.join(out, "runtime-context.json"));
  const port = published.find((item) => item.name === "diagnosticPort")?.port;
  const admission = receipt.portOwnerAdmissions?.find(
    (item) => item.name === "diagnosticPort" && item.port === port,
  );
  assert(port && admission);
  const original = resources.diagnosticServer;
  assert(original);
  const before = readListeningSockets();
  assert.equal(snapshotAdmittedPort(port, admission, before).ownership, "owned");
  let descriptorReads = 0;
  const denied = snapshotAdmittedPort(port, admission, before, () => {
    descriptorReads++;
    throw Object.assign(new Error("controlled descriptor read denied"), { code: "EACCES" });
  });
  assert.equal(denied.ownership, "unknown");
  assert(descriptorReads > 0 && descriptorReads <= admission.descriptors.length);
  assert(denied.issues?.some((item) => item.code === "EACCES"));
  assert.equal(
    snapshotAdmittedPort(
      port,
      { ...admission, identity: { ...admission.identity, birth: "0" } },
      before,
    ).ownership,
    "unknown",
  );
  assert.equal(snapshotAdmittedPort(port, undefined, before).ownership, "unknown");
  assert.equal(
    snapshotAdmittedPort(
      port,
      { ...admission, descriptors: [{ fd: "../stat", inode: "0" }] },
      before,
    ).ownership,
    "unknown",
  );
  receipt.portOwnershipPreRebind = {
    admitted: admission,
    actual: snapshotAdmittedPort(port, admission, before),
    denied,
    descriptorReads,
  };
  persist("port-probe-before-rebind");
  control.throwIfStopped();
  await new Promise<void>((resolve, reject) =>
    original.close((error) => (error ? reject(error) : resolve())),
  );
  control.throwIfStopped();
  const rebound = net.createServer();
  // Retain before the first async operation, using the same finalization authority.
  resources.diagnosticServer = rebound;
  await new Promise<void>((resolve, reject) => {
    rebound.once("error", reject);
    rebound.listen(port, "127.0.0.1", resolve);
  });
  control.throwIfStopped();
  let forbiddenDescriptorReads = 0;
  const after = snapshotAdmittedPort(port, admission, readListeningSockets(), () => {
    forbiddenDescriptorReads++;
    throw new Error("A rebound must not cause an admitted-FD read");
  });
  assert.equal(after.ownership, "unknown");
  assert.equal(forbiddenDescriptorReads, 0);
  assert(after.listeners.length > 0);
  assert(
    after.listeners.every((row) => !admission.descriptors.some((item) => item.inode === row.inode)),
  );
  receipt.portOwnershipRebind = {
    snapshot: after,
    forbiddenDescriptorReads,
    connectionAttempted: false,
    signalAttempted: false,
    scope: "Actual fixture-owned same-process rebind; not a foreign host process",
  };
  persist("port-probe-rebound-rejected");
  return {
    actualOwnedBaseline: true,
    missingAdmissionUnknown: true,
    changedBirthUnknown: true,
    malformedDescriptorUnknown: true,
    injectedEaccesUnknown: true,
    reboundUnknown: true,
    descriptorReads,
    forbiddenDescriptorReads,
  };
}
