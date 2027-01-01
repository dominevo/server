---
id: D1348
title: Time-lapse exports run one at a time, a person's Test first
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

A fixed length for the line (16 waiting, one more refused and asked again by the next tick) was
tried and dropped: one rule over more cameras than that left the same pairs refused on every
tick, each refusal after the render's reads had been done again.

## Decision

A render takes a turn for the part that occupies the disk: ordering the export (or joining
one already running) and waiting for its file. Turns are served one at a time, for every render
of the hub's renderer. The reads before the turn (availability, tracks, events) and the work
after it (publish, archive measure, pacing check) are not in the turn.

- Scheduled renders are served in the order they were asked. A render a person asked for (the
  Test button) goes before the scheduled ones that wait, behind the export that is running and
  behind an earlier Test. It logs that it waits.
- The line has no fixed length and refuses nobody. Every due pair is kept once and made in its
  turn: the scheduler holds one render per rule and camera in flight and does not plan a pair
  again while it waits, so at most one turn waits per rule, camera and window.
- A render's own time limit starts with its turn: a render that waited runs whole.
- Every call of a turn has a bound (`RENDER_STEP_TIMEOUT_MS`, one minute: the list of exports,
  the order, each poll, the cancel), next to the limit of the whole export. A call that never
  answers ends the turn instead of holding the line.
- An export that fails or times out frees the next turn. One that timed out is cancelled first
  (`recordingExport.cancelExport`), so the next export has the disk alone. When it cannot be
  cancelled the turn ends all the same, and the log says the export was left running.
- When its turn comes, a render whose rule was removed or switched off meanwhile (or no longer
  covers the camera) is dropped with a log line and the reason `rule-gone`. A Test of a rule
  that is off is still made.

## Consequences

The last of N windows that close together arrives after the N-1 renders before it. With a
30 minute limit per export the worst case is long, and it is accepted: a time-lapse is not
an alarm. An export that needs more than the limit is cancelled and starts again at the next
tick, where it used to be joined while it went on: the limit is now a real one. The line is per
renderer, so per hub: exports ordered by a person in the recordings page, and the GIF of a
notification, are not in it. The line lives in memory: after a restart the scheduler's own
back-fill asks again, and an export still rendering is joined, not ordered twice.

## Enforcement

`timelapse/__tests__/timelapse-renderer-one-at-a-time.spec.ts` (never two exports open, a
failed one frees the next, a late one runs whole, 22 cameras are all made, a Test goes first, a
call that never answers ends its turn, a timed-out export is cancelled, a render whose rule went
away is dropped), `timelapse/__tests__/export-turn.spec.ts` and, for what the scheduler tells
the renderer, `timelapse/__tests__/timelapse-scheduler.spec.ts`.
