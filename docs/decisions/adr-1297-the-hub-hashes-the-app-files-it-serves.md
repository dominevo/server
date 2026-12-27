---
id: D1297
title: The hub hashes the app files it serves, and an asset can be asked for by its digest
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - packages/types/src/capabilities/apps.cap.ts
  - packages/system/src/builtins/apps-aggregator/app-asset-stamper.ts
  - server/backend/src/api/static/asset-digests.ts
  - server/backend/src/api/static/addon-asset-response.ts
  - server/backend/src/api/static/addon-asset-route.ts
---

## Context

A native app bundle keeps one URL for every build and was sent with a day of
`max-age` and no ETag. A device could not tell whether the bytes it received
were the ones the app list meant: `version` is a string the addon chose, and it
does not follow a file replaced under the same version.

The digest could be written by the build into the addon's declaration. It would
then be true of the build and not of the node: a package deployed by hand over
the same version, or a half-finished install, would carry a digest that no
longer matches the file, and every addon would need a new release to have one.

## Decision

The hub computes the digest, from the file its asset route serves, and stamps it
on `AppInfo.assets` in `apps.listApps`; an addon's own value is dropped. A file
the hub cannot read has no key, never an empty digest (D315). The memo is keyed
on path, inode, ctime and size, never mtime, which an unpacked archive sets
freely; a file changed less than two seconds ago is not remembered.
`?sha256=` on the asset route answers those exact bytes as `immutable`, or 409
`no-store`. The digest compared is always computed on the bytes being sent; the
memo may only refuse earlier.

## Consequences

The digest proves that the bytes are the ones this hub serves. It says nothing
about who built them. It is of the file, so a client hashes after undoing the
transfer compression. The list waits at most one second for a file; a later list
has its digest. A hub without this ignores the parameter and answers whatever it
has, so a client still hashes what it received.

## Enforcement

`asset-digests.spec.ts` and `addon-asset-route.spec.ts` under
`server/backend/src/api/static/__tests__/`, and `app-asset-stamper.spec.ts` in
the aggregator.
