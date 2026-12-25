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
  that starts at the same time in both stays the survivor's. A merge cut short by a restart computes
  the last days of the duplicate again: a row that overlaps one already moved, at the same place, is
  the same stay. It is joined to the moved row (the longer of the two), never saved beside it. Two
  records are merged only when their CURRENT owners are the same user; who registered them decides
  only when neither has an owner.
- **Reading.** `listStays` and `getMovement` serve the saved rows plus the trail after the last one;
  a window from before the first row is computed from the trail. An address in another language is
  asked of the geocoder, and the saved one is served when it does not answer. The window of a call is
  at most 31 days.
- **A device that changed owner.** The positions from before the change stay the former owner's.
  `deviceManager.setOwner` writes `ownerSince` in the same row write as `ownerUserId`, whenever the
  device leaves an owner. The first owner ever sets no date. Clearing the owner counts as leaving, so
  owner, nobody, other owner is a change too; giving the device to anyone while a date exists dates it
  again, because the row no longer says who the last owner was (the same user coming back loses the
  past as well). A caller who is not an administrator reads from that date on: in `listStays` and
  `getMovement`, and in `deviceHistory.query` and `listSeries` for the `location` and `presence`
  series of any device (a presence state is the name of a place). The value held from before the
  date, a stay that began before it, a rollup bucket that opened before it and the first one after
  it when an older value was held into it are dropped, not clipped. Nothing is deleted, and
  administrators read everything.
  A row a merge moves after a change of owner carries `formerOwner`, because the date goes with the
  record it came from; only administrators read it.
- **The live position after a change of owner.** The live `location` and `presence` of a personal
  device kept the last place of the former owner, for as long as the new one did not report. They
  are emptied, not masked per read. The phone empties its own `location` when its fix is older than
  `ownerSince`, by the phone's `fixAt` or by the time the hub received it (a phone clock can run up
  to 5 min ahead), and the Wi-Fi name in its `network-link`: on the event of the change, when it is activated, when the hub is reachable again and
  in the hourly pass. The event only makes it quick, the stored fix and the date decide. Until then
  the new owner can read the old place: normally one event round trip, up to an hour when the event
  is lost. The points of the history carry no receive time, so with a phone clock ahead those of the
  last minutes before the change stay readable. A report
  never moves the live position to a fix from before the date; such a fix still goes to the history
  at its own time. The places engine answers an emptied location of a personal device by writing
  presence `unknown` and dropping the membership row, so the same place is written again when the
  new owner is there; an hourly check of the rows against the locations makes good a lost state
  change. The reconcile of the device history dates a place of a personal device by the time its slice was written, never
  by the time of the reconcile, and leaves out one that is older than the newest point.
- **A presence that flips is accepted.** Emptying the live position makes the presence of a phone go to
  `unknown` and back, with nobody moving, once per change of owner: Home, `unknown`, Home at a place, and
  `not_home`, `unknown`, `not_home` away from one. No step is marked, so an automation, a notification rule
  or an external system can take the second for an arrival ("becomes Home") or a departure ("becomes
  `not_home`": lock up, arm the alarm), and the first already makes "not at Home" true. Three ways out were rejected. A baseline stamp on presence has to be
  read by every trigger, and the comparison is written into each saved automation, so those saved
  earlier would need regenerating and the ones edited by hand would stay exposed. Restarting every
  automation that names the phone aborts the running ones. Neither reaches a rule in an external system.
  Refusing the change of owner would close it, but the operator wants the change to stay possible. It
  is documented instead (`docs/architecture/device-model.md`, "After a change of owner").
- **The first place of the new owner is compared with nothing.** The device history records changes only,
  so a phone that did not move would get no point after the change, and with the past cut its new owner
  would have a live position and an empty history. An emptied `location` or `presence` slice of a personal
  device therefore makes the capture record the next value even when it equals the last one; the time of the
  last point still orders the series. When the event of the emptying is lost and the phone has reported
  again before the next reconcile, the series starts at its next real change instead.
- **The rows a linked camera keeps are cut too.** A phone linked to a camera with tracked events on writes
  its presence slice there. `pipelineAnalytics.getSensorEvents` takes the caller and leaves out presence
  rows from before the date, by the same rule as the history (an administrator and an addon's own call read
  all; an owner that cannot be read fails the query). The camera's timeline marker is not cut: it has the
  device name, the time and a picture of that camera, no place.
- **What has no date.** A change of owner made before this version has no date: nothing is cut or
  emptied for it. A device owned through a parent is cut by the date of the nearest ancestor that
  carries an owner (the newest date on the way up counts), but moving a device under another parent
  sets no date.
- **Who gets the old record.** `register` matches the REGISTRANT, so the app of the new owner gets a
  new record when it registers, and the old one stays the new owner's, with an empty position. A
  report sent with the old device id from the same installation is still accepted from the new owner.
- **What leaves the hub.** The address of EVERY closed stay of EVERY personal device is asked of the
  configured address service when the stay is saved, with no user asking. The default service is the
  public OpenStreetMap Nominatim, so on a hub that never changed the setting the places where people
  stay reach a third party. The setting says so; clearing it stops every lookup.
- **Removal.** The rows of a removed device are deleted also when its push registration cannot be
  revoked; the hook then fails and is retried. Its positions are not sent to the address service again.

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
the addon itself. `position-owner-cut.spec.ts` asks the device history as the new owner,
`personal-device-late-trail.spec.ts` changes the owner of a live phone, `reconcile.spec.ts` dates the
places a reconcile finds, and `places-engine.spec.ts` forgets a presence.
