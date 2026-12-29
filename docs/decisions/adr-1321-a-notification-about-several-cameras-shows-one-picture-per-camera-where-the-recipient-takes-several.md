---
id: D1321
title: A notification about several cameras shows one picture per camera where the recipient takes several, led by the camera the rule chose, with up to two live views
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/recipient-pictures.ts
  - packages/addon-post-analysis/src/notification-center/primary-camera.ts
  - packages/addon-post-analysis/src/notification-center/live-cameras.ts
  - packages/addon-post-analysis/src/notification-center/app-entry-cap.ts
  - packages/addon-post-analysis/src/notification-center/camera-pictures-settings.ts
---

## Context

D632 composes the pictures of every linked camera into one, unless the rule stored `each`. On a phone a
composed picture of three cameras is three small pictures, and nobody edits every rule to change it.
`each` had its own fault: it was frozen before the recipient was known, so a notifier that takes one
picture showed the first camera alone. The camera that led was the first linked one, which is not always
the one that sees the door, and the live view and the controls opened on it. The alarm tiled its triggers
into one picture for everybody (D705).

## Decision

**Default.** The cluster setting `linkedCamerasDefault` (`each` | `mosaic`, absent is `each`) answers for a
rule that stored nothing. It is read when the notification is sent and never written into the rule, so an
absent value stays absent. A stored value wins.

**Per recipient.** One picture per camera reaches only a recipient whose notifier takes several, judged for
each member of a group. The others get the composed picture, never the first camera's alone; an unreadable
member counts as one that takes one. The composed picture is made on its first read. The alarm's own
notification follows the same rule. Summaries, digests and grouped detections keep their mosaic.

**Primary camera.** `media.primaryCameras` is a list of `{deviceId, cameraId}`. It moves the camera to the
front of the linked list for that rule, before anything reads "the first camera". It is a list and not a
map keyed by device id because a JSON key is a string: every reader would convert it, and the walkers that
prune, move and compare device ids look for number fields. A chosen camera that is not shown is ignored and
logged once. When the primary has no picture the next one leads the pictures; live and controls stay on it.
An update that leaves the list out keeps it; `[]` clears it.

**Live views.** The app gets up to `liveCamerasMax` (1 | 2, absent is 2) references: `live/<dlv>`, unchanged,
then `live/<dlv>/2`. The place is an ordinal, never a camera id, and is resolved from the list the delivery
index keeps for the caller. A camera the recipient may not see is left out before sending, and the exchange
judges the right to see that camera when the view is opened. The push names the cameras in a separate `live`
list, so the entries an older app reads do not change.

**Room.** An app push carries at most eight entries. The second live view is given up first, then the
pictures from the last one; the relay budget follows the same order.

This amends D632 (the default, and what `each` means for a recipient that takes one picture) and D705 (who
gets the tiled picture).

## Consequences

- Rules that stored nothing change what they send on the update, without an edit.
- A `rule-device` cooldown is keyed by the primary camera, so changing the choice starts a new window.
- An alarm sends one live view, of its source's camera.
- With one picture per camera, the confirmation of a rule asks about each picture and one yes is enough.
- An editor must show the absent value as "cluster default", not as `mosaic`.

## Enforcement

Specs, each watched failing with its gate removed: `dispatcher-camera-pictures`, `dispatcher-alarm-pictures`,
`primary-camera`, `dispatcher-live-cameras`, `live-exchange-cameras`, `push-live-cameras`. No guard script.
