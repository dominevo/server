---
id: D1203
title: A builtin addon serves assets only from assets/<addonId>/ of the closure
status: accepted
date: 2026-12-20
supersedes:
applies-to:
  - server/backend/src/api/static/addon-asset-response.ts
  - server/backend/src/core/addon/addon-registry.service.ts
---

## Context

`/api/addon-assets/<addonId>/<path>` confined a request to the addon's package
directory. For a builtin that directory is the whole framework closure, so
`GET /api/addon-assets/calendars/package.json` answered 200 without a session
(and `dist/**` was reachable the same way).

## Decision

`addonRegistry.getAddonAssetRoot(id)` is the one resolver. A builtin is served
only from `<systemDir>/assets/<addonId>/`; an installed addon only from `assets/`,
`dist/rn-app/` and the file its manifest names as `icon` (pages and widgets have their
own routes), so `package.json` and server code are never served. The route resolves paths against the package dir (a manifest icon
`assets/<id>/icon.svg` keeps its URL) and `resolveAddonAssetFile` refuses
anything whose real path leaves the confinement root: traversal (also encoded),
absolute paths, NUL, symlink escape. A refusal is 403 and one debug line per
addon, reason and path.

## Consequences

A builtin's native app bundle or icon must live under `assets/<addonId>/`
(`packages/system/assets/<id>/`, copied into the closure by
`sync-system-into-server`).

## Enforcement

`server/backend/src/api/static/__tests__/addon-asset-response.spec.ts`.
