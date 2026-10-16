import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { WebSocketServer, WebSocket } from "ws";
import { admitOwnedWindowInspector, fixtureProcessBirth } from "./fixture-inspector.mjs";
import {
  runFixtureScope,
  fixtureStep,
  runFiniteFixtureCleanup,
  needsOwnedFixtureTeardown,
} from "./fixture-operations.mjs";
import { createMenuProbe } from "./native-pane-menu-probe.electron.mjs";

/** Require finite rejection; a successful or differently failed operation fails the case. */
async function rejectCase(
  operation,
  predicate = (error) => String(error).includes("Fixture operation stopped"),
) {
  const started = performance.now();
  try {
    await operation();
  } catch (error) {
    if (!predicate(error)) throw error;
    if (performance.now() - started > 1000)
      throw new Error("Controlled finite rejection exceeded its observed bound", { cause: error });
    return { rejected: true, elapsedMs: performance.now() - started, error: String(error) };
  }
  throw new Error("Controlled finite operation unexpectedly succeeded");
}

/** Create only a disposable HTTP/WebSocket fixture, never an Electron substitute.
 * Replies are explicit test identity envelopes, not evaluated JavaScript. Real
 * transport, timeout and cancellation paths use the actual inspector client.
 * The existing wrapper retains and starts this one server before any request.
 */
export function createFiniteOperationsProbe(onError, assertRunning) {
  const state = {
    mode: "normal",
    port: 0,
    runtimeRequests: 0,
    onRequest: undefined,
    heldReply: undefined,
  };
  const sockets = new Set();
  const server = createServer((request, response) => {
    if (state.mode === "discovery-stall") return;
    if (request.url !== "/json/list") {
      response.writeHead(404).end();
      return;
    }
    const id = state.mode === "changed-target" ? "different-fixture" : "owned-fixture";
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify([
        { id, type: "node", webSocketDebuggerUrl: `ws://127.0.0.1:${state.port}/${id}` },
      ]),
    );
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  const webSockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    webSockets.handleUpgrade(request, socket, head, (connection) =>
      webSockets.emit("connection", connection),
    );
  });
  webSockets.on("error", onError);
  webSockets.on("connection", (socket) => {
    socket.on("error", () => undefined);
    socket.on("message", (data) => {
      try {
        const request = JSON.parse(data.toString());
        state.runtimeRequests++;
        state.onRequest?.();
        if (state.mode === "response-stall") return;
        if (state.mode === "socket-close") {
          socket.close();
          return;
        }
        const identity = { pid: process.pid, windowId: 73, contentsId: 74 };
        const value = request.params.expression.includes("getAllWindows")
          ? identity
          : {
              ...identity,
              contentsId: state.mode === "wrong-host" ? 75 : 74,
              value: { fixtureOnly: true },
            };
        const reply = {
          id: state.mode === "wrong-request" ? request.id - 1 : request.id,
          result: { result: { value } },
        };
        if (state.mode === "late-response") {
          state.heldReply = {
            socket,
            reply,
            closed: new Promise((resolve) => socket.once("close", resolve)),
          };
          return;
        }
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply));
      } catch (error) {
        onError(error);
      }
    });
  });

  /** Stop only this server's actual sockets; the wrapper still awaits server.close. */
  function retire() {
    state.onRequest = undefined;
    for (const socket of webSockets.clients) socket.terminate();
    webSockets.close();
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections();
  }

  /** Verify isolated await/input guards. No real XTest or product menu is invoked. */
  async function lateLocator(artifactDir) {
    let release;
    let dispatched = 0;
    const locator = {
      boundingBox: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    };
    const probe = createMenuProbe({
      artifactDir,
      rootDir: "/unused-controlled-path",
      browserId: "controlled-only",
      nativeState: async () => ({ hostBounds: { x: 0, y: 0 } }),
      assert: (value, message) => {
        if (!value) throw new Error(message);
      },
      dispatchPrivateInput: async () => {
        dispatched++;
        return { stdout: "{}" };
      },
    });
    const rejection = await rejectCase(() =>
      runFixtureScope({ name: "controlled-late-locator", artifactDir, timeoutMs: 100 }, () =>
        probe.click(locator),
      ),
    );
    release({ x: 1, y: 1, width: 10, height: 10 });
    await new Promise((resolve) => setImmediate(resolve));
    if (dispatched !== 0) throw new Error("Cancelled locator dispatched private input");
    return {
      ...rejection,
      privateDispatchCount: dispatched,
      scope: "counter seam only; no native input claim",
    };
  }

  /** Run once through the existing wrapper after its listener/birth checkpoint. */
  async function verify(artifactDir) {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned finite listener not admitted");
    state.port = address.port;
    const owner = { pid: process.pid, birth: fixtureProcessBirth(process.pid) };
    const admit = () =>
      admitOwnedWindowInspector({
        port: state.port,
        owner,
        pageUrl: "http://fixture.invalid/owned",
        artifactDir,
      });
    async function expectRejected(operation, predicate) {
      assertRunning();
      const result = await rejectCase(operation, predicate);
      assertRunning();
      return result;
    }
    const cases = {};
    cases.lateLocator = await lateLocator(artifactDir);
    state.mode = "discovery-stall";
    cases.discoveryStall = await expectRejected(() =>
      runFixtureScope({ name: "controlled-discovery-stall", artifactDir, timeoutMs: 150 }, admit),
    );
    state.mode = "normal";
    const inspector = await admit();
    const invoke = (name, options = {}) =>
      runFixtureScope({ name, artifactDir, timeoutMs: 150, ...options }, () =>
        inspector(state.port),
      );
    state.mode = "socket-close";
    cases.socketClose = await expectRejected(
      () => invoke("controlled-socket-close"),
      (error) => String(error).includes("closed before its response"),
    );
    state.mode = "response-stall";
    cases.responseStall = await expectRejected(() => invoke("controlled-response-stall"));
    state.mode = "normal";
    const cancelled = new AbortController();
    state.onRequest = () => cancelled.abort(new Error("Controlled inspector cancellation"));
    cases.cancelled = await expectRejected(() =>
      invoke("controlled-inspector-cancel", { signal: cancelled.signal }),
    );
    state.onRequest = undefined;
    state.mode = "changed-target";
    const before = state.runtimeRequests;
    cases.changedTarget = await expectRejected(
      () => invoke("controlled-changed-target"),
      (error) => String(error).includes("target identity changed"),
    );
    if (state.runtimeRequests !== before)
      throw new Error("Changed inspector target received evaluation");
    state.mode = "wrong-host";
    cases.wrongHost = await expectRejected(
      () => invoke("controlled-wrong-host"),
      needsOwnedFixtureTeardown,
    );
    state.mode = "wrong-request";
    cases.oldRequestIgnored = await expectRejected(() => invoke("controlled-old-reply"));
    state.mode = "late-response";
    cases.lateReply = await expectRejected(() => invoke("controlled-held-reply"));
    const held = state.heldReply;
    if (!held) throw new Error("Controlled server never held an actual reply");
    const readyStateAtRelease = held.socket.readyState;
    if (held.socket.readyState === WebSocket.OPEN) held.socket.send(JSON.stringify(held.reply));
    await runFixtureScope(
      { name: "controlled-held-socket-retirement", artifactDir, timeoutMs: 150 },
      () => fixtureStep("held-socket-closed", () => held.closed),
    );
    state.mode = "normal";
    const fresh = await invoke("controlled-fresh-identity-after-late-reply");
    if (fresh?.fixtureOnly !== true)
      throw new Error("Fresh inspector reply was replaced by an old response");
    cases.lateReply.readyStateAtRelease = readyStateAtRelease;
    cases.lateReply.freshIdentityAccepted = true;
    let laterCleanupDispatch = 0;
    cases.stalledCleanup = await expectRejected(
      () =>
        runFiniteFixtureCleanup({ artifactDir, timeoutMs: 150, onProgress: () => undefined }, [
          { name: "close-owned-tab-state-before", operation: () => true },
          {
            name: "close-owned-tab-mcp",
            operation: () =>
              fixtureStep("controlled-unacknowledged-close", () => new Promise(() => {}), {
                mutating: true,
              }),
          },
          {
            name: "close-owned-tab-state-after",
            operation: () => {
              laterCleanupDispatch++;
            },
          },
        ]),
      needsOwnedFixtureTeardown,
    );
    if (laterCleanupDispatch !== 0) throw new Error("Cleanup continued after unknown remote close");
    return {
      cases,
      laterCleanupDispatch,
      scope:
        "Real owned HTTP/WebSocket transport, synthetic identity envelopes and input counter; no Electron/menu/XTest evidence",
    };
  }
  return { server, verify, retire };
}
