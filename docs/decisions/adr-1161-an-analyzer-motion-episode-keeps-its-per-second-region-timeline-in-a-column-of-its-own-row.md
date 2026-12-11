---
id: D1161
title: An analyzer motion episode keeps its per-second region timeline in a column of its own row
status: accepted
date: 2026-12-11
supersedes:
applies-to:
  - packages/addon-post-analysis/src/pipeline-analytics/motion-episode-tracker.ts
  - packages/addon-post-analysis/src/pipeline-analytics/store/motion-timeline-codec.ts
  - packages/addon-post-analysis/src/pipeline-analytics/store/event-store.ts
---

## Context

An operator replaying a motion episode (planning#728) saw one rectangle per
episode: the row stored the regions of the frame that opened it and nothing of
how the motion moved afterwards. A sidecar table of per-second samples was the
first shape considered; it needs its own retention, its own device-removal
hook and a join on every read of an episode, for data that has no life apart
from the row.

## Decision

An ANALYZER motion episode carries `motionTimeline`, a column of the same
`pipeline-analytics:motion-events` row, encoded by `motion-timeline-codec.ts`.
`MotionEpisodeTracker` samples it where the episode lives: at most one sample per
second (1 Hz, the latest frame of the second wins), at most 6 boxes per sample
(largest by pixel count), and only the first `MOTION_TIMELINE_MAX_SAMPLES`
(3600, the first hour) are kept; the overflow is logged once. The open row is
checkpointed every 60 s so a crash keeps what was seen, the checkpoints stop once
the timeline is full, and the close UPDATE writes the final value once.

`null` means "not recorded" and never `[]` (D393): an older row, an onboard or
device-activity episode (they carry no regions, so no timeline) and an
undecodable value all read `null`. Boxes are in analyzer pixels of the row's own
`frameWidth` x `frameHeight`; if the analyzer is resized in the middle of an
episode the boxes of that episode mix two scales, a known limit we accept.
`getMotionEvents` returns the column in the full projection and omits it in the
slim one, so a list that only needs timestamps (the history chart, the
videoclips list) never loads it.

## Consequences

The row grows by the encoded timeline (bounded by the caps). Removal and
retention follow the row with no extra hook. A consumer that wants the timeline
must ask the full projection. A longer-than-an-hour episode shows its first hour.

## Enforcement

`motion-episode-tracker.spec.ts` (sampling, caps, checkpoint, the full-timeline
stop) and `pipeline-analytics-e2e.spec.ts` (the handler passes the regions; full
returns the timeline, slim omits it).
