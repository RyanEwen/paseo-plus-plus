const { app, BrowserWindow, WebContentsView, webContents, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn, execFileSync } = require("node:child_process");
const readline = require("node:readline");
const { adaptWebContents } = require(process.env.PRODUCTION_AUTOMATION + "/ipc.js");
const { executeAutomationCommand } = require(process.env.PRODUCTION_AUTOMATION + "/service.js");
if (process.env.PASEO_BROWSER_FIXTURE_PRIVATE_DISPLAY !== "1")
  throw new Error("private display required");
const root = process.env.FOCUS_PROBE_ROOT;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-view-focus-"));
app.setPath("userData", home);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
let editor;
const windows = [];
let waitEditor;
function editorReply() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("editor reply timeout")), 3000);
    waitEditor = (row) => {
      clearTimeout(timer);
      resolve(row);
    };
  });
}
function type(text) {
  execFileSync("python3", [path.join(root, "focus-keys.py"), text], { env: process.env });
}
async function readEditor() {
  const reply = editorReply();
  editor.stdin.write("read\n");
  return reply;
}
async function startEditor() {
  const ready = editorReply();
  editor = spawn(process.execPath, [path.join(root, "focus-editor.cjs")], {
    env: process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  readline.createInterface({ input: editor.stdout }).on("line", (line) => {
    const row = JSON.parse(line);
    if (waitEditor) {
      const resolve = waitEditor;
      waitEditor = null;
      resolve(row);
    }
  });
  editor.stderr.on("data", () => {});
  await ready;
}
const page =
  "data:text/html," +
  encodeURIComponent(
    '<style>body{margin:0;background:white}#top{position:absolute;top:0;width:100%;height:40px;background:rgb(17,34,51)}#bottom{position:absolute;top:1450px;width:100%;height:47px;background:rgb(204,85,34)}</style><div id="top"></div><div id="bottom"></div><button style="position:absolute;top:50px">Click me</button><input id="draft" style="position:absolute;top:90px"><script>window.inputs=[];document.querySelector("button").addEventListener("click",e=>inputs.push({event:"click",trusted:e.isTrusted}));draft.addEventListener("input",e=>inputs.push({event:"input",trusted:e.isTrusted,value:draft.value}));</script>',
  );
async function command(guest, operation, args = {}) {
  return executeAutomationCommand(
    {
      requestId: operation,
      command: { command: operation, args: { browserId: "fixture", ...args } },
    },
    {
      getTabContents: () => adaptWebContents(guest),
      getBrowserWorkspaceId: () => "inactive-workspace",
      getWorkspaceActiveBrowserId: () => null,
    },
  );
}
async function observe(win, guest) {
  return {
    windowFocused: win.isFocused(),
    focusedContents: webContents.getFocusedWebContents()?.id ?? null,
    host: await win.webContents.executeJavaScript(
      "({active:document.activeElement.id,text:composer.value,events:window.events})",
    ),
    guest: await guest.executeJavaScript(
      "({active:document.activeElement.id,draft:draft.value,inputs,width:innerWidth,height:innerHeight,visibility:document.visibilityState})",
    ),
  };
}
async function run(kind) {
  const win = new BrowserWindow({
    width: 900,
    height: 650,
    show: false,
    webPreferences: { webviewTag: kind === "webview", sandbox: true },
  });
  windows.push(win);
  await win.loadURL(
    "data:text/html," +
      encodeURIComponent(
        '<input id="composer"><script>window.events=[];composer.addEventListener("blur",()=>events.push("blur"));composer.addEventListener("input",e=>events.push({text:composer.value,trusted:e.isTrusted}))</script>',
      ),
  );
  let guest, view;
  if (kind === "webview") {
    const id = await win.webContents.executeJavaScript(
      `new Promise(resolve=>{const surface=document.createElement('div');Object.assign(surface.style,{position:'fixed',left:'0',top:'0',width:'1px',height:'1px',overflow:'hidden',pointerEvents:'none'});const w=document.createElement('webview');w.src=${JSON.stringify(page)};w.setAttribute('autosize','on');Object.assign(w.style,{width:'1280px',height:'800px',display:'inline-flex'});w.addEventListener('dom-ready',()=>resolve(w.getWebContentsId()),{once:true});surface.append(w);document.body.append(surface);})`,
    );
    guest = webContents.fromId(id);
  } else {
    view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        focusOnNavigation: false,
      },
    });
    win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    view.setVisible(false);
    guest = view.webContents;
    await guest.loadURL(page);
  }
  win.show();
  win.focus();
  win.webContents.focus();
  await win.webContents.executeJavaScript("composer.focus()");
  await delay(100);
  type("a");
  await delay(40);
  const before = await observe(win, guest);
  const snapshot = await command(guest, "snapshot");
  const text = snapshot.result?.snapshot ?? "";
  const clickRef = text.match(/button "Click me" \[ref=(@e\d+)\]/)?.[1];
  const inputRef = text.match(/textbox.*\[ref=(@e\d+)\]/)?.[1];
  if (!clickRef || !inputRef) throw new Error("missing refs " + text);
  for (const action of [
    { command: "click", args: { ref: clickRef } },
    { command: "type", args: { ref: inputRef, text: "agent" } },
    { command: "keypress", args: { ref: inputRef, key: "Tab" } },
  ]) {
    const response = await command(guest, action.command, action.args);
    type("b");
    await delay(40);
    rows.push({
      kind,
      phase: "other-workspace",
      action: action.command,
      ok: response.ok,
      error: response.error,
      before,
      after: await observe(win, guest),
    });
  }
  await startEditor();
  type("c");
  await delay(40);
  const externalBefore = await readEditor();
  for (const action of [
    { command: "click", args: { ref: clickRef } },
    { command: "type", args: { ref: inputRef, text: "more" } },
    { command: "keypress", args: { ref: inputRef, key: "Tab" } },
  ]) {
    const response = await command(guest, action.command, action.args);
    type("d");
    await delay(40);
    rows.push({
      kind,
      phase: "other-application",
      action: action.command,
      ok: response.ok,
      error: response.error,
      before: externalBefore,
      after: await readEditor(),
      browser: await observe(win, guest),
    });
  }
  const exited = new Promise((resolve) => editor.once("exit", resolve));
  editor.stdin.write("quit\n");
  await exited;
  editor = null;
  if (kind === "webview")
    await win.webContents.executeJavaScript(
      "document.querySelector('webview').style.width='672px';document.querySelector('webview').style.height='1497px'",
    );
  else view.setBounds({ x: 0, y: 0, width: 672, height: 1497 });
  for (const state of ["visible", "hidden", "hidden-reload"]) {
    if (state === "hidden") win.hide();
    if (state === "hidden-reload") {
      const loaded = new Promise((resolve) => guest.once("did-finish-load", resolve));
      guest.reload();
      await loaded;
    }
    await delay(100);
    if (view) {
      view.setVisible(true);
      view.setVisible(false);
    }
    const response = await command(guest, "screenshot", { fullPage: false });
    const row = {
      kind,
      phase: state,
      ok: response.ok,
      error: response.error,
      after: await observe(win, guest),
    };
    if (response.ok) {
      const image = nativeImage.createFromBuffer(Buffer.from(response.result.dataBase64, "base64"));
      const size = image.getSize();
      const bitmap = image.getBitmap();
      const pixel = (x, y) => {
        const i = (y * size.width + x) * 4;
        return [bitmap[i + 2], bitmap[i + 1], bitmap[i]];
      };
      row.size = size;
      row.top = pixel(20, 20);
      row.bottom = pixel(20, Math.min(size.height - 10, 1460));
      row.markersCorrect =
        JSON.stringify(row.top) === "[17,34,51]" && JSON.stringify(row.bottom) === "[204,85,34]";
      fs.writeFileSync(path.join(root, `${kind}-${state}.png`), image.toPNG());
    }
    rows.push(row);
  }
  guest.close();
  win.destroy();
}
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    for (const kind of ["webview", "native-view"]) await run(kind);
    fs.writeFileSync(
      path.join(root, "focus-results.json"),
      JSON.stringify(
        {
          electron: process.versions.electron,
          chromium: process.versions.chrome,
          platform: process.platform,
          privateDisplay: true,
          rows,
        },
        null,
        2,
      ),
    );
    app.quit();
    return null;
  })
  .catch((error) => {
    console.error(error);
    fs.writeFileSync(
      path.join(root, "focus-partial.json"),
      JSON.stringify({ error: String(error), rows }, null, 2),
    );
    if (editor) editor.kill();
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  });
setTimeout(() => {
  console.error("fixture deadline");
  app.exit(2);
}, 60000).unref();
