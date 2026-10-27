# Browser focus and native view comparison

Verified October 10, 2026 on branch `feat/bundled-chromium-browser`, based on
`ca7b208057bf90fe85b7eaee6df867358ed99905`. No production integration changed.
Both native fixtures used Electron 44.5.1 / Chromium 152.0.7977.130.

## Focus result

On a private authenticated Linux ARM64 Xvfb display, real XTest keystrokes initially
reached the host composer. Production browser automation then clicked a button in a
parked `<webview>`. The composer received a blur event, although the native host
window and the focused WebContents ID still reported the host as focused.

After production browser typing, a subsequent XTest character entered the guest's
unsaved draft. This demonstrates why a window-focus assertion alone misses the
reported symptom. The fixture does not include the production renderer's focus
callback: the leak occurs without that callback explicitly focusing the guest.

With a hidden, main-owned `WebContentsView`, the same click, type and Tab sequence
left every XTest character in the composer. The guest received trusted automation
input, without receiving the user's subsequent typing.

A separate owned Electron editor process retained its native window focus and
received every XTest character with both view types. This does not reproduce the
suspected external-application focus theft. Windows keyboard routing and the exact
live inactive-workspace trigger remain unverified.

See [raw focus receipts](linux-focus-results.json). These are diagnostic observations,
not a passing assertion suite for the existing implementation.

## Capture result

The first Linux native-view probe used the existing frame-subscription adapter.
It returned correct 672 x 1497 images for an oversized native view, including both
markers. After hidden reload, it returned `screenshot_no_frame`.

The next Linux probe used native `capturePage(..., { stayHidden: true })` with
VS Code's visibility pulse. Visible and hidden captures included fresh marker
colours at the requested viewport. Hidden reload exceeded the five-second fixture
capture deadline. The pending operation was retired by closing its owned fixture;
no command was replayed on that target. See [capture receipts](linux-native-capture-results.json).

The Windows ARM64 desktop was at 150 percent scale. The independent native-view
fixture used the VS Code viewport capture sequence: pulse a hidden view visible
and hidden, then `capturePage` with `stayHidden: true`, retrying only the definitive
`UnknownVizError` up to five times with 16-millisecond spacing. Each state had its
own window and guest. This was an isolated native-view comparison, not a complete
VS Code reproduction or a test of VS Code itself.

| Native Windows state                       | Result                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| Fresh background tab in never-shown window | Fresh top and bottom markers, 1008 x 2246 pixels                             |
| Background tab in inactive shown window    | Fresh top and bottom markers, 1008 x 2246 pixels                             |
| Hidden resize                              | Capture exceeded five-second deadline                                        |
| Hidden reload                              | Capture exceeded five-second deadline                                        |
| Minimized reload                           | Returned old 1920 x 1200 pixels; requested viewport and bottom marker failed |

The requested CSS viewport was 672 x 1497. Markers were changed before capture,
so the successful rows establish pixel freshness and include content beyond the
host window. See [native Windows receipts](windows-native-capture-results.json) and
[foreground-window receipt](windows-foreground.json). The foreground window handle
was identical before and after the fixture. All fixture windows were closed.

A main-owned native view is a credible focus-isolation candidate. These tests do
not establish the full hidden/minimized rendering contract. It also continues to
use Electron's Chromium, rather than satisfying the separately bundled Chromium
architecture originally requested.

## Verification and limits

- Existing automation service suite: 72 tests passed, including private-pipe routing,
  cancellation, split UTF-8, broken framing, and failed-launch profile preservation.
- Desktop build and typecheck passed. Repository-wide lint passed.
- Repository-wide typecheck was run after rebuilding the server stack. It still
  reports unchanged app draggable-list and CLI inferred-parameter errors.
- No full local test suite ran. No live profile, tab, daemon, installation or release
  was changed. Changes remain uncommitted.
- The new private-pipe process implementation is an unintegrated foundation. It is
  not browser packaging, a pane replacement, or a native focus fix.
- macOS, actual Windows typing, cookies/profile migration, extensions, dialogs,
  uploads/downloads, crash recovery, update/shutdown integration and packaging are
  not covered by these fixtures.

## Diagnostic sources

The saved fixture files record the actual experiments. They are not npm test suites.
The Linux fixture requires a private display and the compiled production automation
path through `PRODUCTION_AUTOMATION`; its helper-file paths were in the worktree's
ignored `.dev` directory. It must not run on a human desktop because it deliberately
focuses its own windows and sends native keyboard input. The private display was
created with the existing Shared Browser `createPrivateVirtualDisplay` helper and
retired after each run. No Playwright host session or focus-emulation lease was used.

The Windows fixture uses hidden windows and `showInactive()`, with its output
set through `PASEO_VIEW_PROBE_OUT`. It was staged in a disposable Windows TEMP
folder and launched with the existing native Electron executable. Its profile is
independent of Paseo's profile. Fresh fixture instances followed definitive capture
errors or retirement of an uncertain operation, never input replay.

VS Code reference:
[src/vs/platform/browserView/electron-main/browserView.ts](https://github.com/microsoft/vscode/blob/main/src/vs/platform/browserView/electron-main/browserView.ts).
