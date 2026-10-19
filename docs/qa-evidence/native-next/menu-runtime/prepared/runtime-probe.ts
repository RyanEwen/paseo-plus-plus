import { verifyFailurePaintSelection } from "./runtime-failure-paint-probe.ts";
import { verifyOwnershipJournalVolume } from "./runtime-journal-probe.ts";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { observeConnection } from "./runtime-sockets.ts";
import type { RuntimeReceipt } from "./runtime-types.ts";
import type { createRuntimeControl } from "./runtime-control.ts";

/** Create a tiny diagnostic in the existing wrapper, never the native app/display.
 * It publishes one real loopback port before launching one disposable Node child.
 * The owner uses the same control gate and awaited cleanup as its native path.
 */
export async function createLifecycleProbe(options: {
  mode: string;
  server?: net.Server;
  root: string;
  runtimeRoot: string;
  out: string;
  control: ReturnType<typeof createRuntimeControl>;
  recordCreatedPorts(): void;
  trackChild(child: import("node:child_process").ChildProcess, role: string): void;
  receipt: RuntimeReceipt;
  retainServer(server: net.Server): void;
}) {
  const {
    mode,
    root,
    runtimeRoot,
    out,
    control,
    recordCreatedPorts,
    trackChild,
    receipt,
    retainServer,
  } = options;
  if (process.env.PASEO_QA_JOURNAL_VOLUME === "1") {
    receipt.journalVolumeProbe = verifyOwnershipJournalVolume(out);
    receipt.failurePaintProbe = await verifyFailurePaintSelection(out, root);
  }
  fs.writeFileSync(path.join(runtimeRoot, "diagnostic.marker"), "owned fixture only\n");
  const server = options.server ?? net.createServer();
  retainServer(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Diagnostic port admission failed");
  fs.writeFileSync(
    path.join(out, "runtime-context.json"),
    JSON.stringify({ diagnosticPort: address.port }) + "\n",
  );
  recordCreatedPorts();
  receipt.diagnosticConnectionBeforeStop = await observeConnection(address.port, 500);
  if (receipt.diagnosticConnectionBeforeStop.outcome !== "connected") {
    throw new Error("Owned live diagnostic port did not connect before stop");
  }
  control.throwIfStopped();
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    detached: true,
    stdio: "ignore",
  });
  child.once("error", (error) => control.requestStop("child-error", error));
  trackChild(child, "controlled-node");
  const injection =
    mode === "cancel"
      ? setTimeout(
          control.guard("injection-error", () => process.kill(process.pid, "SIGTERM")),
          50,
        )
      : undefined;
  return { child, injection };
}
