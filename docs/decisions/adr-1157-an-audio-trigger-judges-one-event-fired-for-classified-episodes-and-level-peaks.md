---
id: D1157
title: An audio trigger judges one event, fired for classified episodes and level peaks; level rows stay history
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/types/src/automation/audio-trigger.ts
  - packages/types/src/capabilities/schemas/audio-heard.ts
  - packages/addon-post-analysis/src/pipeline-analytics/index.ts
---

## Context

An automation, or a linked trigger on a device's Customize tab, had no way to
start from what a camera HEARS: a labelled sound (a scream, glass breaking), or
a sound that is simply loud.

The first plan subscribed the trigger to the existing "an audio event was
persisted" telemetry (`onDetectionEvent`, kind `audio`) and assumed two writers
behind it: the classified one, and a level-only row for a loud unlabelled
sound. The second writer does not exist. A frame that takes no classification
route feeds the level detector, and its level goes to device history; no row
is written for it, on purpose, and a spec pins that. So a "loud" condition over
persisted rows would have fired only when a confidently classified sound also
happened to be loud, and never for the unlabelled bang it exists for.

Three ways out were on the table: persist a level-only row again (reverses the
"level rows are history" design for the sake of one consumer), widen
`onDetectionEvent` so it can carry a row-less fire (its `eventId` is required
and every consumer reads it), or give the trigger its own event.

## Decision

An audio trigger judges ONE dedicated event,
`EventCategory.PipelineAnalyticsAudioHeard` (`AudioHeardSchema`, discriminated on
`origin`). `addon-post-analysis` emits it once per persisted classified audio
event (`origin: 'classified'`, with the label, its score, and the measured
level or `null`) and once per genuine level PEAK (`origin: 'level'`, no label,
no score). EVERY analysed frame reaches the level detector, whichever route its
classification takes: a loud window held for corroboration, and a loud frame
held inside an open episode, are peaks like an unlabelled one. A frame that
already announced itself as `classified` carries its level and is not announced
a second time. The detector's cooldown holds further peaks back for
`levelMaxWaitSec`, except a frame louder than the last REPORTED peak by
`levelDeviationDb`, which is reported and restarts the cooldown: otherwise a
door at -38 dBFS spends the window and the bang at -5 three seconds later, or
the top of a rising shout, is never judged. dBFS tops out at 0, so only a few
frames per window can climb that far. An unmeasured frame is skipped and never
enters the rolling window. The heartbeat is not a fire. No level row is written:
level rows stay history. `onDetectionEvent` is unchanged.

The event is named for what happened (`audio-heard`, `onAudioHeard`), not
`audio-fire`: that name is the Fire / Smoke event kind.

The trigger (`audio` leaf of a `when` tree, `audio` source of a linked
trigger) is `labels` OR `loud`: `labels` (with the optional `minScore`) match a
classified fire only; `loudDbfs` matches any fire measured at or over it.
A source needs `labels`, `loudDbfs`, or both. An empty `labels` is refused; it
is never "any sound".

## Consequences

- The trigger is stateless and never matches per audio window: debouncing is
  the producer's (episodes or the heartbeat rule for classified events, the
  level detector's cooldown for peaks).
- A classified fire on a frame with no level carries `dbfs: null`, so the `0`
  the stored row uses for "no level" can never satisfy a loud threshold.
- A level fire has no label and no score, and the run's variables say so:
  `className` and `score` are `null`, never `''` and `0`, so a `minScore: 0`
  cannot be satisfied by a sound nobody scored.
- The level detector's baseline now includes classified frames. Fed only from
  unlabelled ones, it never judged a loud labelled window at all.
- Events are telemetry: a dropped fire misses a run. Nothing durable hangs on it.
- A payload that is not an audio-heard event starts nothing and is logged at
  debug, tagged with the device when it names one. Another camera's event is
  ignored silently: that is every event but one's own.
- `silence` is not an offerable label (`AUDIO_TRIGGER_LABELS`): the classified
  route never persists it.
- Nothing fires for a camera whose audio analysis is off. The source must be
  offered only where it is on; the server does not check it. The admin UI
  reads "on" from the device binding (`audio-analysis` is a wrapper: switched
  off leaves no binding): the automation row's picker asks `deviceManager.search`
  for cameras with that cap, and the Customize dialog offers the Sound kind from
  the same answered cap index it uses for events. An unanswered index offers
  nothing new and never drops a stored audio source.
- An automation row starts with no camera. `deviceId` is optional on the leaf
  and its absence is a schema issue, so an unfinished row cannot be saved and
  no id is ever seeded; a source with no camera matches no event.
- With both set, a loud threshold also fires on a loud sound of an unlisted
  label. That is the price of not hiding the unlabelled bang.

## Enforcement

Specs: `packages/types/src/automation/__tests__/audio-trigger.spec.ts` (the
rule and the refused shapes), `generated-block.spec.ts` (the subscription),
and `packages/addon-post-analysis/src/pipeline-analytics/__tests__/audio-heard-event.spec.ts`
(one fire per persisted event, a peak fires on an unlabelled, a held and an
uncorroborated frame, one event per frame, a heartbeat does not fire, no row).
Admin UI: `packages/addon-admin-ui/src/pages/build/automation/__tests__/audio-match-model.spec.ts`,
`AudioFields.spec.tsx` and `components/device/customize/triggers/__tests__/linked-triggers-model.spec.ts`.
No guard.
