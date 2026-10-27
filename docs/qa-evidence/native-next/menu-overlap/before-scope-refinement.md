# Native overlap integration source plan

Ryan approved a fresh still frame during overlapping Paseo menus, or a blank
browser area if capture fails or times out, with the same live page restored on
close. Both choices are settled. This plan introduces no continuous capture or
replacement menu implementation. Integration is the next source slice after the
independent zoom contract; no runtime is admitted.

## Shared convention

Use the canonical web overlay registration in lib/overlay-root.ts, which owns
relative paint layers, focus scopes and nested registrations. Add a presentation
guard subscription there, independent of browser code. A newly mounted scope is
measured while not yet visible; await guard admission before exposing its content.
No local Escape handler or new menu engine. Preserve ordinary web/native behavior
when no native browser guard is installed. Guard failure must release admission
and permit the overlay, not cancel it or require a toast.

The Electron browser guard intersects actual host-CSS scope bounds with presented
native pane clips. A nonoverlapping scope does not freeze a page. Each overlapping
registration receives its own token; nested scopes retain independent tokens.
Native suppression is main-owned and acknowledged before the menu is exposed.
Do not use DOM z-index as a substitute for hiding the native view.

## Main boundary

Extend existing owned native-view IPC with an identity-fenced overlap token and a
bounded current-frame request, separate from automation/CDP command ownership.
Main validates creator, browser/contents identity and current presentation. Keep
requested presentation separate from effective native visibility: active overlap
tokens suppress native showing even if resize/layout callbacks arrive. Native
geometry and guest zoom stay unchanged by suppression.

Hide first, then capture through the existing queued native surface. Bound waiting
in the caller, without pretending an unknown native operation was cancelled or
releasing its queue. A timeout or failure leaves the area blank and lets the menu
open. A late image is accepted only for the same token, native contents, navigation
revision and geometry. No prior image cache is used. Capture only the presented
owned page for this explicit UI transition, never a hidden foreign workspace.

## Restoration and invalidation

Release one token per closed scope; restore only when the last token closes and
current pane presentation still requests that same native page. Unmount, workspace
switch and explicit owner close invalidate pending frame results and remove DOM
images. Main-frame navigation clears any accepted image for the old document;
late old captures cannot reappear. Do not navigate/recreate a page, reattach a live
profile or focus a window to restore presentation. Browser close fences all tokens
and late completion; ordinary page/profile/draft state remains owned by main.

Main source and existing tests must cover overlapping token counts, layout while
suppressed, failed/late capture, navigation invalidation and owner close. Existing
overlay-root and renderer selector suites must cover nonoverlap, nested scopes,
unmount/workspace transition and same-page restoration. Native runtime qualification
must separately inspect actual menu pixels and native input containment, including
an injected capture failure. The previous repository context-menu callback proof
does not qualify this real React overlay path.
