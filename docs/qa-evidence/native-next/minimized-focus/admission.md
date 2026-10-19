# Capture-free restore focus diagnostic

Source prepared only. The minimized core passed; the first restored phase observed
host focus false before capture and true afterward. It had no actual OS/event
ordering receipt, so it cannot attribute the transition to capture. Keep that
failure and its three images unchanged.

## Existing journey and observer

Extend the existing minimized automation fixture with an explicit diagnostic flag.
Use the same page, native owner/session, 672 by1497 viewport, draft/cookie and fresh
hidden/minimized/restore pixel assertions. No production file, compiled output,
focus policy, viewport or capture surface changes. The normal restore request and
native presentation occur once each; no new visibility pulse or input is issued.

Before restore, start a read-only client through the existing private Xlib helper.
It samples XGetInputFocus, focused-window ancestry, EWMH active client and native
window geometry. It performs no XGetImage, XTest, native focus, activation or window
mutation. Existing input/capture operation function bodies are byte-identical.
Installed Xlib headers qualified the ctypes signatures; no dependency is added.

Record Electron host/main/guest focus and blur events before restore, along with
native creator/window IDs and logical focus snapshots. Mark the actual restore
invocation, native presentation invocation/return, capture invocation and native
capture resolution with monotonic timestamps. Checkpoint native focus query start/
finish must fit the parent's request/response clock bracket. Metadata is queried
sequentially and is not presented as an atomic OS snapshot.

Actual visible/nonminimized and native view bounds/visibility acknowledgments stay
separate from focus admission. The capture-free predicate targets the previously
observed naturally activated private restore: a post-restore focus event, actual OS
focus ancestry and WM active client matching the native host, plus matching logical
host and main-or-guest focus. It permits normal restored focus. It never requests
focus or requires the restored window to remain unfocused. If that real event/state
cannot be admitted within two seconds, stop BEFORE restored capture and report a
blocked diagnostic, not an unsupported API or product focus defect. No quiet-period
sleep, delay-based repair, second restore or input replay is substituted.

Only after admission does one restored capture run. Save the actual PNG before
any diagnostic focus comparison can fail. Keep all prior pixel/draft/cookie/native
identity and focus assertions; add exact OS focus/active-client and main/guest
snapshot comparisons. The observer continues through capture. Use its measured
samples, maximum gaps and Electron timestamps to distinguish an observed pre-call
transition, a transition within the native promise window and logical snapshot lag.
Finite sampling cannot establish every transient event or capture causation.

Stop the observer before destroying the host, with its recorded child birth checked
before bounded TERM/KILL if needed. A failed observer cleanup still reaches host/
server finally cleanup. Preserve named port and outer detached-group/display/auth/
profile/alias cleanup, including one-second resource/PID sampling caveats.

## Proposed short checks and single program

After separate short-static admission, targeted npm lint only the three changed JS
fixtures: main.js, native-view-fixture.js and native-focus-fixture.js. The wrapper
is unchanged and needs no repeat. Python AST and JS syntax plus own npm formatting
already passed. No product suite, desktop/app typecheck or producer build is needed
for these excluded JS/Python fixtures. No green ownership/profile repeat.

After a separate runtime grant:

```bash
PASEO_CAPTURE_HARNESS_RESTORE_FOCUS_DIAGNOSTIC=1 taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts minimized minimized-restore-focus
```

One program, first two allowed CPUs, 45-second outer native deadline. Read-only
observer has a 20-second maximum and two-millisecond requested sampling cadence;
record actual gaps instead of promising that cadence. Use fresh private Xlib/WM,
short profile, three PNGs within64 MiB and logs within4 MiB, 256 MiB hard incremental
budget with220 MiB periodic stop. Reject prior evidence/profile state. Verify the
adjacent source manifest and compiled production hashes before and after. No retry,
source fix during run, download, dependency, real account or live app control.
