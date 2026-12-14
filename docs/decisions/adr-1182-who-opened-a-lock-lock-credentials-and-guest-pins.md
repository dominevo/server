---
id: D1182
title: Who opened a lock, lock credentials and guest PINs
status: accepted
date: 2026-12-14
supersedes:
applies-to:
---

## Context

A lock event says that a lock was opened, but not by whom. The operator needs the
name of the person who used the keypad, and the lock's own user table is the only
place that name is stored. Three things follow from that and are decided together:

- The actor of a transition means "who asked the hub". A person at a keypad is a
  change the device made on its own, so the actor is not the right place for them.
- A lock can have no event fires at all (for example an imported Home Assistant
  lock), yet its last operation and its notification subjects still need the
  principal. Fires are droppable telemetry (D8), so they cannot be the only carrier.
- Guest PINs have an expiry. A lock's own schedules are optional, depend on the
  lock's clock, and leave the credential on the lock after Dominevo has decided it
  is over. Storing a PIN so that it can be written again later would keep a secret
  at rest in Dominevo.

## Decision

1. **Who opened is an optional `principal` on the device's event fire and on the
   `device` actor of a transition**, shaped
   `{ kind: 'lock-user', userRef: … | null, name: … | null, method, source }`. It is
   not a new actor kind. The lock-control slice also carries
   `lastOperation: { operation, at, principal } | null`, so a lock without fires and
   a notification subject still have the principal. Fires are droppable telemetry
   (D8), so the principal must not depend on a fire alone.
2. **The name is the one stored on the lock's own user table.** The owning addon
   resolves it from its cache (D224) and freezes it in the row at write time, so
   reusing a slot never rewrites history. An unknown name is `null` and is rendered
   as "User N · method" (D393). A cache miss never delays the fire.
3. **A vendor-neutral `lock-credentials` device-native capability manages users and
   credentials.** A PIN is a secret-marked input. It is written to the lock and is
   never stored, returned, logged, or placed in a slice or an event. The user table
   is read only on the operator's request, because reading it wakes battery locks
   (planning#793).
4. **Dominevo is always the expiry authority for a guest PIN.** A lock's own
   schedules are a backstop only, used when the lock supports them and its clock is
   valid. The PIN is written at creation onto a disabled user, so Dominevo never
   holds it. It is enabled at the start of the grant, and at the end it is disabled,
   cleared and deleted. A hub builtin reconciles the persisted grants against the
   clock on boot and every minute; no in-memory timer is trusted (D49). A lock that
   is offline at expiry stays `revoke-pending`, is retried, is logged and raises an
   alert. An unlock by an expired guest raises a security alert.

## Consequences

- A lock without event fires still reports its principal, through `lastOperation`.
- The name in a row is frozen when the row is written, so slot reuse does not
  rewrite it. The flip side: the first operation by a user after a cold cache is
  recorded with `name: null` ("User N · method") and stays that way; the lookup it
  starts names the next operation.
- A guest PIN is never stored by Dominevo. It is written to the lock on a disabled
  user.
- A lock that is offline at expiry stays `revoke-pending`, is retried, logged and
  raised as an alert.
- Locks that support their own schedules get a backstop only when their clock is
  valid; Dominevo's reconcile is the expiry authority either way.
- Mapping lock users to Dominevo persons is not part of this decision. The operator
  deferred it.

Alternatives rejected:

- **A new actor kind** for the lock user. It breaks exhaustive switches and the
  actor filter, and the actor means "who asked the hub".
- **Mapping lock users to Dominevo persons.** Deferred by the operator.
- **Lock-side schedules as the only expiry mechanism.** They are optional,
  depend on the lock's clock, and leave the credential on the lock.
- **Storing PINs so that they can be written again.** A secret at rest.

## Enforcement

Review only, as far as this record states. The approved plan (planning#1234)
names no guard or test for these rules; add one there when the work is planned.
