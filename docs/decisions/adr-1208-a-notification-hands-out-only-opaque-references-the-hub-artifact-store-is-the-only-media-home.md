---
id: D1208
title: A notification hands out only opaque references — the hub artifact store is the only home of its media, and no internal id is spelled into a path
status: accepted
date: 2026-12-21
supersedes: the signed-link plane and the artefact index of D139, and the notification-centre media shelf of D341
applies-to:
  - packages/addon-post-analysis/src/notification-center/**
  - packages/system/src/builtins/personal-devices/push/**
  - packages/types/src/notification/delivery-ref.ts
  - scripts/check-no-internal-id-paths.ts
---

## Context

The notification centre kept its media in a store of its own (a scratch, a kept shelf, an
HMAC-signed link plane and a read plane for the viewer: [D139](adr-0139.md), [D341](adr-0341-addon-data-dirs-carry-no-media-artifacts-live-in-their-storage-class.md)),
next to the hub artifact store that [D1187](adr-1187-an-image-an-addon-keeps-is-an-immutable-artifact-read-through-one-signed-in-route.md)
introduced. Two stores meant two retentions, two authorizations and a media id the phone had to
translate. The first step of planning#1404 moved the media into the artifact store and deleted the
other one; this record settles what is left: the delivery paths.

A delivery was addressed by its internal id (`<rule>:<kind>:<target>:<ts>:<group>`) and a camera id:
`live/<camera>/<id>`, `controls/<camera>/<id>`, `action/<id>/<code>`, `push/delivery/<id>`. The id
names the rule, the camera and the event label, so every URL a phone logged or a notifier relayed
spelled them. It was also not path-safe (`+`, `/`, over-long), which grew a spelling helper, an
alias (`~h<hash>`) and a scan that translated the alias back. Rejected: keeping the helpers and
hashing harder (the camera still travels in the path, and the hash needs a reverse scan); signing
the whole path (the id is still readable).

## Decision

Everything that leaves the hub for a phone or a notifier is opaque: an `art_` artifact id, a
`dlv_` delivery reference, or a link ticket. A delivery gets ONE reference at registration,
`dlv_` plus 128 random bits (base64url, 22 characters), persisted with the delivery index and
looked up by map, never by scan. The paths are `live/<dlv>`, `controls/<dlv>`,
`action/<dlv>/<code>` and `push/delivery/<dlv>`; the camera comes out of the record the reference
names. The push payload's `n`, the typed-action token's `n` and the own-history entry id are that
reference. A reference is a lookup key, not a credential: the device credential and the per-user
ownership of the delivery still apply, and another person's reference answers `not-owner`.

There is no translation of the old forms: a path with a camera segment, a bare delivery id or an
`~h` alias answers `404 unknown`, and a reference that resolves to nothing is logged (with
`tags: { deviceId }` where the record still names the camera).

This amends [D1187](adr-1187-an-image-an-addon-keeps-is-an-immutable-artifact-read-through-one-signed-in-route.md)
(the notification media is an artifact of its owner, nothing else) and
[D1186](adr-1186-a-phones-native-extensions-use-one-device-bound-token.md) (the extension's `more`
fetch and the typed actions carry the reference, not an internal id). It supersedes the signed and
read planes of D139 and the notification shelf of D341.

## Consequences

A typed action pressed after the delivery index forgot the delivery (24 h) is refused `expired`
(an unknown reference or an internal id is `unknown-notification`); before, the outbox row still
resolved it. Deliveries persisted before the upgrade carry no reference and answer `unknown` until
they age out. An own-history row's `id` is a stable keyed digest of its outbox id (the same for
its whole life) and `ref` is the delivery reference only while the delivery is held; the history
cursor names the last row by the same digest. The ledger's `metadata.deliveryId` stays
hub-internal: it travels to notifiers as a ledger key and is never part of a path or a payload a
phone reads. The viewer and the phone
extensions build `live/<dlv>`, `controls/<dlv>`, `action/<dlv>/<code>` and `push/delivery/<dlv>`
from the reference they were handed and never from anything else.

## Enforcement

`scripts/check-no-internal-id-paths.ts` (wired in `checks.yml`) refuses the deleted spelling
helpers by name and a delivery path built from an internal id. The specs in
`notification-center/__tests__` pin the reference minted once and stable across a restart, the
old forms refused, one user's reference unreadable by another and the camera resolved from the
reference.
