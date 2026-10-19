# Native browser next acceptance gates

Source-only preparation after the basic Linux real-pane milestone. Use the original
owner, branch, source baseline and qualified immutable dependencies. No production
behavior, downloads, profile data, dependencies or runtime changed in this audit.

## Host zoom, page zoom and physical display scale

Keep four unit spaces explicit:

| Value                         | Current owning contract                                                                                                         | Concrete risk                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host renderer CSS anchor/clip | Measured by retained React pane and sent through native presentation IPC                                                        | `getBoundingClientRect` is in host CSS pixels                                                                                                                    |
| Native view/clip DIP          | Native owner multiplies those coordinates and full viewport dimensions by host `getZoomFactor` and rounds                       | A requested CSS width 672 becomes native DIP 840 at host zoom 1.25                                                                                               |
| Guest page CSS and page zoom  | Browser viewport store represents page CSS presets; guest page zoom is independently read, not synchronized by the native owner | If guest zoom remains 1, the 840-DIP surface can expose 840 page CSS pixels instead of the requested 672. This is a source prediction pending actual measurement |
| Physical capture pixels       | Native `capturePage` returns NativeImage; no native replacement rescale is performed                                            | Display DPR and page zoom must be measured independently from host zoom; a dimension-only image is insufficient                                                  |

Element selection/crop uses page CSS coordinates. Existing browser capture multiplies
its crop rectangle by guest `getZoomFactor`, not host zoom. Trusted input must address
the real resulting native coordinates, and full preset clipping must retain content
outside the visible host. The new native owner currently has no guest page zoom policy.
Do not reset page zoom, disable zoom, downsample captures, shrink the preset or use
CDP viewport emulation to make a test pass.

Electron documents same-origin page zoom and offers per-WebContents zoom modes from
version 44; the installed 44.5.1 typings include them. Choosing a different mode or
synchronizing guest zoom with host zoom changes existing site/user zoom behaviour
and needs an explicit fidelity decision. [Zoom contract](https://www.electronjs.org/docs/latest/api/web-contents#contentssetzoommodemode),
[capture API](https://www.electronjs.org/docs/latest/api/web-contents#contentscapturepagerect-opts).

Smallest next diagnostic: extend the existing native capture/parent-clip fixture with
one recorded host zoom 1.25 while reading the guest's actual zoom (no setter), and
request 672 by 1497. Record both zoom factors, native DIP bounds/clip, exact page CSS,
DPR, PNG dimensions and fresh independent edge markers before/after hidden capture.
Keep a native host paint/hit containment check and draft/identity/focus checks. The
expected preset CSS width remains 672; report any mismatch rather than normalizing it.
This first gate does not need Metro, new tools or a host display. One bounded private
fixture, two CPUs, existing Electron, at most 256 MiB additional profile/evidence and
45-second outer watchdog is sufficient once separately granted.

Then gate physical scale 1.5 independently using existing Electron display-scale
fixtures if the isolated environment reports that actual scale. A Chromium process
scale flag is controlled fixture evidence, not native Windows 150% display proof.
Keep 672 by 1497 CSS and require physical 1008 by 2246 only when the measured scale
and rounding contract establish those values. Guest page zoom 1.25 is a distinct
control and must preserve the user's site zoom semantics rather than secretly
compensating host zoom. Native Windows ARM64/x64 remain separate platform gates.

## Existing extension integration inventory

The native owner uses the same persistent profile and prepares registered browser
contents through existing hooks. Main-owned registration participates in the
existing tab projection; renderer code cannot claim arbitrary native IDs. Native
pane qualification does not itself qualify every extension feature.

| Layer                                                                                     | Source evidence                                                                                                                                   | Qualified status for the new native pane                                                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Load/catalog/disable/remove/restore                                                       | `browser-extensions/index.ts` and `catalog.ts`; enabled identities reload independently, disabled choices are retained, catalog writes are atomic | Source present; actual native profile restart unrun                                                                      |
| Web Store installation                                                                    | Existing `electron-chrome-web-store` integration and consent dialog; Store origin and app sender checks                                           | Source present; no network installation run in this work                                                                 |
| Automatic updates                                                                         | Store integration explicitly sets `autoUpdate:false`; catalog has no separate update operation                                                    | Disabled today. Enabling the library switch would bypass disabled/catalog choices and is not an approved fix             |
| Content scripts, runtime messages, local storage, scripting, webRequest, developer panels | Native Electron extension APIs; manifest and binding caveats remain                                                                               | Official subset, not full Chrome parity; new native runtime corpus unrun                                                 |
| Selected tabs and tab metadata/events                                                     | Registry-based query/get/getCurrent and creation/activation/removal/load observers; host grants control metadata exposure                         | Source present; tab mutation breadth is not supplied by this shim                                                        |
| Navigation/frame IDs                                                                      | Own committed/completed/error events and scripting-derived document/frame identity                                                                | Source present; filtered events explicitly rejected                                                                      |
| MV3 worker wake and activity                                                              | Worker preload/identity gates, event subscriptions, WebSocket idle reset and persistent alarm owner                                               | Existing real-worker probes available, not yet native-backend qualified                                                  |
| Popups and extension windows                                                              | Existing sandboxed browser-profile extension documents, exact extension-origin guards, owner lifetime and popout reuse                            | Real child windows are existing workflow, not a streamed replacement pane; UI gate depends on unopened menu/overlap work |
| Notifications/context menus                                                               | Host-owned policy, permissions and platform-specific failures                                                                                     | Source present; some platform notification buttons unsupported                                                           |
| Permission changes                                                                        | Manifest contains checks and added/removed event plumbing; optional `permissions.request` explicitly fails                                        | Ordinary optional-permission workflows are an actual incompatibility                                                     |
| Native messaging, OAuth identity, storage sync/managed, DNR                               | No new bridge supplied by this owner                                                                                                              | Native messaging/OAuth/DNR require explicit runtime proof; Electron documents sync/managed storage as unsupported        |

[Electron extension subset](https://www.electronjs.org/docs/latest/api/extensions)
also requires persistent sessions and explicit load on restart. APIs absent from
its supported list are provisional. Keep these boundaries separate from Paseo's
own compatibility methods; a preload shim cannot establish all native Chrome UI
or security semantics.

## Practical corpus and admission order

First reuse the repository-owned MV3 fixtures already in the capture harness:
`extension`, `compatibility-extension`, `event-subscription-extension`,
`worker-activity-extension`, `alarm-extension` and `generic-window-extension`.
Their manifests, scripts and licences are existing inputs, so no downloads or
package additions are needed. The profile harness currently creates resident DOM
webviews and its compatibility helper uses legacy renderer registration. Adapt
only its browser backend to the actual production NativeBrowserViewOwner while
retaining real persistent session, catalogs, worker APIs, sender/identity security
and existing assertions. Do not report an old webview pass as native qualification.

Smallest extension gate: existing `browser-profile` group with its native backend,
focused owned content-script/local-storage/message probes and exact native tab ID
mapping, followed by one write/read pair across an owned Electron process restart.
No third-party accounts, native credential bridges or menu freezes are required for
that first gate. Before actual popup/toolbar regression, resolve the approved menu
freeze capture-failure policy; do not disable menus or skip a broken overlay as pass.
Existing popup documents can be exercised privately without showing the app menu.

Later practical candidates, verified through publisher primary pages, are
[Bitwarden](https://bitwarden.com/download/google-chrome-password-manager/),
[uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home),
[Tampermonkey](https://www.tampermonkey.net/),
[React Developer Tools](https://react.dev/learn/react-developer-tools) and
[Tab Session Manager](https://github.com/sienori/Tab-Session-Manager). Test password
field injection/popup, real blocking requests, owned userscript execution,
developer inspection and real tab restoration respectively. DNR, optional grants,
tab mutations, native messaging and account identity remain explicit potential
failures, not capabilities inferred from installation.

No current binary version or artifact checksum is selected yet. Before a future
admitted download, resolve each publisher's current stable Store/release identity,
version, exact manifest/API needs, source/permissions/licence, archive checksum and
compressed/unpacked footprint. Keep fixtures disposable and do not use Ryan's real
vault, cookies, login or extension folder. Record package-by-package working and
failing workflows. Extension update/rollback/catalog policy needs a concrete
reviewed implementation before dependent update QA; the current disabled update
path is not quietly counted as supported.

## Validation admission and review packet

Current source packet: `.dev/native-browser-handoff/source.patch` plus source file
hashes and handoff metadata. The current qualification freezes the actual runtime
source/output; the packet includes retained historical prototype code and excludes
duplicate binary evidence. Shared-file changes must be assembled against the owning
base, not applied wholesale over newer root changes.

Next fixture work receives its own targeted formatting/lint/typecheck and changed
existing suite only when source changes. No already-green ownership/profile cases
or full suites repeat merely because another gate starts. Request serial runtime
admission separately with exact files, process/port/display ownership, growth budget
and failure stop. No current runtime, dependencies, global tooling, commits, pushes,
release or live app/daemon controls are authorized by this source-only plan.
