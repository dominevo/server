---
id: D1322
title: The models folder is a location per node; its limit refuses downloads and never deletes
status: accepted
date: 2026-12-29
amends: D1319
applies-to:
  - packages/types/src/util/model-room.ts
  - packages/system/src/download/model-downloader.ts
  - packages/system/src/builtins/storage-orchestrator/per-node-locations.ts
  - packages/system/src/builtins/sqlite-storage/models-folder.ts
  - server/backend/src/api/model-distributor.ts
  - server/backend/src/agent/apply-model-distribution.ts
---

## Context

Every node keeps its models in one folder, on the disk its recordings and its
database are often on. Several writers filled it and only one looked at the free
space: the home AI kept 5 GiB or 5 % free (D1319 point 7). Detection, audio, the
encoder, Model Studio and the relay from the hub wrote until the disk was full.
The folder was on no screen, so nobody could see its size or set a limit.

The storage system already has locations, limits and an occupancy. Its limits
make room by deleting the oldest files. That is right for footage and wrong for
a model: the file that is deleted is one something runs on, and it is fetched
again at once.

## Decision

1. **`models` is a storage type with one row per node** (`perNode`). The rows are
   seeded from the nodes the hub knows. The path, the node and the provider are
   facts, not settings: a person edits the name and the free space to keep, and
   nothing else. A row follows the name of its node until a person renames it, and
   the row stores which of the two it is (`namedBySystem`). A node list that could
   not be read says nothing about who left. A row is
   deleted only after its node was removed, and a pass that was still reading other
   nodes does not write it again.
2. **Its limit refuses, and never deletes** (`whenFull: 'refuse-writes'`). No
   eviction, retention or drain pass ever receives a row of this type.
3. **One rule decides whether a model fits**: `hasRoomFor`, asked before the first
   byte and again while a file grows. The limit is an absolute size, 5 GiB unless
   changed. The 5 % of D1319 point 7 is gone.
4. **What is in use is treated apart from what was asked for** (`leftFreeFor`). A
   model that detection, audio or text search needs now may go below the limit,
   down to 1 GiB, and the log says so. A model a person asked for keeps the
   limit in full.
5. **An update never costs the model that works.** Without room for a newer
   revision or for a small extra file, a model in use keeps running on the complete
   copy on the disk. The exception is a file the model cannot do without: with its
   labels missing and no room for them, a sound or image classifier is refused,
   because it would answer numbers or wrong names. An update a person asked for is
   refused with its reason, and never reported as downloaded; the copy stays where
   it is. Any other failure of an update is still a failure.
6. **The hub holds the limit.** An addon reads it with a call pinned to the hub: an
   agent has a `storage` of its own, whose rows are defaults. The hub sends the
   limit along with a model it relays, and the node checks the number and the room
   before it unpacks anything. Without an answer, or without a row for the node
   (logged once), the last known limit is used, or the default. A silent hub is
   waited for once, for five seconds, and asked again only after half a minute.
7. **A refused model costs its own step.** The engine starts with the models that
   are there, a warning names the one that has no room and the state of the engine
   lists it (`configIssues`) until it arrives. This holds for the default detector of
   the node too: it is not the model any camera runs (D927), so its absence stops no
   camera. Lack of room keeps the engine from starting only when no object detector it can
   run is on the disk: the engine and the camera status then show the reason. Any
   other failure to fetch a model still keeps the engine from starting.

## Consequences

- A model can be refused. The error names the model, the node, what it needs, what
  must stay free and what is free. A back-off asks again, for detection and for
  audio, so freeing space heals it without a restart.
- A camera whose own detector is refused on an engine that runs says so in its log
  line only: the camera status has no field for it.
- A writer has to ask. A new one takes a room from `modelRoomsFor(ctx, modelsDir)`.
- The disk of a node that is offline is unknown (`capacity: null`), never zero, and
  the health tile and Admin Home leave this type out: the other types already tell those
  disks.
- A disk that cannot be read refuses nothing. A failed reading is not a full disk.
- Moving the folder to another disk is not possible here. Its path is derived in
  several places and engines hold its files open.
- An addon that asks for room needs a server that has the rule. A node with an
  older server ignores the limit it is sent.

## Enforcement

- `scripts/check-model-writes-ask-for-room.ts`: a call of the downloader without a
  room is refused. Files written another way (an upload, an archive) are held by
  their own specs.
- `models-never-evicted.spec.ts`, `per-node-locations.spec.ts`,
  `model-room.spec.ts`, `model-downloader-room.spec.ts`,
  `model-room-on-download.spec.ts`, `home-model.spec.ts`,
  `models-limit-from-the-hub.spec.ts`, `apply-model-distribution.test.ts`.
