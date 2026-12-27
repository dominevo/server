---
id: D1289
title: The widget reads about the system are protected methods whose provider asks for an administrator
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - server/backend/src/device-tiles/health/health-reads.ts
  - packages/types/src/capabilities/device-tiles.cap.ts
  - packages/types/src/device-health/**
---

## Context

A phone widget shows an administrator the state of the system: batteries, nodes,
storage, recordings (planning#1667). It holds a narrow credential that reaches
`device-tiles` and nothing else. The sources are methods of administrators on
other capabilities. Two obvious ways were rejected:

- `auth: 'admin'` on the new methods. That gate wants a full administrator
  session, so the widget's credential would be refused for everybody.
- Granting that credential the source capabilities. Every phone would then hold
  the storage, node and recorder methods for the sake of three numbers.

A second question was who judges "low" and "offline". The rules lived inside the
notification centre; a copy on the hub would have drifted from it.

## Decision

The reads are `protected` methods of `device-tiles`, and the provider itself
refuses whoever is not an administrator. It reads the role live, never from the
credential or a cache, before the first source is read and again before the
answer leaves. The refusal is a typed answer without any figure. The rules are
pure functions in `@dominevo/types` (`device-health/`). The notification centre
and these reads use the same ones for a battery and a consumable. For a device
offline they share the 90 s and what an accessory is: the notification judges
events against its own ledger, the reads judge the state as it stands.

## Consequences

The credential of a phone or a watch gains no access. The method tier says
"protected", so the tier list alone does not show that three of the four want an
administrator: the method descriptions do. A new system read for a widget goes
through `forAdministrator` in `healthReads` (`health-reads.ts`), not directly on
the provider. A
threshold is changed in `device-health/` and moves the notification with it.

## Enforcement

`server/backend/src/device-tiles/health/__tests__/system-reads.spec.ts` (every
refusal, also for a role lost between two calls and during one) and
`server/backend/src/api/trpc/__tests__/watch-owner-reach.spec.ts` (the
credentials reach the four methods). Nothing stops a new copy of a rule: review
only.
