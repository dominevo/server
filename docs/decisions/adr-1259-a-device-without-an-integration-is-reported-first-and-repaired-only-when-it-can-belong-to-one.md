---
id: D1259
title: A device without an integration is reported first and repaired only when it can belong to one
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/ownership-survey.ts
  - packages/system/src/builtins/device-manager/ownership-repair.ts
  - packages/system/src/builtins/device-manager/ownership-alerts.ts
  - server/backend/src/core/addon/instance-lifecycle.ts
---

## Context

[D1256](adr-1256-the-hub-decides-the-owning-integration-before-the-device-is-created.md) gives every NEW device an
integration. Devices from before it, and devices whose integration was deleted, were left to two older mechanisms:
a pass at boot that stamped what it could without telling anybody, and a second copy of the same rule that ran when
an integration was deleted. Neither could say which devices had no integration, or why. The delete was also
best-effort: when a device could not be removed, the integration went anyway and the device was left with the id of
something that no longer existed.

## Decision

The device manager has one survey and one repair, and nothing else gives an owner to a device that exists.

- `deviceManager.ownershipReport` (administrators) names each device without a valid integration, the reason, and
  what the repair would do. It writes nothing. An answer that could not be read says so; it is never an empty list.
- A device is given an integration only when it can belong to ONE. This is stricter than the rule for a new device,
  which may pick a default among several: there somebody is adding the device now, here nobody knows where it came
  from. Several integrations, or one connection in an addon that also has single devices, are reported and left.
- An addon whose devices are reached one by one and that has no integration gets its default one, once.
- An addon that declares no integration for its devices (phones and personal devices) is counted apart in the report,
  not as a fault, and never gets one.
- A device whose integration is gone is repaired only in an addon whose integrations are all plain lists of devices it
  reaches one by one: there one list is as good as another. Where an integration can be a connection (an account, a
  recorder), the name of the one that is gone is evidence AGAINST the one that is left. The device stays, reported as
  `connection-gone`, for the hub's own pass and for an administrator's repair alike.
- Whether an integration exists is asked of the whole registry (`integrations.listRegistered`), never of the list the
  Integrations page shows, which hides rows. One that exists but belongs to another addon is reported and never
  replaced: moving a device is the administrator's (`moveToIntegration`).
- What cannot be known now (the integration list does not answer, the addon has not started) is a reason of its own
  and writes nothing.
- **The report comes first.** The first pass a hub makes writes down the report and the time it was made, and changes
  no device. While it waits, each pass logs what the report says that was not logged before: the first pass can run
  before the addons are up. The hub repairs by itself from a day later, or at once when an administrator calls `repairOwnership`.
- A pass is asked for by something that can change the answer (the hub is up, an addon's integrations are ready, an
  integration changed, a device registered without one). No timer waits for an addon or a node.
- Deleting an integration first claims the devices of its addon that name NO integration and can only belong to it,
  then removes its devices. The claim does not wait for the day, so it never takes a device that names another
  integration, even one that is gone: it would be deleted with an integration it was never part of. A device under a
  parent of another addon, or a missing one, is the top of its own tree for the delete as for the report.
  When one cannot be removed, or the devices cannot be read, the delete is refused with a sentence that names them and
  the integration stays, so it can be tried again. The devices already removed stay removed.

Rejected: repairing on the first boot, because nobody could look at the plan before it ran on a real installation;
guessing by name or address between several integrations, because a device under the wrong one is deleted with it.

## Consequences

A hub that takes this version has the old devices repaired a day later, not at its first boot, on the first event
after that day.

A device left over from a deleted account is never given to the account that is left. It stays reported until an
administrator moves it (`moveToIntegration`) or removes it.

An integration can be impossible to delete while the device manager is down. It used to disappear and leave devices.

If the addon is not running when its integration is deleted, its devices without an integration stay, and the log
names them.

A device left alone raises one alert per addon, closed when the reason is gone. There is no screen for the choice yet.

## Enforcement

`ownership-repair.spec.ts` runs every case on the real SQLite store and the real integration registry, and compares
each device row, its settings and its state before and after. `integration-delete-devices.spec.ts` in the backend
deletes an integration over the same store, and reads the report over the hub's own `integrations` provider.
