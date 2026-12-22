---
id: D1215
title: The core native apps ship in one addon of their own, installed by default
status: accepted
date: 2026-12-22
applies-to:
  - packages/addon-core-apps/**
  - packages/system/src/builtins/apps-aggregator/aggregate-apps.ts
  - server/backend/package.json
---

## Context

Calendar and Intercom are `native` apps: their screens are compiled into the viewer binary, so a fix to
one needs a store release. A hub-served `rn-plugin` bundle is fixed by an OTA. Two homes were weighed
first: the Intercom in the orchestrator and the Calendar in the system package. The system package is
the framework closure, so every screen fix there would need a server publish and a hub restart, and the
two apps would live in two unrelated packages.

## Decision

One addon, `@dominevo/addon-core-apps`, holds only the bundles and the `app-source` declarations of the
core apps (Calendar and Intercom first). Capabilities, data and permissions stay in the builtins that
own them. It is a runtime dependency of `@dominevo/server` with `protected: true`, so every hub installs
it on its next boot (`ensureRequiredPackages`) and cannot remove it. One bundle directory per app,
`dist/rn-app/<appId>/`. An app is declared only while its `ready` flag (`src/core-apps.ts`) is set and
its bundle is built. While two addons declare one app id, the app list keeps one: the `rn-plugin`
declaration over any other kind, then the lower addon id, never the load order.

## Consequences

An app that is not `ready` is invisible, so the addon can be published before the screens exist. The
builtin `native` declarations stay until a viewer release carries the screens; removing them, the
`native` kind and the media-library fallback are later steps. A third core app (Notifications, today in
`addon-post-analysis`) can move in later by adding a spec; an app of one integration stays in its addon.

## Enforcement

`aggregate-apps.spec.ts` (both load orders), `addon-installer-required.spec.ts` (bootstrap list,
`protected`, an existing hub installs the new package), the addon's `app-source.spec.ts` (nothing
declared before `ready`, each entry file exports the declared `hostApi`).
