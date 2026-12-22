---
id: D1209
title: A phone's widgets are reloaded by what the phone itself read, on discrete facts only, within a per-phone ration
status: accepted
date: 2026-12-22
supersedes:
applies-to:
  - server/backend/src/device-tiles/widget-watch/**
  - packages/system/src/builtins/personal-devices/widgets/**
  - packages/types/src/capabilities/personal-device-app.cap.ts
---

## Context

A phone's widgets refresh on a timeline the system schedules, at best every 15 minutes. A door
that opened, a light switched at the wall or a lock that turned shows late. WidgetKit lets the
server tell the app's widgets to reload (a push of type `widgets` with `content-changed`), but the
push carries no data, reloads every push-enabled widget of the app, is budgeted by the system
without a published number, and is dropped silently past it. Three obvious designs fail:

- Push on every `DeviceStateChanged`: a temperature or a power reading changes every few seconds
  and would spend the whole budget in minutes, after which the useful pushes are dropped too.
- Have the app report which devices its widgets show: a new call, a new place the report can go
  stale, and a widget the app does not know it has (a pasted configuration) is never reported.
- Decide "changed" from the rendered tile text: it carries numbers formatted for a language, so a
  reading that drifts reads as a change.

## Decision

What a phone shows is what its widgets last READ. `deviceTiles.getTiles` and `readValues` arrive
with the phone's device credential (`caller.deviceBinding`), and the provider hands each answer to
the `WidgetWatch`, which keeps, per phone and in memory, the devices read and a fingerprint of what
was served. A caller with no `deviceBinding` is never recorded.

On a `DeviceStateChanged` of a device a phone shows, the watch waits a short settle, re-reads that
phone's entries AS the recorded caller (so every visibility rule applies, never widened) and
compares fingerprints. The fingerprint holds discrete facts only, taken from structured fields
(tile state, the offered primary action, whether it is gated, a mode's current value, whether
something runs, a word or a flag of a value read), never from a rendered text. A number, or any
measured quantity, contributes only that a reading exists, never its magnitude; a text with a digit
counts as a reading. The timeline covers drift. The same fingerprint makes the phone's own tap
silent: its reload already read the new state. A failed re-read is not a change.
A tile first recorded absent, or whose read failed, has an unknown baseline: the first good read
sets it and sends nothing.

A device whose re-reads keep finding the same discrete facts is read less often for that phone:
its delay doubles from 2 s up to 30 s and a found change resets it. An event is delayed, never
dropped, because the due re-read compares against the baseline.

Each phone has a ration: a bucket of 10, one push back every 10 minutes, no two closer than 20
seconds. When it is empty the change is kept and ONE trailing push goes when the ration allows,
re-checked right before it goes, so the last state always arrives and a device that flapped back
to what the phone already shows sends nothing. The send is `personal-device-app.reloadWidgets`, a
server-internal method that takes only the phone's device id, and only a registration that
declared `widgetPush` is sent to. A refusal about the widget token (410 with `tokenKind: widgets`,
422 `no-widget-token`) clears that flag and nothing else.

The baseline moves only when the push is known to have left. A push that did not (relay down,
rate limited, disabled, refused, a rejected payload, a thrown call) leaves the phone stale against
its old baseline with the token spent, and the one trailing timer retries it when the ration and the
minimum gap allow; a state that went back meanwhile sends nothing. A phone that cannot take a
reload at all (no registration, push lost, no widget push or token, no transport) is evicted from
the watch, logged at debug; its next tile read adds it back.

## Consequences

- A widget a restart forgot is rebuilt by its next timeline read; until then it only has the
  timeline. Events are telemetry (D8), a lost one costs a late widget and needs no reconcile.
- The hub spends a re-read of the phone's own entries per settled change of a device it shows.
  Entries are bounded (256 per phone, 24 hours since last read) and a phone that cannot take a
  reload is not read for again for ten minutes.
- A reading that matters (a threshold crossed) does not reload a widget by itself: that belongs to
  the notification rules, not to the widget.
- The relay sees a fixed body and the phone's token; it learns nothing about what changed.

## Enforcement

`widget-watch.spec.ts` (each gate has a spec that goes red when the gate is removed) and
`widget-reload-sender.spec.ts`. `reloadWidgets` is `internal: true`, so the cap router does not
mount it.
