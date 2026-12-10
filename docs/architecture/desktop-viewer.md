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
  - packages/desktop/src/role-setting.ts
last-verified: 2026-12-10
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
