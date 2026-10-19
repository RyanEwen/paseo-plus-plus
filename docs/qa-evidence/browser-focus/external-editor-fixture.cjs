const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
if (process.env.PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY !== "1")
  throw new Error("private display required");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "paseo-external-editor-")));
let win;
function publish(value) {
  process.stdout.write(JSON.stringify(value) + "\n");
}
app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 450,
    height: 250,
    show: false,
    webPreferences: { sandbox: true },
  });
  await win.loadURL(
    'data:text/html,<input id="editor" autofocus><script>window.events=[];editor.addEventListener("blur",()=>events.push("blur"));editor.addEventListener("input",e=>events.push({text:editor.value,trusted:e.isTrusted}))</script>',
  );
  win.show();
  win.focus();
  await win.webContents.executeJavaScript("editor.focus()");
  publish({ ready: true });
  let buffer = "";
  process.stdin.on("data", async (bytes) => {
    buffer += bytes.toString();
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line === "read")
        publish({
          focused: win.isFocused(),
          state: await win.webContents.executeJavaScript(
            "({active:document.activeElement.id,text:editor.value,events})",
          ),
        });
      if (line === "focus") {
        win.focus();
        await win.webContents.executeJavaScript("editor.focus()");
        publish({ refocused: true });
      }
      if (line === "quit") app.quit();
    }
  });
  return null;
});
