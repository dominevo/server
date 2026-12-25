---
id: D1258
title: A rule hides a dashboard widget and is never a permission
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/types/src/schemas/dashboard.ts
  - packages/addon-admin-ui/src/dashboards/model/visibility.ts
  - packages/addon-admin-ui/src/dashboards/widgets/**
---

## Context

A widget can be shown on some screens only, to some people only, or while a condition is true. The
three read like access control and are not: the document reaches every person the dashboard is shared
with, whole. Somebody who hides a lock from a guest with a rule has hidden a drawing, not the lock.

Two things follow that are easy to get wrong. A condition names a device, and the person who looks at
the page may not be allowed to read it. And some widgets draw what the hub gives to fewer people than
those who may see the dashboard.

## Decision

`visible` decides what is drawn. Access comes from `devices` alone (D1241), never from `visible` or
`config`.

- A condition is judged by the hub with the rights of the person who LOOKS. A device that person may
  not read, an unknown state or a judge that did not answer all SHOW the widget: a rule that could
  not be read must never look like one that said no (D315).
- A widget that reads something of its own reads it as the person who looks. Without the right it
  says "not available", never an empty list. The latest events ask only for the cameras that person
  may see, since the hub refuses the whole read for one it may not give.
- A widget the hub fills for administrators only (the chart, the large device card) is not offered to
  others, and says "not available" when one of them looks at it.

## Consequences

- The editor says that a rule hides and does not protect. To keep a device from somebody, do not
  share a dashboard with it.
- A person who is not an administrator names only the owner and the people the dashboard is shared
  with, and cannot write a condition: the list of what can be compared is for administrators today. A
  stored condition stays as it is.
- The list of people is drawn with its search alone (`searchOnly` of `ScopeSelector`), and so is the
  list of calendars. This is an exception to D1158 for things that never have a type, a role or an
  area. A list of devices keeps its filter row.
- A clock follows the screen, or a zone chosen in the widget: the zone of the site is given to
  administrators only.

## Enforcement

Specs only, in `packages/addon-admin-ui/src/dashboards`: `visibility.spec.ts`,
`use-verdicts.spec.tsx`, `camera-events.spec.tsx`, `house-widgets.spec.tsx`, `device-card.spec.tsx`
and `offers.spec.ts`. That the editor never presents a rule as protection is review only.
