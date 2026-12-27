---
id: D1303
title: A lock user's name is kept by the addon that owns the lock, and resolved once when the operation is recorded
status: accepted
date: 2026-12-27
applies-to:
  - packages/addon-matter-broker/src/matter-lock-person-names.ts
  - packages/addon-matter-broker/src/matter-lock-user-holder.ts
  - packages/addon-matter-broker/src/matter-lock-auto-read.ts
  - packages/types/src/capabilities/lock-credentials.cap.ts
  - packages/addon-admin-ui/src/components/device/lock-access/**
---

## Context

Many locks hold their users with no name, and the ones that hold a name hold ten characters. A
notification, "Operated by", Interactions and an automation all show who opened a lock
([D1182](adr-1182-who-opened-a-lock-lock-credentials-and-guest-pins.md)), so on such a lock all of
them could say only a slot number. Writing the name to the lock is no answer: it wakes a battery
lock, some locks refuse it, and it cannot follow a household account that is renamed.

A resolver on the hub was considered: the names in one place beside guest access, and every
consumer asking it for the name of `(device, slot)`. It was rejected. Each surface that shows a
principal would need the call and its failure path, a surface that forgot it would show a slot where
its neighbour shows a name, and the rule engine would read another process between an edge and its
evaluation.

## Decision

The addon that owns the lock keeps Dominevo's name per user slot in its per-device store and puts it
on the principal when it records the operation; nobody else resolves a name. The name is free text
or a household account, whose display name is read at that moment. It wins over the lock's own name;
without it the lock's name is used, and with neither the readers say "User N". Naming writes nothing
to the lock.

## Consequences

- An operation keeps the name it was recorded with. Naming a user does not rewrite the past.
- A slot that is emptied or given to somebody forgets its name: the next person in it is somebody
  else. The lock's event is applied whatever its age, unless it is from before the name was given (by
  the event number, else by the time): a replay after a restart takes nothing away.
- A change nobody heard of is found by a complete table read: the slot is gone, its unique id is
  another one, or it has none of the credential slots it had. In doubt the name goes.
- What remains: when the change was never heard, the old name is shown until a table read, and a read
  cannot tell if the lock gives no unique id and the new person has a credential slot the old one
  had, or if nothing was known of the holder when the name was given. Reading the table on a timer
  would shorten that and was refused: it wakes a battery lock. The operator can read it, or change
  the name.
- An account id stays in the store and in the admin's own read (`listUserNames`). It is in no
  event, slice, text or log. A deleted account falls back like a missing name.
- The store is per device, so it goes away with the device (D865) and needs no hook of its own.
- Another provider that implements `lock-credentials` keeps its own names behind the same methods.
- The user table is read by the provider itself on two occasions: it was never read, or the lock
  named a slot the table does not hold. One read answers for every new slot: a table read less than
  an hour ago is not read again for the next one, whose name is asked for alone. A read that failed,
  or did not find the slots, is not repeated for 24 hours. There is no timer.

## Enforcement

`matter-lock-people.spec.ts` (precedence, live account name, forgotten slots, late and
replayed changes, the order of the fires, the bounded automatic read) and `lock-naming-model.spec.ts` (what the Access tab may call unnamed or never seen).
`check-device-settings-standard` keeps per-device config in the per-device store.
