---
id: D1256
title: The hub decides which integration owns a device before the device is created
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/device-owner.ts
  - packages/system/src/builtins/device-manager/owned-creation.ts
  - packages/system/src/builtins/device-manager/integration-shape.ts
---

## Context

A device was created first and stamped with its integration afterwards, by whoever happened to know it: the
screen, the provider, an adoption job, a tool. A path that did not know it left the device without an owner,
and a stamp that failed was a warning in the log. An addon with no integration yet (devices found on the
network and added one by one) always ended there. Such a device is on no integration's page and does not
follow anything done to an integration. The command line tools had their own copy of the choice, which
refused where the hub would have picked.

## Decision

Every device belongs to an integration, decided by the device manager BEFORE the provider is called.
`DeviceOwners` (`device-owner.ts`) holds the rule and is the only writer of the owner column.

- An integration named by the caller is used after a check: it exists and belongs to the addon. Composed
  devices and the devices of a core block belong to the integration of `core-blocks`; nothing else may live
  under another addon.
- With none named, the device goes to the addon's default integration: the one of its `default` kind, else
  the lowest-numbered enabled one. There is no "which one?" question; several candidates are logged.
- An addon whose devices are reached one by one and that has no integration gets one, named after the addon,
  once even when two adoptions arrive together. An addon that needs an address or an account first cannot
  have one invented: the device goes to the lowest-numbered enabled one it has, and with none the add is
  refused with a sentence that says what to create.
- An addon that describes no device integration (phones and personal devices) has none, by declaration.
- A child has the integration of its parent, always: the kernel names the parent when it stamps a new child,
  and registering a child whose row says otherwise corrects it and what is below it.
- An owner is never replaced silently. `deviceManager.moveToIntegration` (administrators) is the one way.
- A refusal creates nothing. An owner that cannot be written after the device exists, or that was deleted
  meanwhile, fails the add and takes the new device away again.
- An add takes away only a device it made itself: newer than its start, under no other integration, and with
  no other add of the same addon running at the same time. In doubt the device stays and an error names it.

"Reached one by one" is read from what published addons already answer (`integration-shape.ts`): the instance
kind brings devices, it has no connection to test (`canTest` is false), and it either scans the network or is
declared single. No addon has to be published again for the rule to hold.

An addon with both shapes (recorders and single cameras) may list an integration before it has read which of
the two it is. It says so (`kindUnread`), and the hub decides nothing on such a row: a camera put under a
recorder would be deleted with it. When no default integration is known and one is unread, the add is refused
with "try again in a moment". An addon published before that field is recognised by a connection that offers a
scan.

Rejected: a declaration that each addon adds, because until every addon is published the devices found on the
network would stay without an owner; and keeping the stamp after creation with a repair pass, because every
new path could forget it again.

## Consequences

An add can now fail where it used to leave a device without an owner, so every screen that adds a device must
show the reason. The answer of `adoptDevice` and `createDevice` names the integration and says whether it was
created. `deviceManager.previewDeviceOwner` gives the same decision without its effect, for a preview.

Only the hub makes a default integration: an addon that adds a device by itself goes through
`deviceManager.createDevice` and names none.

An integration created for an add that the provider then fails stays: the next try uses it. A manual add
that fails after the provider reserved its row leaves that empty row, without an owner; a retry uses it. A caller that
names a disabled integration is obeyed; only the default choice refuses a switched-off one (amended by
[D1268](adr-1268-a-found-device-is-offered-and-refused-by-one-rule.md): a FOUND device is refused by a switched-off one too). Devices without
an owner from before this rule are reported and repaired as [D1259](adr-1259-a-device-without-an-integration-is-reported-first-and-repaired-only-when-it-can-belong-to-one.md) says.

An addon that declares its connection wrongly (a kind that cannot be tested, yet needs an address) would be
given an integration that reaches nothing. A new provider with a connection must declare `canTest`.

## Enforcement

`DeviceRowFieldPatch` leaves the owner out, so no other row write compiles with it.
`device-owner.spec.ts` runs the rule on the real SQLite store (no integration, one, several, two adds at once,
an owner that cannot be written or was deleted meanwhile, overlapping adds of one device, a child before its
parent or stamped with another integration), `integration-shape.spec.ts` pins the signal, and
`device-owner-door.spec.ts` in the backend proves that the device manager and `core-blocks` reach the hub's create from inside its process.
