---
id: D1268
title: A found device is offered and refused by one rule, and the identity index says that it already exists
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/discovery-offers.ts
  - packages/system/src/builtins/device-manager/same-device.ts
---

## Context

The proposal list, the scan and the tab of an integration each hid what they thought was already there, with their
own test, and the call that adds a device tested nothing. One physical camera found by two addons was offered
twice and could be added twice. A device dismissed in the list came back in the next scan. A provider that found
a device through one of its connections named the integration in an untyped configuration field, so the hub could
not tell where the device would go, nor that the integration was off, before the add.

## Decision

`DiscoveryOffers` judges every found device, for every list and for the door that adds it. What the addon already
has, an integration already set up, what was dismissed and what belongs to a deleted integration are hidden.
What another addon already added is shown, named, and refused. A found device is not added to an integration
that is switched off, not even when the caller names it. Where a device would go is `DeviceOwners`' own answer
(D1256), asked without effect.

"Another addon already added it" is answered by the identity index (D1059) at the grade it links devices by itself:
two strong identifiers, or the MAC and the address, with no second device that fits.

An addon that still names the integration in the untyped field is not offered and is refused with "update the addon".

Rejected: hiding a device another addon has, because the operator looks for it and finds nothing that explains why;
one identifier as proof, because a bridge and the devices behind it can report one MAC; a test in the page only,
because the command line and the tools add devices too; reading the untyped field as a fallback, because the two
would drift and a miss puts the device under the wrong integration.

## Consequences

A match depends on what providers declare: a found device with a MAC only, or without identifiers, is still
offered. Dismissed devices are not in a scan's answer for any caller until they are restored. The candidates of an
adoption provider are not compared with other addons. A manual add (`createDevice`) into a named integration that
is off is still obeyed (D1256).

A read that fails hides nothing and refuses nothing: the owner rule still stands behind the door.

## Enforcement

`discovery-offers.spec.ts` runs each case through both lists, the scan and the door on the real record store.
