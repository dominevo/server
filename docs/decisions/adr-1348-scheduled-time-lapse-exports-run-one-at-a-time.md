---
id: D1348
title: Time-lapse exports run one at a time, in a bounded line
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/timelapse/export-turn.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/timelapse-renderer.ts
---

## Context

Time-lapse windows close together: rules that end at the same hour become due in the same
scheduler tick. The scheduler starts their renders together, on purpose: rendering them one
after the other inside the tick had made a second camera wait for the first one's whole render
before anything was asked for it.

Each render orders one export, which reads hours of recordings and writes a file. On an
installation where the recordings' low profile, the exports and the databases share one disk,
three exports ordered in the same second took the disk's write latency from 0.5 ms to 10-32 ms.
For the minutes they ran, WAL checkpoints took 6-22 s and single-row writes 1-5 s: every
add-on that writes was slow, for a video nobody is waiting for at that second.

Two alternatives were weighed. Leaving the renders parallel and lowering the export's I/O
priority is not available to the renderer: the export runs in another add-on, possibly on
another node, and a priority on the process does not bound what the file system does to the
databases' writes. A limit of two at a time halves the problem and keeps it.

## Decision

A render takes a turn for the part that occupies the disk: ordering the export (or joining
one already running) and waiting for its file. Turns are served in the order they were asked,
one at a time, for every render of the hub's renderer, scheduled or asked by hand. The reads
before the turn (availability, tracks, events) and the work after it (publish, archive
measure, pacing check) are not in the turn.

- An export that fails or times out frees the next turn.
- A render's own time limit starts with its turn: a render that waited runs whole.
- At most `TIMELAPSE_EXPORT_MAX_WAITING` (16) renders wait. One more is refused with the
  reason `export-queue-full`; its window is not stamped, so the next tick asks again.

## Consequences

The last of N windows that close together arrives after the N-1 renders before it. With a
30 minute limit per export the worst case is long, and it is accepted: a time-lapse is not
an alarm. The Test button of a rule waits in the same line. The line is per renderer, so per
hub: exports ordered by a person in the recordings page, and the GIF of a notification, are not
in it. The line lives in memory: after a restart the scheduler's own back-fill asks again, and
an export still rendering is joined, not ordered twice.

## Enforcement

`timelapse/__tests__/timelapse-renderer-one-at-a-time.spec.ts` (never two exports open, a
failed one frees the next, a late one runs whole, the refusal has its reason) and
`timelapse/__tests__/export-turn.spec.ts`.
