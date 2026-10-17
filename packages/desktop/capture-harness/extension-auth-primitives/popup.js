/* global chrome */
(() => {
  const probe = globalThis.paseoProbe;
  function portReply() {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: "session" });
      let replied = false;
      port.onMessage.addListener((message) => {
        if (
          message?.request !== 1 ||
          message.frameAccepted !== true ||
          message.ownOrigin !== true
        ) {
          port.disconnect();
          reject(new Error("unexpected_result"));
          return;
        }
        replied = true;
        port.postMessage({ request: 2 });
      });
      port.onDisconnect.addListener(() => {
        if (chrome.runtime.lastError || !replied) reject(new Error("runtime_error"));
        else
          resolve({
            completed: true,
            replied: true,
            disconnected: true,
            ownOrigin: true,
            frameAccepted: true,
          });
      });
      port.postMessage({ request: 1 });
    });
  }
  async function workerArea(phase) {
    const reply = await chrome.runtime.sendMessage({ target: "worker", phase });
    if (reply?.ok !== true) {
      const failure = new Error(probe.errorCode({ message: reply?.code }));
      failure.observations = reply?.observations;
      throw failure;
    }
    probe.requireResult(reply.result?.completed === true);
    return reply.result;
  }
  async function areaPropagation() {
    const observation = probe.observeSessionArea(probe.areaKeys.worker);
    const progress = {
      popupListenerReady: true,
      workerListenerReady: false,
      popupAreaChanged: false,
      popupGlobalChanged: false,
      workerAreaChanged: false,
      workerGlobalChanged: false,
      popupValueVisible: false,
      workerValueVisible: false,
      callbackCompleted: false,
    };
    try {
      const ready = await workerArea("area-ready");
      observation.assertActive();
      probe.requireResult(ready.listenerReady === true);
      progress.workerListenerReady = true;
      const written = await workerArea("area-write");
      probe.requireResult(written.callbackCompleted === true);
      const popupChanged = await observation.wait();
      progress.popupAreaChanged = popupChanged.areaChanged;
      progress.popupGlobalChanged = popupChanged.globalChanged;
      const value = await probe.sessionCall("get", probe.areaKeys.worker);
      observation.assertActive();
      probe.requireResult(value[probe.areaKeys.worker] === probe.areaValue);
      progress.popupValueVisible = true;
      await probe.sessionCall("set", { [probe.areaKeys.popup]: probe.areaValue });
      observation.assertActive();
      const workerChanged = await workerArea("area-observe");
      progress.workerAreaChanged = workerChanged.areaChanged === true;
      progress.workerGlobalChanged = workerChanged.globalChanged === true;
      progress.workerValueVisible = workerChanged.valueVisible === true;
      observation.assertActive();
      probe.requireResult(
        workerChanged.areaChanged === true &&
          workerChanged.globalChanged === true &&
          workerChanged.valueVisible === true &&
          workerChanged.callbackCompleted === true,
      );
      progress.callbackCompleted = true;
      return { completed: true, ...progress };
    } catch (error) {
      const failure = new Error(probe.errorCode(error));
      const observed = observation.snapshot();
      failure.observations = {
        ...progress,
        popupAreaChanged: observed.areaChanged,
        popupGlobalChanged: observed.globalChanged,
        workerAreaChanged: progress.workerAreaChanged || error?.observations?.areaChanged === true,
        workerGlobalChanged:
          progress.workerGlobalChanged || error?.observations?.globalChanged === true,
      };
      throw failure;
    } finally {
      observation.dispose();
    }
  }
  async function reopenedState() {
    const keys = Object.values(probe.areaKeys);
    const value = await probe.sessionCall("get", keys);
    probe.requireResult(keys.every((key) => value[key] === probe.areaValue));
    await probe.sessionCall("remove", keys);
    const removed = await probe.sessionCall("get", keys);
    probe.requireResult(keys.every((key) => !Object.hasOwn(removed, key)));
    return { completed: true, valueVisible: true, callbackCompleted: true, removed: true };
  }
  globalThis.runPaseoPrimitive = async (phase) => {
    try {
      if (phase === "session-area-propagation")
        return { ok: true, result: await areaPropagation() };
      if (phase === "session-area-reopen") return { ok: true, result: await reopenedState() };
      if (phase === "popup-session") {
        return { ok: true, result: await probe.sessionStorage("paseo-probe-popup") };
      }
      if (phase === "runtime-port") return { ok: true, result: await portReply() };
      return await chrome.runtime.sendMessage({ target: "worker", phase });
    } catch (error) {
      return { ok: false, code: probe.errorCode(error), observations: error?.observations };
    }
  };
})();
