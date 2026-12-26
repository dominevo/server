---
id: D1274
title: Recorded media asks for the camera's access on every request, and a picture names its camera to the hub
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/auth/recorded-media-gate.ts
  - server/backend/src/auth/open-media-review.ts
  - server/backend/src/api/data-plane/serve-data-plane.ts
  - server/backend/src/api/trpc/device-access.ts
  - server/backend/src/api/trpc/gallery-row-projection.ts
  - packages/system/src/http/reverse-proxy.ts
  - packages/types/src/interfaces/addon-data-plane.ts
  - packages/types/src/capabilities/caller-reach.ts
  - packages/addon-pipeline/src/recorder/addon/export-access.ts
  - packages/addon-pipeline/src/recorder/addon/export-download-handler.ts
  - packages/addon-pipeline/src/stream-broker/recorded/timeline-session.ts
  - scripts/check-viewer-planes-device-gated.ts
  - scripts/lib/camera-row-methods.ts
---

## Context

The same recorded media is served by an API method and by an HTTP plane. Both must give one answer
to "may this person see this camera". A footage address names the camera, so the hub can decide
before it forwards the request. A detection picture or an export is addressed by a row, and only
the addon that stores the row knows its camera.

Two ways to join a row to a person were considered:

- **Send the person's cameras to the addon** in a hub-written header, as a share link does. A share
  names a few cameras. A person's reach is a list of grants over containers, places and types: it
  would be expanded for every thumbnail, and every handler would have to apply it correctly.
- **Ask the addon first which camera a row belongs to**, then ask for the bytes. That is one more
  round trip for each picture of a grid.

## Decision

Every recorded-media plane declares a `deviceGate`, and the hub asks the question of the API method
that serves the same media, of the same matcher, on every request. When the address names the
camera, the hub decides before forwarding, and a refusal is a 403 with the reason
`camera-not-allowed`. When the address names a row, the handler writes the row's camera in the
`x-dominevo-media-device` response header, the hub decides before it relays the first byte, and a
refusal is the 404 of an unknown row. The hub removes that header from every reply. An answer that
carries media and names no camera is refused for everybody but an administrator, and logged.

An export belongs to the person who asked for it. Administrators reach every export; anybody else
reaches their own, and only while they may view its camera. An export with no recorded requester is
for administrators. Gallery and export lists, and the
lists of who watches live and of what did not connect, are cut to the caller's cameras by the hub.

A method that reaches rows by id, or searches every camera, declares `callerReach` beside
`caller: 'required'`: the kind of media it is about. The hub judges the whole fleet for the very
credential behind the call and stamps the devices on `caller.viewableDevices`. The provider asks
`callerMayView` per row and answers a row out of reach as one that does not exist; a search is
limited to those devices before its ranking is cut. A caller without the stamp views nothing. No
caller is the system. A token is judged on its own reach. Every read of the training review set that
answers with frames, boxes or tracks is such a method, and its totals and pages count the caller's
cameras; the per-camera counts of the set are for whoever holds its feature. A frame enters the set
under the camera its track names, from a media row that track holds, and a frame is added to or
taken out of a collection by a caller who may view its camera.

A WebRTC session carries the same stamp for recorded playback. Each message that shows recorded
media is judged for the camera it shows, which for a clip is the camera the clip names. A session
the system opened plays its own camera. The hub judges open sessions again every 30 seconds and
closes one whose person views fewer cameras than when it opened. A call that names a node gets the
same wrapper over that node's broker, and a session is remembered with its node, so it is reviewed,
closed at sign-out and closed by its client where it was opened. A session is
forgotten once its node closed it; one that could not be closed is closed by the next review. After
each review the hub asks the nodes which sessions are over and forgets those.

## Consequences

- A changed grant counts from the next request: no answer of the gate is cached, and a gated answer
  is `private`. In an open media session it counts within 30 seconds.
- The addon reads a picture before the hub refuses it. A refusal costs one index read and at most
  the first chunk.
- A picture of several cameras (a mosaic) names no camera and is for administrators by address.
- A new gate kind must reach the hub before the addon that declares it: a hub refuses an endpoint
  whose gate it does not know.
- A list may return fewer rows than its limit, because the cut follows the addon's own limit.

## Enforcement

`scripts/check-viewer-planes-device-gated.ts`: a plane open to people declares a gate or is on its
reviewed list with a reason, the recorded-media planes keep their gate, and an API method whose
rows belong to cameras states how their access is applied. Options the guard cannot read are a
failure. Specs: `recorded-media-gate.spec.ts` (each plane through the function `main.ts` mounts),
`viewable-devices.spec.ts`, `cap-router-caller-injection.spec.ts`, `timeline-session-clip.spec.ts`,
`open-media-review.spec.ts`, `webrtc-session-node-pin.spec.ts`, `retrain-caller-reach.spec.ts`,
`retrain-select-source.spec.ts`,
`search-object-events-camera-scope.spec.ts`,
`reverse-proxy-answer-judge.spec.ts`, `gallery-row-projection.spec.ts`, `export-ownership.spec.ts`,
`media-row-camera.spec.ts`.
