# Hidden viewport geometry correction proposal

The resize reaches the native owner. Before and after capture, contents 2 retains
host owner 1 and child bounds (-520, 0, 412, 915), while its visible parent remains
(320, 120, 880, 680) in a 1200 by 800 native root. The child is hidden. The parent's
horizontal intersection with the child is empty: -520 + 412 = -108. CSS and PNG
remain 1920 by 1080 and the draft survives. These observations reject a retained
callback overwriting this resize during capture.

Chromium 152 NativeViewHost::Layout only applies ShowWidget and native dimensions
when GetVisibleBounds is nonempty. An empty intersection calls HideWidget instead.
VisibilityChanged performs immediate layout, so the existing capture priming cannot
repair a rectangle entirely outside its parent. This is source-supported explanation
for the observed stale renderer with correct native bounds; a changed-geometry run
is still required before claiming the correction works.

## Minimal owning source candidate

Keep visible presentation unchanged: requested full viewport, independent parent
clip and centered negative offsets remain exact. For a hidden target, separate its
native viewport placement from those stale visible-pane offsets. Hide the existing
view before updating geometry, then give its native clip parent and child an
intersecting rectangle at origin with the same full requested width and height.
No page zoom change, viewport emulation, resizing to the host, focus operation,
extra visibility pulse or screenshot pane. Retain the same view, contents, session
and profile. The next visible presentation supplies actual measured pane placement
again through the existing renderer bridge.

Implement this at NativeBrowserViewOwner's presentation boundary, which has the
native host/parent/view ownership and receives both visible and hidden requests.
Do not scatter hidden parking rules into React callbacks or make resize return
success for a skipped geometry update. Preserve existing cancellation and capture
queues; the existing capture function is unchanged by this candidate.

## Focused evidence before any claim

Extend the existing native ownership suite with a previously presented centered
1920 by 1080 view, then a hidden 412 by 915 request carrying the old clip. Assert
hiding precedes geometry mutation, exact full native size, nonempty parent/child
intersection, identity retained and actual pane geometry restored on return. Keep
host zoom units explicit and leave non-unit zoom qualification separate.

After targeted checks and owning desktop build, admit one corrected existing real
React journey. Capture-adjacent native bounds, exact CSS/physical size, fresh top and
bottom markers, unsaved draft, selected workspace and focus must all pass after
inactive resize. The normal return/close stages can then run naturally. Verify the
other workspace's actual host composition is unchanged before/after capture and
inspect whether existing native priming can transiently expose or intercept the
hidden page. Treat visible spill as a failure, not an acceptable background-pane
approximation. An observer of a transient mapping is not another capture/input
operation or a replay. No human display or live profile is involved.

The proposal is source review only. No production code changed and no further
runtime ran. Shared private-display setup remains immutable; its successful
admission does not establish the preceding Openbox failure's cause.
