---
id: D1157
title: An audio trigger judges one event, fired for classified episodes and level peaks; level rows stay history
status: accepted
date: 2026-12-10
supersedes:
applies-to:
  - packages/types/src/automation/audio-trigger.ts
  - packages/types/src/capabilities/schemas/audio-fire.ts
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
`EventCategory.PipelineAnalyticsAudioFire` (`AudioFireSchema`, discriminated on
`origin`). `addon-post-analysis` emits it once per persisted classified audio
event (`origin: 'classified'`, with the label, its score, and the measured
level or `null`) and once per genuine level PEAK on an unlabelled frame
(`origin: 'level'`, no label, no score). The level detector's heartbeat is not
a fire. No level row is written: level rows stay history. `onDetectionEvent`
is unchanged.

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
- Events are telemetry: a dropped fire misses a run. Nothing durable hangs on it.
- `silence` is not an offerable label (`AUDIO_TRIGGER_LABELS`): the classified
  route never persists it.
- Nothing fires for a camera whose audio analysis is off. The source must be
  offered only where it is on; the server does not check it.
- With both set, a loud threshold also fires on a loud sound of an unlisted
  label. That is the price of not hiding the unlabelled bang.

## Enforcement

Specs: `packages/types/src/automation/__tests__/audio-trigger.spec.ts` (the
rule and the refused shapes), `generated-block.spec.ts` (the subscription),
and `packages/addon-post-analysis/src/pipeline-analytics/__tests__/audio-fire-event.spec.ts`
(one fire per persisted event, a peak fires, a heartbeat does not, no row).
No guard.
