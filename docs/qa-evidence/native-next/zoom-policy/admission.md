# Independent webpage zoom source slice

Ryan approved independent webpage zoom and exact device CSS presets. The old
host-1.25 diagnostic remains failed evidence. This source slice passed focused
statics; runtime is unrun. The previous accepted source packet is unchanged.

## Units and ownership

Presentation IPC explicitly requires fixed or responsive mode. Origin and clip
always use host CSS. Fixed width/height use page CSS; main converts their extents
to native DIP with the existing guest zoom. Responsive width/height use host CSS
and convert with host zoom, filling the actual pane without changing page zoom.
Neither host nor guest zoom is set by this conversion. Hidden ancestors cover the
full native viewport at origin zero, preserving the earlier inactive-resize fix.

Renderer geometry keeps fractional host CSS edges. Main converts before rounding:
round the native page origin/extent; ceil clip near edges and floor clip far edges.
Subtract rounded native origins to position the child. The DOM device-frame
footprint is page CSS times guestZoom/hostZoom, so centering and its shadow agree
with the native page. The fixed frame disables flex shrinking so an oversized
placeholder retains that extent; responsive flex behavior is unchanged. Intersect
the actual DOM footprint with the pane, never a
page-CSS width interpreted as host CSS. Main state supplies the scale ratio;
the existing serialized/versioned presentation proxy and ResizeObserver apply
updated geometry. Explicit close still fences queued layout and no zoom setter
is introduced. The automation resize broker explicitly selects fixed mode while
keeping the caller's dimensions and the existing page's zoom/profile/identity.

Existing ownership tests now include host1.25/guest1 fixed672, host1/guest1.25
fixed672, responsive native fill, negative centered origin, fractional clip rounding
and explicit-mode rejection. The existing renderer selector suite covers host frame
intersection, responsive geometry and queued hide/close ownership. Prior unit-zoom
cases stay in the same affected suites. Actual late page-zoom control is not newly
qualified by source tests.

## Qualified serial static gate

Use npm format for changed source, targeted npm lint, the changed existing desktop
browser-webviews/index.test.ts and app element-selector.electron.test.ts with bail1,
then required desktop/app typechecks. Build owning main only after statics, for the
changed production contract/owner; no unrelated profile/automation green repeats.
The changed native ownership describe passed 14 cases; its 13 unrelated cases
were skipped. The changed renderer geometry/lifetime describe passed 5 cases;
its 3 unchanged selector cases were skipped. Both typechecks and owning main
build passed. Initial complexity errors and their focused extractions remain
in static/lint.txt and static/lint-correction.txt.
Use the existing immutable dependencies and two allowed CPUs only.

Qualified commands, run one at a time under the serial grant:

```bash
taskset -c 0,1 npm run lint -- packages/app/src/desktop/browser/native-page.electron.ts packages/app/src/desktop/browser/native-session.electron.ts packages/app/src/desktop/browser/pane/element-selector.electron.test.ts packages/app/src/desktop/browser/pane/index.electron.tsx packages/app/src/desktop/browser/resident-native-pages.electron.ts packages/app/src/desktop/host.ts packages/desktop/capture-harness/main.js packages/desktop/capture-harness/native-input-fixture.js packages/desktop/capture-harness/native-parent-clip-fixture.js packages/desktop/capture-harness/native-view-fixture.js packages/desktop/src/features/browser-views/contracts.ts packages/desktop/src/features/browser-views/owner.ts packages/desktop/src/features/browser-webviews/index.test.ts packages/desktop/src/preload.ts docs/qa-evidence/native-next/prepared-runtime.ts
```

From packages/desktop, run only:

```bash
taskset -c 0,1 npm exec -- vitest run src/features/browser-webviews/index.test.ts --bail=1 --maxWorkers=1 -t 'native view creator and retained presentation'
```

From packages/app, run only:

```bash
taskset -c 0,1 npm exec -- vitest run src/desktop/browser/pane/element-selector.electron.test.ts --project=unit --bail=1 --maxWorkers=1 -t 'native pane viewport and retained page commands'
```

Then from the owning worktree root:

```bash
taskset -c 0,1 npm run typecheck --workspace=@getpaseo/desktop
taskset -c 0,1 npm run typecheck --workspace=@getpaseo/app
taskset -c 0,1 npm run build:main --workspace=@getpaseo/desktop
```

## Proposed runtime gate

After a separate runtime grant, run one existing parent-clip-host-zoom journey via:

```bash
taskset -c 0,1 node --import tsx docs/qa-evidence/native-next/prepared-runtime.ts zoom independent-page-zoom
```

The existing host-only 1.25 setup observes guest zoom one. Require actual CSS
672 by1497 and native DIP672 by1497, fresh physical pixels beyond the host,
correct host-scaled origin/clip, actual painted crop and private trusted inside/
outside hit containment. Keep the genuine failing old image, no setters, emulation,
resampling or preset shrink. A synthetic anchor proves this geometry primitive,
not the actual React pane at nonunit zoom. Guest zoom1.25, real React centering/
shadow (including actual unshrunk oversized DOM bounds), DPR1.5 and native
platforms still need their own evidence.

Reuse the prepared private authenticated display/WM/Xlib/XTest wrapper, one program,
45-second watchdog, 256 MiB hard/220 MiB stop, four PNGs within64 MiB and logs4 MiB.
Freeze exact current source/dist before launch and verify after, with named ports,
original process births, private display/auth/profile cleanup. No runtime yet.
