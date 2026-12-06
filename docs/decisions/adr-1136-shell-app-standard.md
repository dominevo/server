---
id: D1136
title: Shell apps follow one base standard, and the admin UI and the Shell build their common pages from the same primitives, not from one shared page
status: accepted
date: 2026-12-06
supersedes:
applies-to:
---

## Context

Four addons ship a React Native app into the viewer Shell (Notifications,
Homematic, Zigbee, Media). Each grew its own tab bar, buttons, cards, sheets and
tokens, and each drew its own record lists: today three hand-written rule forms
exist and the tables differ from app to app. Only two apps use the shared table.
The failure this rule prevents is the one already visible: a fix to a rule form
or a list has to be made once per app, and a user moving between apps meets a
different navigation, a different table and a different way to open a rule.

An earlier plan, in planning#927, had a step 3 that would have made the
Notifications page one common page shared by the admin UI and the Shell. That
step would have forced the admin layout to bend to a phone layout. This record
supersedes that step. No D-number recorded that step, so there is no earlier
record to mark superseded; this one states the replacement in words.

The design and its migration steps are in
[the base Shell app design](../design/2026-12-06-shell-app-standard.md).

## Decision

Every Shell app follows one base standard: at most four sections plus one
Settings entry, which is shown only when the app has something to show for that
user. Sections are switched with the bottom selector, or with a side list on
wide layouts (from 720 px). A table is a `DataList`, sortable, filterable and
searchable, with a stable name-then-id order. An editor is a pushed screen with
Back. The form model is shared in `@dominevo/ui-library/headless`, and the host
API moves to 4 for the new kit exports.

The admin UI and the Shell keep separate apps and their own layouts. They build
their rules, timelapse, summary and table pages from the same primitives (the
form model and the table model), never from one shared page.

## Consequences

- An app that adopts the standard deletes its private UI kit, its sheet frame,
  its token file and its text glyphs, and draws through the viewer kit instead.
- The admin UI consumes the shared form model and table model, and keeps its own
  page layout, tabs and dialogs. Its layout is not changed to fit a phone.
- The host API becomes 4. An app built for API 3 still loads, and an older viewer
  asks the user to update the app for a 4-only app.
- Every change to a shared primitive has to be checked in both clients.

## Enforcement

A guard, `check-rn-app-standard`, is planned in the migration (design doc, step
16). Until it lands, enforcement is review only. The planned guard refuses, under
`packages/*/src/rn-app/**`, a local kit-shaped component, a record list not
rendered through `DataList`, and a `TableColumn` without a phone role
(`check-table-mobile-roles` already refuses a column without one on the admin
side).
