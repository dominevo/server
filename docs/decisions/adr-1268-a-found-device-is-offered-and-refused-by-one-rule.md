---
id: D1268
title: A found device is offered and refused by one rule, and the identity index says that it already exists
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - packages/system/src/builtins/device-manager/discovery-offers.ts
  - packages/system/src/builtins/device-manager/same-device.ts
  - packages/system/src/builtins/device-manager/running-adds.ts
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

The door refuses what another addon has or is adding, what goes to an integration that is off or gone, and what an
outdated addon found. It does not refuse a dismissed device or one that became an integration: those are only left
out of the lists.

Two addons adding one device take turns. An add is known before its addon is asked; another add that may be of the
same device waits for it, up to 30 seconds, and is then judged again or refused as "being added". Adds of other
devices do not wait. Until the new device declares a MAC, what discovery read of it fills in the identifiers it has
not declared; that is dropped when the add fails or the device is removed.

An addon may store a device under another id than it finds it by (`host-<ip>`, then `mac-<mac>`). The stored find is
linked to its device by `onboardedDeviceId`, at the add or by the next sweep that names it. Without the link one
addon would seem to have two devices that fit, and that proves nothing. A link that cannot be written is tried again
before the next scan or add is judged. What a sweep says of a find replaces the link, also when it names no device:
another device may have the old address now. Only an add that ended after the sweep had started to look stands.

A find that names no integration is offered in the tab of every integration of its addon that is on, and is added to
the one it is added from; outside a tab it goes to the default one.

An addon that still names the integration in the untyped field is not offered by a scan and is refused with "update
the addon". A find it had already STORED is read with that name, which also stays where the addon reads it.

Rejected: hiding a device another addon has, because the operator looks for it and finds nothing that explains why;
one identifier as proof, because a bridge and the devices behind it can report one MAC; a test in the page only,
because the command line and the tools add devices too; reading the untyped field of a new find as a fallback,
because the two would drift and a miss puts the device under the wrong integration; one lock around every add,
because an add waits for a device on the network and would hold up all the others.

## Consequences

A match depends on what providers declare: a found device with a MAC only, or without identifiers, is still
offered. Dismissed devices are not in a scan's answer for any caller until they are restored. The candidates of an
adoption provider are not compared with other addons. A manual add (`createDevice`) into a named integration that
is off is still obeyed (D1256).

A read that fails hides nothing and refuses nothing: the owner rule still stands behind the door. The one exception
is a device the identity index already proves to be another addon's while the devices cannot be read: the door
answers "try again". Inside a tab the find stays, with an undecided target. An addon that does not answer delays a
list by at most two seconds, and is not asked again until it has answered. One that always answers a little later
than that delays every list that asks after its last answer.

The stand-in for a device that has not declared its MAC is in memory. A provider that never declares identifiers
(Home Assistant) loses it when the hub restarts, and its device can then be added again through another addon.

## Enforcement

`discovery-offers.spec.ts` runs each case through both lists, the scan and the door on the real record store.
