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
only to see the device; anybody else needs the exact right each (an administrator holds them all)
widget opens. Invisible devices are answered first and alone. When nothing can answer the question
yet, the save fails and writes nothing.

The index of who is offered what answers "no" until it is loaded, and a dashboard that cannot be
read again leaves it.

## Consequences

- The access derived for other people must stay capped at the owner's live reach, because an owner
  may place a widget that opens more than they hold.
- A device the saver no longer sees stays on the dashboard while its use does not rise.
- The history methods are for administrators today, so another editor cannot add a chart.
- Moving a dashboard to another device is not offered on a device replacement: it would place a
  device nobody checked.

## Enforcement

Specs only: `dashboards-service.spec.ts`, `dashboards-addon.spec.ts` and `no-derived-access.spec.ts`
in `local-auth`, `person-device-reach.spec.ts` in the backend. Each check was removed once and a
spec failed.
