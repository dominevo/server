---
id: D1135
title: The admin sidebar is grouped by what the operator manages, an address names what the page is, and an old address is not kept
status: accepted
date: 2026-12-06
supersedes:
applies-to:
  - packages/addon-admin-ui/src/lib/nav-data.ts
  - packages/addon-admin-ui/src/lib/addon-page-sections.ts
  - packages/addon-admin-ui/src/layouts/AppLayout.tsx
  - packages/addon-admin-ui/src/App.tsx
---

## Context

The admin sidebar had 23 built-in entries (30 with addon pages) in groups named
after the architecture: Detection, Cluster, Administration. The operator could
not tell Integrations from Connectivity, Addons from Addon settings, or why
"Administration" contained "System". About 70 second-level tabs sat under those
entries, and the device page opened on console panels (Logs, REPL, Events,
State) rather than the device. The UX analysis of planning#959 measured this,
and the operator approved a regrouped tree.

Admin addresses are also written outside the admin app:

- notification taps (D305, D708): `/system/addons`, `/system/nodes`;
- the orchestrator's rebalance suggestion: `/system/pipeline?...`;
- the alerts builtin, the agent UI and the CLI MCP tools.

The admin app also publishes its navigation as data to the shell (D1096).

Two ways were weighed:

- **Keep every address and move only labels.** "Recordings" would stay at
  `/archive`, and "Storage & backup" at `/system/data`. This protects links
  already sent, but the address then contradicts the label forever.
- **Rename the addresses and keep a permanent redirect for each old one.** The
  router had already gathered about twenty such redirects, some of them chained
  (`/system/storage` → `/system/data`, `/recordings` → `/archive`), and every
  regroup would add more.

The operator chose a third way: rename, and keep no redirect.

## Decision

The sidebar is grouped by what the operator manages: an unlabelled top group
(Home, Devices, Rooms, Automations, History, Viewer), then Cameras, Connections
and System.

An admin address names what the page is. When a page is renamed or merged, its
address changes with it, and the old address is removed. It does not become a
redirect. The router keeps no legacy redirects at all; an unknown path shows the
not-found page, with a link to Home.

Every address written by code — notification taps, alerts, suggestions, the
agent UI, the CLI, the docs — is changed in the same piece of work that renames
the page.

Addon pages declare one of the well-known sections: `cameras`, `connections` or
`system`. The old ids `detection`, `cluster` and `administration` are accepted
as aliases of `cameras`, `system` and `system`. A section id is data in a
published manifest, not an address, so the alias costs nothing and keeps an
addon that was published earlier in its group.

## Consequences

- A link sent before the rename stops working: a notification already in a
  phone or an inbox, or a bookmark. It lands on not-found, with a link to Home.
  The operator accepted this.
- Search keeps an old label in the item's `keywords`, so typing the old name
  still finds the page.
- The sidebar renders sections from the data table, not by index.
- `/` lands on Home, not on the last location.
- The CLI MCP `nav:` label arrays move with the labels.

## Enforcement

- `admin-app-manifest.spec.ts` pins the sections and items of the published
  manifest.
- `scripts/check-admin-paths-declared.ts` lists every admin path literal written
  outside `addon-admin-ui`, in `docs/` (not history) and in the skills, and fails
  when one is not a declared route. It judges `/system/…`, `/devices…`,
  `/integrations…` and the retired top-level addresses; `/addon/…`, `/login` and
  other segments the hub's own HTTP surface or the file system share are not
  judged. It extends `check-notification-tap-targets` to every writer and is
  wired into `checks.yml`.
- `legacy-routes.spec.tsx` asserts that the router declares no `Navigate`
  route.
