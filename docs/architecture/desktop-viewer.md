---
title: Desktop app and the viewer role
covers:
  - packages/desktop/src/product/desktop-product.ts
  - packages/desktop/src/role/boot-role.ts
  - packages/desktop/src/role/effective-role.ts
  - packages/desktop/src/role/viewer-window.ts
  - packages/desktop/src/role/viewer-app-window.ts
  - packages/desktop/src/role/viewer-protocol.ts
  - packages/desktop/src/role/viewer-connection.ts
  - packages/desktop/src/role/viewer-update-ipc.ts
  - packages/desktop/src/role/app-view.ts
  - packages/desktop/src/role/app-view-electron.ts
  - packages/desktop/src/role/hub-download.ts
  - packages/desktop/src/role/hub-file-download.ts
  - packages/desktop/src/role/viewer-navigation.ts
  - packages/desktop/src/role/viewer-page-ipc.ts
  - packages/desktop/src/role/key-hold.ts
  - packages/desktop/src/role-setting.ts
last-verified: 2026-12-24
---

# Desktop app and the viewer role

The desktop app (`packages/desktop`) is an Electron shell around the Dominevo
server. Its job differs by role. A hub or an agent runs the server as a child
process; a viewer runs no server at all and shows the hub's screens. This page
covers the viewer role. The hub and agent roles are described in
[update-and-release.md](update-and-release.md) and [network.md](network.md).

## Two products, and the role follows the product

The shell reads which product it is once, at startup
(`packages/desktop/src/product/desktop-product.ts`). The product decides the
role before any stored setting is consulted:

- The **viewer** product is a viewer by construction. It is built with
  `electron-builder.viewer.json` and has no setup window and no role picker. A
  `role` value left in its settings store, whatever it says, is not an input.
  `roleForProduct` in `packages/desktop/src/role/effective-role.ts` returns
  `viewer` for this product.
- The **node** product offers hub and agent only. A settings store that still
  says `viewer` is sent back to the setup window before any window loads a
  remote origin (`isRoleRetiredByProduct`).

This follows [ADR-0402](../decisions/adr-0402-a-certificate-bypass-is-scoped-to-the-role-that-needs-it.md),
amended 2026-09-09. The reason is security: a viewer that read `hub` from a
stale store would append `ignore-certificate-errors` and accept any certificate
for the hub it loads.

`boot-role.ts` reads the role synchronously at module load, before
`app.whenReady`, because Chromium switches must be set before the app is ready.
`role-setting.ts` validates the stored value: only the exact strings `agent` and
`viewer` select those roles, and anything else falls back to `hub`.

## Two ways a viewer window shows the hub

The viewer role has two window implementations.

**A remote hub (`viewer-window.ts`).** The window loads
`https://<hub>/viewer/dominevo/` in a persistent session partition per hub
(`persist:hub-<id>`). The hub's session cookie therefore survives a quit, and two
hubs never share a cookie jar or a certificate pin. The shell starts no child
process. Authentication is the hub's own: the page is indistinguishable from a
browser tab on the same origin.

**The bundled viewer (`viewer-app-window.ts`, `viewer-protocol.ts`).** The shell
serves the viewer web export from the privileged scheme `dominevo-viewer://app`.
The page talks to the hub directly; there is no hub URL to load in the window.
The shell owns the scheme handler, which decides what a path may read, and the
certificate trust on the one `persist:viewer` session. A certificate pin is kept
per hostname and is written only from the shell's own dialog.

Both windows never show Chromium's error page. `viewer-connection.ts` is a pure
state machine with five states, each with its own shell page:

| State | Meaning |
| --- | --- |
| `connecting` | the probe of the hub origin is running |
| `connected` | the hub answered and the viewer loaded |
| `unreachable` | nothing answered at the hub origin |
| `viewer-starting` | the hub answered, but its viewer mount is still starting (HTTP 503) |
| `cert-not-trusted` | the TLS chain was refused by the certificate trust code |

`unreachable` and `viewer-starting` are kept apart on purpose: conflating them
sends an operator to check the network for an addon that is still starting.

## Framed apps open in the shell

The viewer shows the hub's app list and the addon sub-apps in one drawer. An
addon app that is framed opens inside the shell, in a view bound to that hub's
own session partition (`role/app-view.ts`; the Electron view is made by
`role/app-view-electron.ts`). The view attaches no preload, so the hub's page
never sees the shell's bridge, and the renderer holds only a view id, never a
token or a cookie. Framed apps are the work of planning#1019, phase 1.

## A file download is saved by the window

The system browser is not signed in to the hub, so a hub file handed to it fails
or asks for a sign-in. The two kinds of window are signed in differently, and so
each saves a hub file its own way.

**The bundled viewer's window** is signed in with a token the page sends as an
`Authorization` header; its session holds no hub cookie. The page asks the shell
through the bridge, `downloadHubFile({ url, headers, suggestedName })` (bridge
API 4, `role/hub-file-download.ts`), and the shell fetches the file itself:

- Only the top frame of the bundle's page is answered (`role/viewer-page-ipc.ts`).
- Only an http(s) address on an origin `prepareHub` answered `ready` for in this
  run, and only an `Authorization` header. The shell does not know which of
  those hubs the page is connected to.
- No redirect is followed, so the header goes to the address the page named and
  nowhere else. A redirect answer is a failure, and so is an answer that says it
  was redirected or came from another origin.
- Closing the window or quitting the app stops the download. So does an answer
  that sends nothing for 60 seconds; there is no limit on the whole download.
  Each ends as a `failed` answer, with the partial file removed.
- The save dialog opens only after the hub answered 2xx. Any other answer is
  returned to the caller with its status, and its body is never saved.
- The bytes go to a temporary file beside the chosen one,
  `<name>.<hex>.part`, which replaces it only when it is complete. A crash or a
  kill of the app is the one thing that can leave that file behind. When the
  folder takes no new file the download fails, even if the chosen file itself
  could be written: writing into it directly would destroy the old file
  whenever the answer broke half way.
- The call answers `saved`, `cancelled`, `refused` with a reason, or `failed`
  with the HTTP status (`null` when the hub did not answer or the file could not
  be written).

A caller checks `bridgeApi >= 4` before it calls `downloadHubFile`; an older
shell has no such method.

**A framed app view** lives on the hub's origin and its partition holds the
hub's cookie, so a download the page starts is already signed in. A
`window.open` on the view's own hub origin, which cannot open a window, is
fetched by the view as a download (`role/app-view-electron.ts`); when the hub
answers it with a page (HTML with no `attachment`), nothing is saved.

For every download a page starts itself, in either window
(`role/hub-download.ts`):

- **The shell never picks the path.** It sets only the starting point of the
  system save dialog (the downloads folder and a name). The operator picks the
  place, and the dialog asks before it replaces a file.
- **The suggested name is reduced to a plain file name**: no directory in either
  separator, no leading dot, no control or reserved character, no direction
  override, no device name, at most 120 characters. The bridge download reduces
  its name the same way.
- **Nothing is refused by origin.** A file from another site, a `data:` address
  and a blob are saved through the dialog, as they were before.
- **A log line says how a download ended** and never carries the address, its
  query, a header, a host name or the file name.

How a download starts, and what each start becomes:

| Start | Bundled viewer's window | Framed app view |
| --- | --- | --- |
| the bridge call `downloadHubFile` | fetched by the shell with the page's header, then the save dialog | does not apply: a view has no bridge |
| `window.open` or `target=_blank` on a web address | the system browser, whatever the origin; the shell fetches nothing | on the view's own hub origin: the view downloads it. Any other address: refused and logged |
| a link that navigates the main frame away | the system browser | judged by the view's navigation rules (`role/app-view.ts`) |
| an anchor with `download`, a response with `attachment`, a blob or a `data:` address | the save dialog | the save dialog |

## Keys the page keeps from the menu

On Windows and Linux the window's menu takes Ctrl+R (reload) and Ctrl+W (close),
which a terminal needs. A page of the bundle declares the keys it keeps through
the bridge: `holdKeys(keys)`. While held, the shell keeps the menu off exactly
those key presses (`role/key-hold.ts`); the key always goes on to the page.

- Only the keys in `DESKTOP_HOLDABLE_KEYS` can be held: Ctrl plus one letter,
  with no other modifier. Ctrl+Shift+R, Alt+F4 and F11 are never held.
- On macOS nothing is held. The menu takes Cmd shortcuts there, and those are
  never given away.
- Each call replaces the list, and an empty list releases. The call answers with
  the keys the shell accepted, which is empty while the page does not have the
  keyboard.
- The hold ends by itself when the page navigates, reloads, crashes or loses the
  keyboard, so a page declares again each time its terminal gets the focus.
- The window's close button and the menu items chosen by mouse always work.

- A key is matched by the letter the layout prints on it. Where the layout
  prints no Latin letter on the key (Cyrillic, Greek), the physical key decides.
- Only the top frame of the bundle's page is answered
  (`role/viewer-page-ipc.ts`).

A caller checks `bridgeApi >= 4` before it calls `holdKeys`. A framed app view
has no bridge, so a terminal inside a framed view cannot hold keys: Ctrl+R and
Ctrl+W still go to the menu while such a view has the keyboard.

## Updating the viewer's screens (planning#1109)

The bundled viewer packs a copy of the web export as a fallback, but the screens
it runs come from the hub. The hub serves the root export at `/viewer/desktop/`
from its `assets/viewer-desktop/` directory, with a `viewer-manifest.json`. The
shell downloads changed files into `<userData>/viewer-ota/<version>/`, checks
each sha256, and runs a new version on probation. A version that fails is rolled
back to the packed copy and blacklisted. The shell itself updates only through
the app's own updater. Every decision is logged with the `[viewer-ota]` prefix
in `shell.log`.

The client is `packages/desktop/src/role/viewer-ota.ts`, <!-- drift-ok: lands with planning#1109 -->
with its policy and
state in `viewer-ota-policy.ts` and `viewer-ota-state.ts`. <!-- drift-ok: lands with planning#1109 -->
The hub side is `server/backend/src/api/static/viewer-desktop-static.ts`. <!-- drift-ok: lands with planning#1109 -->
This code is on the
feature branch and is not yet on the main branch; the full description is in
the OTA section of [update-and-release.md](update-and-release.md) on that branch.
