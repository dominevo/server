---
id: D1345
title: The hub tests its live protocol from inside
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/hub-test.ts
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/session-book.ts
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/test-opener.ts
  - packages/addon-pipeline/src/stream-broker/media-socket/media-connections.ts
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/live-test.ts
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/test-screen.ts
  - packages/addon-pipeline/src/stream-broker/media-diagnostics/test-stream.ts
  - packages/ui-library/src/media-player/without-screen.ts
  - packages/types/src/media-protocol/live-sessions.ts
  - packages/types/src/media-protocol/live-test-report.ts
  - packages/cli/src/mcp/support-live-protocol.ts
---

## Context

An administrator, or a model helping one, needs two answers about the live protocol of a hub: what is running on it now
and how the last connections ended, and how one camera behaves on a good line and on a line that loses packets. The
measuring core (`runLiveTest`, `shapeCarrier`, `ReceivingMeter`) needs a receiving end. That end could run on another
machine, which then needs a way in: a ticket for the socket that a person's page uses, handed to a tool. Or it could
run inside the hub.

## Decision

- The two answers are two methods of the `stream-broker` capability, `listLiveProtocolSessions` and
  `runLiveProtocolTest`, both `auth: 'admin'`. The capability already owns the plane and its cluster default; no new
  capability and no new addon.
- **The receiving end of a test runs inside the hub**, on a carrier in memory, shaped on the hub's side by the named
  line. Nothing leaves the process, so no credential for the media socket is ever handed to a tool.
- **A test connection is admitted by a one-shot ticket that only the plane makes and spends.** `testTicket` gives none
  while a test is promised or running; `startTest` spends it, and a stale or unknown ticket starts nothing. One test per
  hub.
- **A test is not a viewer.** It is kept outside the map of people's connections and takes no place of a camera, so it
  can never be the reason a person is refused. It has one stream, live of the asked camera only; a recording, a clip and
  talk are not offered to it. It may have one more connection, for the sound alone of the same camera, under the same
  rules and ended with it. Every opening is forced to `glance`, so a sleeping battery camera is not
  woken. It ends with its scenario (at most `LIVE_TEST_MAX_S`) and with the plane.
- **The receiving end is the code a page runs**, imported from the player's entry without a screen
  (`@dominevo/ui-library/media-player/without-screen`): the connection, the weak-line rule and the move of the sound to
  its own connection are not written a second time. Only the video element is modelled (`test-screen.ts`). The report
  says where the sound travelled and what each place brought (`LiveTestReport.sound`).
- **What is listed is facts of the protocol and no more.** The carrier stands for the kind of address; the account that
  opened a connection is named; no ticket, token or network address is in the answer. Ended connections are kept in
  memory, bounded (`LIVE_SESSIONS_ENDED_MAX`, `LIVE_SESSION_STREAMS_MAX`), and are lost with the process.
- A number that was not measured is `null`, never `0` (D393).

## Consequences

- A report describes the camera, the broker and the protocol under the named line. It says nothing about the network
  between the hub and a person: the `good` line is the hub talking to itself. The shaped lines are a model of an ordered
  carrier, as in `shaped-line.ts`.
- A test shares the camera session of whoever watches that camera, and starts one when nobody does, for the length of
  the test.
- A camera that sleeps answers a test with its refusal and the report says so; that is the intended reading.
- The MCP tools (`live_protocol_check`, `live_protocol_sessions`, `live_protocol_test`) read these methods with the
  caller's own token; the test tool asks for confirmation first and is refused below the administrator tier before it
  reaches the hub, which refuses it again.

## Enforcement

- `packages/addon-pipeline/src/stream-broker/media-diagnostics/__tests__/hub-test.spec.ts`: one test at a time, the
  ticket is spent once, no place is taken, the opening is a glance, one camera live only and no talk, it ends with the
  plane, the book shows open and ended connections, and no key of the answer names a credential.
- `packages/addon-pipeline/src/stream-broker/media-diagnostics/__tests__/live-test.spec.ts`: the sound stays beside
  the pictures on a good line, moves where it is late for its picture, is given back where its own connection brings it
  no sooner, and the report names each place. `hub-test.spec.ts`: the test's sound connection is one, takes no place,
  serves the sound of its camera only and ends with the test.
- `packages/cli/src/__tests__/support-live-protocol.spec.ts`: the tools' outputs and the refusal below administrator.
- `scripts/method-tier-baseline.json` pins both methods to `admin` (`check-method-tiers`).
