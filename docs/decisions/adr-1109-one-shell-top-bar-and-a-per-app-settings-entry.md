---
id: D1109
title: One Shell top bar with fixed slots in every app, a per-app settings entry, and a This device page
status: accepted
date: 2026-11-29
supersedes:
applies-to:
  - packages/types/src/capabilities/app-source.cap.ts
  - packages/addon-admin-ui/src/server/admin-app.ts
  - packages/addon-pipeline-orchestrator/src/viewer-app-source.ts
  - viewer/src/apps/AppTopStrip.tsx
  - viewer/src/apps/AppDrawer.tsx
---

## Context

The viewer Shell had no single top bar. Three separate pieces each drew their own
bar: the home bar on the Viewer list pages, the screen header on the Viewer inner
pages, and the top strip of an embedded app (Admin, Homematic CCU). Anything meant
to sit at Shell level (the job queue, the search, the notification bell, a settings
entry) was placed in one of the three and missing from the others. The failures
seen in practice were:

- The job queue (Activity) was tied to the Viewer's home bar, so an embedded app had
  no way to reach it.
- The Viewer's settings were reachable only through the drawer's account sheet,
  three taps away. The phone bottom bar had no Settings entry, and an app that
  declares no settings (Admin) hid the entry entirely.
- Notifications appeared twice: as a Viewer tab and as a bell in the top bar.
- Device-level settings (theme, language, haptics, network route, logs, cache) sat in
  the Viewer's settings beside the Viewing profiles, so one page mixed device state
  with viewing preferences.

D1102 listed "Viewer settings as a gear in the HomeBar" as a rejected alternative.
The operator reversed that after the audit (planning #792), because a fixed top-bar
settings slot is the only place every app can offer its own settings in one
position. This record amends D1102 and relates to D1096. It does not supersede
either: their other rules stand.

## Decision

The viewer Shell has ONE top bar component. It is configured per app and per
screen, and it has fixed slots in every app:

- the avatar, which opens the shell drawer;
- back;
- the title;
- search, on wide screens only;
- Activity, the Shell's button over the hub jobs capability;
- the app-settings gear.

The home bar and the embedded-app strip become two configurations of this one
component. In an embedded app the avatar replaces the hamburger, and the reload
control and the LOCAL/REMOTE badge move into the drawer header.

The gear is drawn only when the active app's `app-source` entry declares
`settings: { label?, path }`. Tapping it opens that path. Viewer declares `/settings`
(the Viewing settings). Admin declares `/system/settings`, labelled "System". An app
that declares no settings gets no gear.

Notifications appear once. The Viewer's notifications tab stays and the top-bar bell
is removed.

Device-level settings live on a separate Shell page, "This device", opened from the
account menu. It holds the theme, the language, the app icon, haptics, open at
launch, the network route, the version and updates, logs, cache and reset. The
`/account` page stays "identity on this server". Settings profiles stay with the
Viewer's Viewing settings.

Activity is the Shell's button over the hub jobs capability. Admin's own Activity
button shows in the sidebar header when the app is framed (the footer is the shell's).

Rejected alternatives:

- Keeping three top bars and only moving the settings entry into each.
- Settings as a per-app row inside the drawer (this was D1102's rejected option and
  stays rejected).
- Device settings kept on `/settings` beside the Viewing profiles.

## Consequences

- An app's settings are reachable in one tap from every screen, through the same
  position. An app with no settings shows no gear, so a disabled control never
  stands in for a missing feature.
- `settings.path` is the only thing the Shell reads to draw the gear. The Viewer's
  settings tap must honour the declared path instead of a hard-coded route; the
  current hard-coded route is what this record replaces.
- Admin must declare `settings` in its app source before the gear appears for it.
  Until it does, Admin shows no gear. This record does not change the capability
  schema, so no server closure publish is needed for the entry itself.
- Notifications have one home, the Viewer tab. Anything that linked to the bell
  must link to that tab instead.
- Device settings move out of the Viewing page. Any link or test that expects the
  device rows under `/settings` must be updated with the move.
- The viewer layout change is co-designed with the operator (planning #792). This
  record is the decision; the phased implementation is tracked on that issue and
  is not part of this record.

## Enforcement

Review only. No guard checks the top-bar slots, the gear condition, or the location
of the device settings. The cap field `settings` is typed by `app-source.cap.ts`,
so a malformed declaration is rejected by its schema; that is the only automated
check on this rule.
