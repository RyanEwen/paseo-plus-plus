# Inactive resize diagnosis

The run qualified the real React/native pane, URL/title/loading, fresh 1920 by
1080 capture and private native mouse/keyboard input. Selecting workspace 2 hid
contents 2. A second background tab left the selected route, renderer activeElement
and host focus/visibility unchanged. Resize of contents 2 acknowledged 412 by 915;
the following production capture still had renderer dimensions 1920 by 1080 and
retained `unsaveddraft`. Return and explicit close were not reached.

## What the source establishes

The resize broker validates browser/workspace identity, awaits the resident resize
operation, then commits the fixed viewport to the store and replies. The resident
operation updates its remembered dimensions and awaits its page proxy's presentation.
The proxy coalesces presentation revisions; a superseded request can resolve without
applying its own native bounds. The retained pane's hide/ResizeObserver callbacks can
present the viewport in their current React ref. This permits an overwrite hypothesis,
but the run did not record presentation arguments or native dimensions at failure.

A separate concrete geometry constraint exists. Before resize, the child was at
x=-520 inside an 880-wide native parent. Retaining that offset while reducing child
width to 412 puts its right edge at -108, wholly outside the parent. The resident
resize currently retains the old clip and position. If those are the actual failure
bounds, Chromium's NativeViewHost layout finds an empty ancestor intersection and
hides the widget instead of applying ShowWidget's native size. Its visibility-change
path performs immediate layout, so an extra delay or repeated priming is not a
source-supported correction for an empty intersection. This remains conditional:
post-resize native bounds were not saved.

[Chromium 152 NativeViewHost Layout and VisibilityChanged](https://raw.githubusercontent.com/chromium/chromium/152.0.7977.130/ui/views/controls/native/native_view_host.cc)
provides that native contract. The current run proves neither hypothesis alone.

## Smallest independent observation

The existing journey helper is prepared to save native root/parent/child visibility,
bounds, child membership counts and exact contents identity immediately before and
after each production capture, plus actual CSS metrics and sampled pixels before
any assertion throws. No product behavior, priming, delay, viewport emulation or
capture retry changed. This source preparation awaits its separate targeted checks
and one diagnostic admission.

If native bounds are still 1920 by 1080, inspect request supersession and retained
viewport callbacks; do not change Chromium geometry based on an unapplied resize.
If native bounds are 412 by 915 with no ancestor intersection, separate hidden
viewport placement from stale visible-pane clipping while preserving the full
requested viewport and native view identity. If bounds and intersections are correct,
investigate native viewport propagation with those actual receipts. Each branch
needs a meaningful existing ownership/pane regression before its causal source fix.

The previous four images, source manifest and teardown remain unchanged. Production
source is frozen. No additional runtime, build or static check ran during diagnosis.
