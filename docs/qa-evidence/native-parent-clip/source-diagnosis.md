# Native parent composition diagnosis

The full child surface returned fresh 1920 by 1080 pixels. The X11 root image
showed only the unique host background, including the point inside the requested
600 by 480 clip. Real input was never sent. These receipts do not establish whether
the nested surface remained hidden or its compositor placement was not ready.

## Supported source contracts

- [Electron 44.5.1 View](https://raw.githubusercontent.com/electron/electron/v44.5.1/shell/browser/api/electron_api_view.cc)
  creates a plain Chromium View. `addChildView` forwards to Chromium's native
  hierarchy. `getVisible` reports local visibility, not effective visibility.
  There is no public JavaScript `View.parent` or native `IsDrawn` getter. Record
  exact `children` membership and each accessible ancestor's visibility instead.
- [Electron BrowserWindow](https://raw.githubusercontent.com/electron/electron/v44.5.1/shell/browser/api/electron_api_browser_window.cc)
  places its primary WebContentsView before its application contentView in paint
  order. `showInactive` shows the window without activation. The primary page's
  `capturePage` is not an acknowledgment that every child surface was composed.
- [Chromium 152 NativeViewHost](https://raw.githubusercontent.com/chromium/chromium/152.0.7977.130/ui/views/controls/native/native_view_host.cc)
  clips the native widget to visible ancestor bounds during layout. It hides the
  widget if that intersection is empty. Its hierarchy callback avoids removing
  and reinserting native contents when a view moves within the same widget.
- [Chromium View](https://raw.githubusercontent.com/chromium/chromium/152.0.7977.130/ui/views/view.cc)
  computes visible bounds by intersecting ancestor bounds. Explicit removal can
  detach a subtree from its widget and orphan its layers. Native visibility and
  queued layout are distinct from a successful child screenshot.
- [Electron WebContentsView](https://raw.githubusercontent.com/electron/electron/v44.5.1/shell/browser/api/electron_api_web_contents_view.cc)
  associates contents with a window when added to a widget. Thus an owner-window
  match alone is weaker evidence than actual attached hierarchy and painted pixels.

## Smallest correction candidate

The owner currently explicitly removes the native page, inserts it into a parent
which has no widget yet, then attaches that parent to the host. Replace those
operations with:

```ts
const parent = new View();
// Apply the clip bounds before attaching its native hierarchy.
parent.setBounds(clipBoundsInHostDip);
host.contentView.addChildView(parent);
// Automatic reparenting preserves the existing widget association.
parent.addChildView(view);
```

This is a source-supported candidate, not a confirmed cause. It preserves page
identity, full viewport, profile, native rendering and input. No production change
has been applied from this diagnosis. Preserve the qualified production manifest
until the candidate and its test scope are admitted.

## Independent next gate

1. Use one fresh authenticated private display, an owned host at zoom 1 and the
   same native owner. Record host native window identity/root coordinates, content
   bounds, root/parent/child `getVisible`, exact `children` membership and owner ID
   after showing and after capture. The previous receipt recorded geometry only
   before `showInactive`.
2. First observe a direct native child in that host, then the same page moved into
   an already attached native clip parent. This distinguishes failed host/native
   composition from a failure specific to nested reparenting.
3. Observe the expected fresh compositor pixel with a bounded two-second native
   root-pixel predicate. Do not repeat resize or input, pulse visibility, sleep to
   declare success, emulate a viewport or accept stale pixels. Save the first and
   final observations. Once the predicate passes, capture the complete composed
   host and verify both inside and outside the clip.
4. Only after composition passes, send the single owned XTest click outside and
   the single click inside. Require trusted events in the proper target with exact
   coordinates. Failed composition leaves input unverified.

Keep the 45-second outer watchdog, named step deadlines, recorded process births,
owned host/server/window-manager/display teardown and the 256 MiB ceiling. This is
a geometry primitive gate; it cannot qualify the React pane, non-unit host zoom,
other platforms, minimized state, keyboard input or extensions.
