---
id: D1220
title: The phone's open button goes where the hub says - an app and a target chosen by one function
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - packages/types/src/notification/open-target.ts
  - packages/addon-post-analysis/src/notification-center/dispatcher.ts
  - packages/system/src/builtins/personal-devices/push/push-payload.ts
---

## Context

The phone's notification has an "open in app" button. It could only do what the plain tap does: the
push carries `tap` NAVIGATE `<clickUrl>`, and the default click URL is a viewer web link for a camera or
an admin page for a system event. There was no way to name a plugin app, and the phone mapped apps to
icons by hand. The operator (2026-12-21, 2026-12-22) asked for a typed destination made of known values,
owned by the hub, with no dependence on the public viewer redirect for a native push.

## Decision

The sealed native push carries a top-level field beside `tap`: `open: {app, target, icon?} | {url, icon?}`.
`app` is the id `apps.listApps` returns (never an addon id), `target` is `<kind>:<value>` for the app to
parse, `icon` is a catalog icon key the hub picks per destination. `decideOpenTarget`
(`packages/types/src/notification/open-target.ts`) is the one function that picks it: a click URL a rule
authored or a sender supplied wins and becomes `{url}`; a detection is `viewer` `camera:<deviceId>@<epochMs>`;
a media item is `media` `item:<itemId>`; a calendar reminder is `calendar` `day:`/`event:`; a system event
stays `{url}` to the admin page (the operator: admin for now, a device detail page in the future dashboard
app replaces it). A destination whose app is not an `apps.listApps` id gets no `open` (a group message's
"that notification in the History" has no app id today), and the app then does what `tap` does. `tap` stays
until an app that reads `open` has shipped. The field is `.optional()`, never a default.

## Consequences

The push carries a few dozen more sealed bytes; `open` is shed together with `tap` at the first body cut,
and counted by the same relay budget check as every other field. Each app declares the kinds it parses in
`acceptsTargets` (`viewer`: `camera`, `media`: `item`, `calendar`: `day`, `event`). Non-native notifiers
ignore `open`.

## Enforcement

Specs: `open-target.spec.ts` (the decision), `dispatcher-app-link-tap.spec.ts` (the dispatcher sets it),
`push-payload.spec.ts` (sealed beside `tap`, counted by the budget, shed with the tap).
