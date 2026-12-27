---
id: D1298
title: An image is compared with the newest released image, by product version, and is announced once
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/node-root/src/image-contract.ts
  - packages/node-root/src/image-release.ts
  - server/backend/src/core/updates/wrapper-update-checker.ts
---

## Context

[D40](adr-0040.md) compared the server closure baked into the image with the newest
`@dominevo/server` on npm. When that was written a release published both together. Since the
product has a version of its own (D943) npm moves many times between two images, so an image
recreated the same day was behind a few hours later. The notification then named two npm versions,
repeated in every scheduled summary, and `docker compose pull` found nothing newer
(planning#1678).

## Decision

The runtime half of D40 changes: a node compares the product version its image or app declares
(`DOMINEVO_PRODUCT_VERSION`) with the newest product release, read from the public release list at
an update check. An image that declares none is called behind only when its baked server is older
than the server named in the notes of that release; otherwise the verdict is `unknown` and nothing
is said. A released image stands on the page of its node until it is replaced, and is announced
once per rule and recipient: a message naming it that is stored in the outbox leaves a durable mark
(rule, node, version, recipient, outbox row) on the rule's row of `state-summary-stamps`. The
outbox row says whether it was said: a row that is dead, replaced or silenced leaves the image owed,
and the next summary says it to that recipient.

Rejected:

- **The image registry's tags or digests.** A digest says "different", not "older", a running
  container cannot read its own, and it would be a service the hub does not ask today.
- **Keeping npm and hiding the small distances.** The versions named would still be of no image.
- **A new enum value for "released".** A hub on an older closure refuses an answer with a value it
  does not know. An optional `imageVersion` is ignored by it, and its absence marks an old node.

- **A mark that a failed delivery takes back.** A restart between the two would leave it standing.
- **Deciding "already said" from the time.** A summary that named an image only when it was
  released after the previous window, and never to a rule told at once, lost it for good when the
  event was dropped, the window missed, or the node directory silent.

## Consequences

- A mark that cannot be written makes the next summary say the image again. It is never lost.
- Each node reads the public release list at an update check (cached for 10 minutes). Without
  internet the verdict is `unknown`.
- A release whose notes do not name the baked server proves nothing about an old image.
- The build half of D40 is unchanged.
- An event without `releasedImage` is dropped by the notification centre, so a node on an older
  server announces no image until it is updated.

## Enforcement

`packages/node-root/src/__tests__/image-contract.spec.ts`,
`server/backend/src/core/updates/__tests__/wrapper-update-checker.spec.ts`, and
`packages/addon-post-analysis/src/notification-center/__tests__/released-image.spec.ts`.
