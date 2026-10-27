# First publisher extension proposal

Metadata only. No archive, extension, account or dependency was installed.
The publisher's current stable release is [Dark Reader 4.9.133](https://github.com/darkreader/darkreader/releases/tag/v4.9.133).
Its official MV3 asset is 843,097 compressed bytes. The exact URL and publisher
GitHub SHA-256 digest are in [publisher-metadata.json](publisher-metadata.json).
The unpacked footprint is unknown. The [MIT license](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/LICENSE)
requires retaining the copyright and permission notice if redistributed.

## Source compatibility admission

The [build](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/tasks/bundle-manifest.js)
shallow-merges the base manifest with the MV3 overlay and removes browser_action.
The release permissions therefore replace the base permissions; do not assume the
MV2 base's tabs permission survives. Commands and optional contextMenus remain.
The [MV3 manifest](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/src/manifest-chrome-mv3.json)
uses a worker, popup/options document, document-start MAIN/ISOLATED content scripts,
all-frame/about-blank injection, alarms/fontSettings/scripting/storage and broad
HTTP(S) host access. These are useful ordinary-browser boundaries to test.

The [storage adapter](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/src/background/utils/extension-api.ts)
accesses chrome.storage.sync.get directly. [Startup storage](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/src/background/user-storage.ts)
reads sync during initial migration; [defaults](https://raw.githubusercontent.com/darkreader/darkreader/v4.9.133/src/defaults.ts)
also enable settings sync. [Electron](https://www.electronjs.org/docs/latest/api/extensions)
documents local storage support and excludes sync/managed storage. Our compatibility
preload retains Chromium storage/scripting and supplies no sync or fontSettings
implementation. This predicts a startup risk, not an observed runtime failure.
MAIN-world injection, commands and font enumeration also need actual qualification.
No API substitution, source patch or promise of Google account synchronization
is part of this proposal.

## Bounded future artifact and fixture

After a separate download admission, fetch only the named official MV3 asset,
verify its publisher digest and refuse any size over 2 MiB. Inspect the ZIP
central directory before extraction: refuse traversal/symlinks, over 4,096 entries
or more than 16 MiB total uncompressed bytes. Those are proposed limits, not measured
footprint. Verify the actual packaged manifest and license before loading unchanged
through the existing catalog in a fresh persistent profile. No publisher source
build, third-party dependencies, account or real vault is needed.

Extend the existing profile fixture instead of adding another runner. First gate
worker startup and exact unsupported-API errors; stop there if it cannot initialize.
Only then test actual native-page theme paint, popup toggle, page navigation,
local settings/restart, disable/reenable and clean catalog removal. Keep worker,
script-world, identity and private-resource/security checks. Block unrelated outbound
requests in the fixture and report any required remote configuration separately.
Actual React toolbar/overlap UI and Store install/update remain distinct gates.

The archive plus at most 16 MiB unpacked files must fit inside the existing 256 MiB
QA ceiling, stop at 220 MiB, logs at most 4 MiB and PNGs at most 64 MiB. No download
or runtime is currently admitted. Recheck current stable metadata before any
future fetch; a release change requires a fresh explicit asset/digest proposal.
