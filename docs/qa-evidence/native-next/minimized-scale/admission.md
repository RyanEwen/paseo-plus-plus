# Minimized and observed scale admission

Source prepared, no runtime or heavy checks admitted. Keep the accepted native
profile and real React milestones frozen; these are independent fixture gates.

## Existing fixture changes

The existing native automation fixture keeps its hidden baseline. The minimized
mode uses one 672 by 1497 page and three distinct top/bottom color pairs. Capture
hidden first, request showInactive once, then minimize once. Native show/minimize
or restore events only trigger an observation; the actual window predicates must
acknowledge state within two seconds. A missing isMinimized acknowledgment fails
before any minimized capture claim. Restore once, re-present the same view through
the production owner, then capture a new pair of edge colors. No focus repair,
second transition request, standalone capture pulse or CDP emulation is used.

Record native identity/profile/bounds, actual host visibility/minimized/focus and
guest focus before and after every production capture. Require unchanged draft,
cookie, exact CSS dimensions and fresh top/bottom pixels beyond the host window.
Capture must preserve its pre-call focus. WM restore may itself naturally activate
this private fixture window; record that separately rather than calling it a
production focus proof. Normal restored presentation uses the same page/view.

The separate scale mode passes --force-device-scale-factor=1.5 to Electron before
startup. Both screen.scaleFactor and the guest devicePixelRatio must actually
report 1.5. Keep host and guest zoom at their observed admitted factor one. Native
DIP bounds remain 672 by 1497; the raw returned PNG must contain 1008 by 2246
physical pixels with fresh scaled edge markers. Decode the PNG for pixel checks
and record NativeImage representation sizes separately. Never resize, select a
fabricated representation, downsample or normalize the output to pass. This is an
Electron flag-based Linux fixture, not native Windows desktop 150% scaling proof.

Both modes use a fresh in-memory session and the existing private authenticated
Xlib/WM wrapper. Named server-port close receipts supplement birth-checked process,
authority/socket/short-alias/runtime-profile cleanup. They use no human display,
live profile, account, dependency or machine configuration.

## Separate future runs

After focused statics and a separately reviewed runtime grant for each mode:

```bash
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts minimized minimized-first
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts dpr15 dpr15-first
```

Do not launch both from this plan. Each is one program, two allowed CPUs, existing
production dist qualified against the new source, 45-second Electron watchdog and
bounded private setup/teardown. No automatic retry. Minimized writes three PNGs;
scale writes one. Keep the 256 MiB hard incremental limit, 220 MiB stop, combined
PNG allowance 64 MiB and logs 4 MiB per admission. Measure actual growth and stop
before overrun. A failed predicate or physical image gate is preserved before
cleanup, not repaired by a replay or viewport substitution.
