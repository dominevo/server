---
id: D1249
title: A rule's picture is the clean frame, a crop or nothing, and only the debug tools draw on one
status: accepted
date: 2026-12-24
supersedes:
applies-to:
  - packages/types/src/notification/media-image.ts
  - packages/addon-post-analysis/src/notification-center/rule-media-conversion.ts
  - packages/addon-post-analysis/src/notification-center/build-entries.ts
---

## Context

D897 gave a rule's picture four modes and one flag, D903 a second flag. Two of the choices drew on the
picture: the boxed scene (`scene-boxes`), the firing zone (`showTriggerZone`) and the subject's path
(`showSubjectPath`). They answered the question "why did this fire?", which is a debug question. D1229
then gave that question its own tools: a review set in the app, a debug still for every other notifier.
The same drawing could be reached by two unrelated switches, and the default of a detection rule was a
crop while every other kind shipped the scene.

The pre-D897 triple (`attach`, `frame`, `zoneCrop`) was still accepted as input. Nothing in this
repository wrote it any more: only readers and specs named it.

## Decision

`media.image` is `clean` | `crop` | `none`. A rule that stores no choice ships `clean`, whatever its kind.
Nothing is drawn on a rule's picture. `scene-boxes`, `showTriggerZone`, `showSubjectPath` and the
pre-D897 triple are not rule fields any more.

Boxes, zones and the path exist only behind a target's `debugTools`: as data in the review set, and burnt
into the debug still. The still is rendered from an outbox ROW whose picture mode (`NcRowImage`) keeps
`scene-boxes` and the drawing options. They are row fields, not a rule choice, and no rule can set them.

Two boundaries know the old names, each once:

- the save schema maps `scene-boxes` to `clean` and drops the unknown keys, so an older app can still save;
- the rule store converts what is stored, once at boot (`convertStoredMedia`), with a merge patch of
  `media` alone, and reads an unconverted row the same way until then.

## Consequences

- An older app that saves a boxed scene reads back `clean`, with its two switches off. The save succeeds.
- An absent choice stays absent. Nothing writes the default into a stored rule except an editor save.
- A detection rule that never stored a choice moves from a crop to the clean scene.
- A system event still ships no picture, choice or no choice: the row decides that before the mode is read
  (`buildEntries`). An alarm with a source camera ships the SOURCE rule's picture.
- A parcel rule converted from `scene-boxes` no longer asks the clip ring for the frame of the delivery
  instant: only a crop and the debug still need the box to sit on that instant.
- A sender that only knows the pre-D897 triple gets the default. `attach: 'none'` no longer means "no picture".
- Outbox rows queued before the upgrade render as they were frozen (`payloadImageMode`).
- Amends D897 (the modes, `showTriggerZone`, the legacy input) and D903 (the rule flag). One stage from one
  clean frame, and one path geometry, stand.

## Enforcement

`rule-media-conversion.spec.ts` (every stored shape, every other field compared, second run writes nothing),
`media-image.spec.ts` and `media-policy-save.spec.ts` (the older app), `alarm-notifications.heavy.spec.ts`
(system event and alarm source with no stored choice), `dispatcher-review-set.spec.ts` (the drawn still of a
`clean` and a `crop` rule, and none with the flag off).
