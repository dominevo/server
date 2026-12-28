---
id: D1304
title: A promotion repacks the published addon and moves the stable build of one app
status: accepted
date: 2026-12-27
supersedes:
applies-to:
  - app-tracks.json
  - scripts/app-tracks.ts
  - scripts/lib/app-tracks.ts
  - scripts/lib/app-track-packages.ts
  - scripts/lib/app-tracks-history.ts
  - packages/types/src/app-builds/app-builds.ts
---

## Context

Every native app an addon ships can have a stable build and a beta, and the
person chooses on the phone which one it follows. Both have to reach the phone
from the same hub, which may have no internet, and there is one hub half for
both.

Three ways to promote a beta were on the table. Publishing the addon again from
main is the simplest, and it is not a promotion: it also ships the hub code
nobody released yet, a new beta of every other app of the addon and a higher
minimum server version. Two npm versions of the addon, fetched by the hub, leave
a hub without internet with one track missing, and pair a front end with the hub
half of another version. A download feed beside npm is a second service, and the
app would no longer come from its addon.

## Decision

A published addon carries both builds. `app-tracks.json` names each one by the
npm version that first carried it and by the digests of its two bundles, never by
its bytes. An ordinary publish makes what it just built the beta of every tracked
app and puts the stable build back from npm, checked by digest. A promotion
builds nothing: it takes the package npm serves, replaces the stable build of the
named app with its beta, raises the patch version and publishes that. In
`app-tracks.json` it moves the stable pointer of that app alone. Going back to an earlier stable build is
the same operation with a build the file named stable before, found in its git history.

npm and the file must agree before anything is published over them: an ordinary publish refuses when
the stable build npm serves is not the one in the file. Repeating the promotion then writes the record.

## Consequences

A package with a tracked app is larger by one build. A version named in the file
must stay on npm. The hub half of a new publish serves the older stable build
too, so a method is removed only after the stable build stopped calling it. A
promotion leaves git one patch behind npm for that addon, on purpose: a version
commit would mark unpublished work as published. Its changelog block is committed
under the published version. A build from before the app was tracked cannot come back.

## Enforcement

`scripts/check-app-tracks.ts` classifies every commit that touches the file and
refuses any that is not one step; Publish Packages runs it before it assembles. `scripts/__tests__/app-tracks.spec.ts` compares
the packages file by file and the app list through `aggregateApps`.
