---
id: D1250
title: A closed stay of a personal device is saved with its address, and recomputed from the last one
status: accepted
date: 2026-12-24
supersedes:
covers:
  - packages/system/src/builtins/personal-devices/stays/**
applies-to:
  - packages/system/src/builtins/personal-devices/stays/**
---

## Context

The stays of a phone were computed on every request from its position history, and their addresses
asked of the geocoder each time (planning#1383). Nothing kept an address: once the geocoder's cache
was gone, or the service off, the past of a phone was a list of coordinates. A phone can also
deliver hours of trail at once (planning#1317), so a stay is often known only long after it ended.

## Decision

Every closed stay is one row of the record kind `stays` of the personal devices, with the address it
had in the hub's language. The open stay is never saved: it is computed on request.

- **When.** After a report whose trail the history accepted, never on the path of the report. The
  history writes its points every ten seconds and answers only from what is written, so the run
  waits twenty. One run at a time per device; a report meanwhile asks for one more.
- **Rewritten, not added.** A run computes again from the start of the last saved stay with the same
  `clusterStays`, and replaces that row. A stay a later fix prolongs stays one row, and a batch sent
  twice adds nothing. A last stay that turns out to be open again keeps its row until it closes;
  the readers show the open stay in its place.
- **Nothing is replaced on a doubt.** A history that did not answer, or cut the trail, replaces
  nothing and is logged. A cut answer is first asked again in halves, so only a slice of an hour that
  is still too long counts as cut. When the trail no longer reaches back to the start of the last
  row (pruned, or the row came from another record of the phone), that row stands as it is and the
  run begins after it.
- **Address.** `found` and `none` are final. `failed` and `off` keep the row and are asked again at
  the next run and by an hourly pass, for seven days from the save, then dropped with one log line.
- **Reading.** `listStays` and `getMovement` serve the saved rows plus the trail after the last one;
  a window from before the first row is computed from the trail. An address in another language is
  asked of the geocoder, and the saved one is served when it does not answer. The window of a call is
  at most 31 days.

## Consequences

Rows are kept 365 days, like the raw positions they come from. They go with the device through the
removal hook, and move to the survivor when two records of one phone are merged. The hourly pass also
runs again the devices whose last run may have missed a trail; after a restart the first pass takes
every device. The places shown are the ones that hold the centre now; the saved ids stand in only
when the places do not answer. A point the history accepted and then failed to write is not
recovered by any of this.

No log line carries a coordinate or an address.

## Enforcement

`stay-recorder.spec.ts` runs the recorder and the readers over the real records engine, and
`personal-device-late-trail.spec.ts` over the real device history.
