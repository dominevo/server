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
  row (pruned), that row stands as it is and the run begins after it.
- **Address.** `found` and `none` are final. A run asks only the rows never asked (`waiting`): a
  phone reports every few minutes, and a run that also asked the failed ones asked for the same
  address all day. An hourly pass asks every row still open, `failed` and `off` included, for seven
  days from the save, then drops them with one log line. Three failures in a row, or one `off`, end
  the lookups of the device until the next run or pass.
- **Two records of one phone.** The closed stays of the duplicate not saved yet are saved first; when
  its history does not answer, or cuts the trail, nothing is moved and the merge is completed by the
  next registration. Then its rows move to the survivor and are marked `moved`. The survivor does
  not have the trail they came from, so they are never computed again, and its own runs start from
  its own last row. Stays of the two records can therefore overlap in time, and both are shown. A stay
  that starts at the same time in both stays the survivor's.
- **Reading.** `listStays` and `getMovement` serve the saved rows plus the trail after the last one;
  a window from before the first row is computed from the trail. An address in another language is
  asked of the geocoder, and the saved one is served when it does not answer. The window of a call is
  at most 31 days.

## Consequences

Rows are kept 365 days, like the raw positions they come from. They go with the device through the
removal hook. The stay still open on a duplicate has no end and is not saved by a merge. The hourly
pass also
runs again the devices whose last run may have missed a trail; after a restart the first pass takes
every device. The places shown are the ones that hold the centre now; the saved ids stand in only
when the places do not answer. A point the history accepted and then failed to write is not
recovered by any of this.

No log line carries a coordinate or an address.

## Enforcement

`stay-recorder.spec.ts` runs the recorder and the readers over the real records engine,
`personal-device-late-trail.spec.ts` over the real device history, and `stay-wiring.spec.ts` through
the addon itself.
