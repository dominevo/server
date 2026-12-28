---
id: D1241
title: A dashboard save is judged on the own reach of the person who saves it
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/system/src/builtins/local-auth/dashboards/**
  - packages/types/src/capabilities/dashboards.cap.ts
  - server/backend/src/auth/person-device-reach.ts
---

## Context

A dashboard shared with somebody is meant to open the devices on it to them. So placing a device on
a dashboard gives access away, and an editor could use the owner's reach to do it: a camera widget
on a lock, swapped for a tile, would hand its editor the lock's command. Judging a save against the
owner's rights allows exactly that. Judging every device of the document against the editor breaks
the opposite case: an editor who cannot see one device already there could not rename a page.

The first rule asked the exact right of everybody. It stopped a person who may only look at a lock
from putting its tile on their own dashboard, although nothing would have been given away.

## Decision

A save compares the devices of the stored document with those of the new one. Only what ROSE is
judged: a new device, or one that gains commands, camera or chart. The person who saves is judged
on their OWN live reach, asked of `authorize`, never on a reach a dashboard derives. The owner needs
only to see the device; anybody else needs the exact right each widget opens (an administrator holds
them all). Invisible devices are answered first and alone.

Whether a person sees a device has three answers: seen, hidden, not known. Not known (nothing
answers yet, or the hub's mirror does not hold the device) fails the create, the update or the copy
and writes nothing. A copy drops a widget only for a device that is hidden for sure (D315).

The index of who is offered what answers "no" until it is loaded, and a dashboard that cannot be
read again leaves it.

## Consequences

- The access derived for other people must stay capped at the owner's live reach, because an owner
  may place a widget that opens more than they hold.
- A device the saver no longer sees stays on the dashboard while its use does not rise.
- A device that no longer exists answers like a hidden one once that is confirmed, and "not ready"
  until then. Confirmed means that a read which did return a known device did not return this one,
  after the whole fleet was read once. A failed read, an empty fleet or an answer without any known
  device confirms nothing (D49). A device below a confirmed absent one counts as absent too. An
  administrator is not refused for a device that is unknown or gone.
- A chart needs the two history reads it calls, which follow the devices a person may view. So another
  editor adds a chart of a device they see (planning#1695).
- Moving a dashboard to another device is not offered on a device replacement: it would place a
  device nobody checked.

## Enforcement

Specs only. In `local-auth`: `dashboards-service.spec.ts`, `dashboards-hardening.spec.ts`,
`dashboards-addon.spec.ts` and `no-derived-access.spec.ts`. In the backend:
`person-device-reach.spec.ts`, `dashboard-events.spec.ts` and `dashboards.router.spec.ts`.

On 2026-12-24 each of these was taken out alone and at least one spec failed: the "not known" answer
(in the check and in the backend), the start of the dashboards at boot, the arming and the
registration of the device removal hook, the reload of the index after a user is deleted, grant
writes through the dashboards queue, the clearing of the index after a failed load, the check for a
disabled account, and reading past the first page of rows.
