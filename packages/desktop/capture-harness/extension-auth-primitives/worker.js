/* global chrome, importScripts */
importScripts("common.js");
const probe = globalThis.paseoProbe;
let areaObservation = null;

function ownPopup(sender) {
  return (
    sender?.id === chrome.runtime.id &&
    sender.origin === `chrome-extension://${chrome.runtime.id}` &&
    sender.url === chrome.runtime.getURL("popup.html") &&
    (sender.frameId === undefined || sender.frameId === 0)
  );
}

async function observePopupWrite() {
  const observation = areaObservation;
  probe.requireResult(observation !== null);
  try {
    const changed = await observation.wait();
    const value = await probe.sessionCall("get", probe.areaKeys.popup);
    observation.assertActive();
    probe.requireResult(value[probe.areaKeys.popup] === probe.areaValue);
    return { completed: true, ...changed, valueVisible: true, callbackCompleted: true };
  } catch (error) {
    const failure = new Error(probe.errorCode(error));
    failure.observations = observation.snapshot();
    throw failure;
  } finally {
    observation.dispose();
    areaObservation = null;
  }
}

async function performArea(phase) {
  switch (phase) {
    case "area-ready":
      probe.requireResult(areaObservation === null);
      areaObservation = probe.observeSessionArea(probe.areaKeys.popup);
      return { completed: true, listenerReady: true };
    case "area-write":
      probe.requireResult(areaObservation !== null);
      areaObservation.assertActive();
      await probe.sessionCall("set", { [probe.areaKeys.worker]: probe.areaValue });
      areaObservation.assertActive();
      return { completed: true, callbackCompleted: true };
    case "area-observe":
      return observePopupWrite();
    default:
      throw new Error("unexpected_result");
  }
}

async function perform(phase) {
  if (typeof phase === "string" && phase.startsWith("area-")) return performArea(phase);
  switch (phase) {
    case "worker-session":
      return probe.sessionStorage("paseo-probe-worker");
    case "alarms-absent":
      return probe.alarmsAbsent();
    case "alarms-future":
      return probe.alarmsFuture();
    case "offscreen-create":
      if (
        typeof chrome.offscreen?.createDocument !== "function" ||
        typeof chrome.offscreen?.hasDocument !== "function" ||
        chrome.offscreen?.Reason?.LOCAL_STORAGE !== "LOCAL_STORAGE"
      ) {
        throw new Error("missing_binding");
      }
      probe.requireResult(!(await chrome.offscreen.hasDocument()));
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: [chrome.offscreen.Reason.LOCAL_STORAGE],
        justification: "Account-free owned local storage primitive probe",
      });
      probe.requireResult(await chrome.offscreen.hasDocument());
      return { completed: true, present: true };
    case "offscreen-message": {
      const reply = await chrome.runtime.sendMessage({ target: "offscreen", request: 1 });
      probe.requireResult(reply?.request === 1 && reply.completed === true);
      return { completed: true, replied: true };
    }
    case "offscreen-close":
      await chrome.offscreen.closeDocument();
      probe.requireResult(!(await chrome.offscreen.hasDocument()));
      return { completed: true, absent: true };
    default:
      throw new Error("unexpected_result");
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== "worker" || !ownPopup(sender)) return false;
  void perform(message.phase).then(
    (result) => reply({ ok: true, result }),
    (error) =>
      reply({ ok: false, code: probe.errorCode(error), observations: error?.observations }),
  );
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "session" || !ownPopup(port.sender)) {
    port.disconnect();
    return;
  }
  port.onMessage.addListener((message) => {
    if (message?.request === 1) {
      port.postMessage({
        request: 1,
        frameAccepted: port.sender.frameId === undefined || port.sender.frameId === 0,
        ownOrigin: port.sender.origin === `chrome-extension://${chrome.runtime.id}`,
      });
    } else if (message?.request === 2) {
      port.disconnect();
    }
  });
});
