---
id: D1196
title: A notifier group's look image is two artifacts, written commit first, config second, delete last
status: proposed
date: 2026-12-17
supersedes:
applies-to:
  - packages/system/src/builtins/core-notifier/group-image.ts
  - packages/types/src/notification/notifier-group.ts
  - packages/types/src/capabilities/notification-groups.cap.ts
---

## Context

A group's look image was `{hash, mime}` in the personal devices' asset store (planning#1281), a store
owned by the bucket path that goes away in S2.5b. The hub now has a protected artifact store (D1187)
with owner records, a read policy and a staged/committed lifecycle. Three prod groups still hold the
old shape; the operator re-uploads them by hand (no migration, Q6).

## Decision

The image of a group is two artifacts of one owner record (`core-notifier` / `notifier-group-image` /
group id): the ORIGINAL the person uploaded or imported and the DERIVED square the phones draw. The
config keeps only `{ artifactId, original: { artifactId, crop } }`; never a URL, never bytes (D613:
the `notification-groups` cap carries tickets and ids, `requestImageUpload` / `importImageUrl` /
`setImage` / `setImageCrop` / `clearImage`). A re-crop always cuts from the
original. Every write runs in one order: derive, commit the new ids beside the old, write the group's
config, then delete the replaced ones, so a failure leaves an unreferenced committed artifact (swept
by the boot reconcile, which repeats its read of the group before deleting, D49) and never a config
pointing at a deleted body. A group delete empties the owner record. The push says `bi =
artifact:<id>`; `asset:<hash>` is produced only for the legacy shape, which `groupFaceOf` still reads
until S2.5b. Gate for now: administrator only (S2.6 widens it to the owner). A preset may name a
shipped image; it is imported through `ctx.peerBytes` and `artifacts.importTicket`.

## Consequences

The phone and viewer extension must fetch `artifact:<id>` through the signed-in artifact route. A group
deleted while the release failed keeps its artifacts, and nothing can find them: the store lists by
one exact owner record, never by owner kind, and the reconcile walks the groups that still exist (a
store API for this was left out on purpose). Every mutation of one group runs one at a time and the
reconcile deletes only rows both of its looks saw unreferenced, judged against a fresh list, because
`setOwned` deletes every row it does not list. A preset's image is not shipped: the preset carries an
https `imageUrl` and the picker imports it once through `importImageUrl` (S2.4). Cutting from the group's own derived square
is refused `derived-not-original`.

## Enforcement

`core-notifier/__tests__/group-image.spec.ts`, `types/notification/__tests__/group-image-face.spec.ts`
and the artifact case in `personal-push-service.spec.ts`.
