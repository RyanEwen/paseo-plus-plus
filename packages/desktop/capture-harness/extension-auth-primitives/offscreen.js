/* global chrome */
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== "offscreen" || message.request !== 1 || sender.id !== chrome.runtime.id) {
    return false;
  }
  try {
    localStorage.setItem("paseo-probe", "public-fixture-sentinel");
    const matched = localStorage.getItem("paseo-probe") === "public-fixture-sentinel";
    localStorage.removeItem("paseo-probe");
    reply({ request: 1, completed: matched && localStorage.getItem("paseo-probe") === null });
  } catch {
    reply({ request: 1, completed: false });
  }
  return false;
});
