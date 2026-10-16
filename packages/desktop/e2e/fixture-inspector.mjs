import fs from "node:fs";
import { WebSocket } from "ws";
import { fixtureStep, runFixtureScope, FixtureHandoffError } from "./fixture-operations.mjs";

let requestSequence = 0;

/** Read only the explicitly launched Linux fixture process, never a discovered PID. */
export function fixtureProcessBirth(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
  return fields[19];
}

/** Reject a restarted owner before opening or sending on its inspector connection. */
function requireOwner(owner) {
  if (
    !Number.isInteger(owner.pid) ||
    owner.pid <= 0 ||
    fixtureProcessBirth(owner.pid) !== owner.birth
  ) {
    throw new Error("Admitted inspector process identity changed");
  }
}

/** Admit exactly one target at this owned loopback port and pin its actual UUID. */
async function discoverTarget(port, owner, expectedId) {
  requireOwner(owner);
  const response = await fixtureStep(
    "inspector-discovery-http",
    ({ signal }) => fetch(`http://127.0.0.1:${port}/json/list`, { signal }),
    { maxMs: 2000 },
  );
  if (!response.ok) throw new Error("Owned inspector discovery failed");
  const targets = await fixtureStep("inspector-discovery-json", () => response.json(), {
    maxMs: 2000,
  });
  requireOwner(owner);
  if (!Array.isArray(targets) || targets.length !== 1)
    throw new Error("One exact owned inspector target required");
  const target = targets[0];
  if (
    typeof target.id !== "string" ||
    !target.id ||
    target.type !== "node" ||
    (expectedId && target.id !== expectedId)
  ) {
    throw new Error("Owned inspector target identity changed");
  }
  const socketUrl = new URL(target.webSocketDebuggerUrl);
  if (
    socketUrl.protocol !== "ws:" ||
    socketUrl.hostname !== "127.0.0.1" ||
    Number(socketUrl.port) !== port ||
    socketUrl.pathname !== `/${target.id}` ||
    socketUrl.username ||
    socketUrl.password ||
    socketUrl.search ||
    socketUrl.hash
  ) {
    throw new Error("Owned inspector target escaped its exact endpoint");
  }
  return { id: target.id, url: socketUrl.href };
}

/** One bounded request, with explicit error/close/abort settlement and socket retirement.
 * A cancelled transport does not establish cancellation of Runtime.evaluate.
 * The operation scope preserves unknown mutation outcomes for process teardown.
 */
async function evaluateTarget(target, owner, expression, mutating) {
  return fixtureStep(
    "inspector-runtime-evaluate",
    ({ signal, timeout, check }) => {
      requireOwner(owner);
      const requestId = ++requestSequence;
      const socket = new WebSocket(target.url, {
        handshakeTimeout: timeout,
        maxPayload: 1024 * 1024,
      });
      const ignoreRetiredError = () => undefined;
      socket.on("error", ignoreRetiredError);
      return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error, value) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", cancelled);
          socket.removeListener("open", opened);
          socket.removeListener("message", message);
          socket.removeListener("error", failed);
          socket.removeListener("close", closed);
          socket.once("close", () => socket.removeListener("error", ignoreRetiredError));
          socket.terminate();
          if (error) reject(error);
          else resolve(value);
        };
        const failed = (error) => finish(error);
        const closed = () => finish(new Error("Owned inspector closed before its response"));
        const cancelled = () => finish(signal.reason);
        const opened = () => {
          try {
            check();
            requireOwner(owner);
            socket.send(
              JSON.stringify({
                id: requestId,
                method: "Runtime.evaluate",
                params: { expression, returnByValue: true, awaitPromise: true },
              }),
            );
          } catch (error) {
            finish(error);
          }
        };
        const message = (data) => {
          try {
            const response = JSON.parse(data.toString());
            if (response.id !== requestId) return;
            if (response.error || response.result?.exceptionDetails)
              throw new Error("Owned inspector evaluation failed");
            check();
            requireOwner(owner);
            finish(null, response.result?.result?.value);
          } catch (error) {
            finish(error);
          }
        };
        signal.addEventListener("abort", cancelled, { once: true });
        socket.once("open", opened);
        socket.on("message", message);
        socket.once("error", failed);
        socket.once("close", closed);
        if (signal.aborted) cancelled();
      });
    },
    { mutating, maxMs: 2000 },
  );
}

/** Bind the actual owned Electron process, inspector UUID and one exact host window.
 * Subsequent workspace routes may change, but window/WebContents identity may not.
 * Every expression checks identity before executing an optional mutating action.
 */
export async function admitOwnedWindowInspector({ port, owner, pageUrl, artifactDir }) {
  return runFixtureScope(
    { name: "owned-inspector-admission", artifactDir, timeoutMs: 5000 },
    async () => {
      const target = await discoverTarget(port, owner);
      const identity = await evaluateTarget(
        target,
        owner,
        `(()=>{const matches=process.mainModule.require('electron').BrowserWindow.getAllWindows().filter(win=>win.webContents.getURL()===${JSON.stringify(pageUrl)});if(matches.length!==1)throw new Error('Exact fixture window required');const win=matches[0];return{pid:process.pid,windowId:win.id,contentsId:win.webContents.id}})()`,
        false,
      );
      if (
        identity?.pid !== owner.pid ||
        !Number.isInteger(identity.windowId) ||
        !Number.isInteger(identity.contentsId)
      ) {
        throw new Error("Owned inspector host identity did not match launched Electron");
      }
      return async (
        requestedPort,
        action = "",
        value = null,
        { mutating = Boolean(action) } = {},
      ) => {
        if (requestedPort !== port) throw new Error("Unadmitted inspector port");
        const actual = await discoverTarget(port, owner, target.id);
        const body =
          value ??
          "{runtime:process.versions.electron,arch:process.arch,visible:win.isVisible(),minimized:win.isMinimized(),focused:win.isFocused(),contents:process.mainModule.require('electron').webContents.getAllWebContents().map(c=>({id:c.id,type:c.getType(),throttling:c.getBackgroundThrottling(),url:c.getURL(),captured:c.isBeingCaptured(),widgetVisibility:c.mainFrame?.visibilityState}))}";
        const response = await evaluateTarget(
          actual,
          owner,
          `(async()=>{if(process.pid!==${owner.pid})throw new Error('Fixture process changed');const win=process.mainModule.require('electron').BrowserWindow.fromId(${identity.windowId});if(!win||win.isDestroyed()||win.webContents.id!==${identity.contentsId})throw new Error('Fixture host changed');${action}return{pid:process.pid,windowId:win.id,contentsId:win.webContents.id,value:${body}}})()`,
          mutating,
        );
        if (
          response?.pid !== owner.pid ||
          response.windowId !== identity.windowId ||
          response.contentsId !== identity.contentsId
        ) {
          throw new FixtureHandoffError("Inspector reply did not belong to admitted host");
        }
        return response.value;
      };
    },
  );
}
