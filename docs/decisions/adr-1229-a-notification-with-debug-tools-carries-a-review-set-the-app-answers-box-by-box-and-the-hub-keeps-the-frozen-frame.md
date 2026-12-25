---
id: D1229
title: "A notification with debug tools carries a REVIEW SET (a frozen clean frame, its boxes and zones) that the app answers box by box through the hub; an answer is the same verdict as the button's"
status: accepted
date: 2026-12-23
supersedes: D948
applies-to:
  - packages/addon-post-analysis/src/notification-center/review-set.ts
  - packages/addon-post-analysis/src/notification-center/review-set-store.ts
  - packages/addon-post-analysis/src/notification-center/review-answers.ts
  - packages/addon-post-analysis/src/notification-center/review-plane.ts
  - packages/addon-post-analysis/src/notification-center/review-access.ts
  - packages/system/src/builtins/personal-devices/push/push-payload.ts
---

## Context

D948 gave a detection notification two verdict buttons (Correct, Wrong, Wrong as X). A button answers
one question about one track, and the picture it sits under is a rendered still: the boxes are burnt
in, so the person cannot say WHICH box is wrong when several are drawn, and the frame the training
page later opens is whatever the recording holds at that instant, not what the person looked at. A
tuning session wants the opposite: the scene as the detector saw it, every box answerable on its own.

Tried first: more buttons per notification. A push carries three or four actions at most, and a
button has no way to name a box.

## Decision

A target override may carry `debugTools: true`. A notification to an APP target of such a rule freezes
a REVIEW SET: the clean frame (no boxes drawn), the boxes as 0..1 fractions with local ids (`b1` is
the subject), and the zones. One set per `recordId | deviceId | subjectTrackId`, written row first (not ready), then the
frame, then the row marked ready (a crash leaves a row, which the sweep deletes with its frame), 24 h TTL, at most 500. The notification names it with `review: "review/<dlv>"`, the delivery
reference the hub already minted; the set id is never on the wire.

The app reads `GET review/<dlv>` (and `/frame`) and answers with `POST review/<dlv>`, on the plane every
device credential already reaches (access level `viewer`, and the caller must still be allowed to see the
camera). An answer is `correct`, `wrong`, `wrong-as:<class>` or `box-off`, and it goes through ONE
function (`answerBox`) that the verdict button also uses when its notification has a set: it marks the
track for retraining, lands the FROZEN frame as the training still (one frame, one verdict per subject),
and records the same ledger row. `box-off` (the object is right, the box is not) leaves the training
box a flagged draft, never ground truth. A box answers once.

The push keeps `review` in every shrink step but the last; the verdict buttons carry `verdict: true` so a
phone that shows the bar can hide what the bar replaces.

## Consequences

- A second durable kind (`review-sets`) with its sweep and a device-removal hook.
- A flagged row builds one clean frame the notification would not otherwise render.
- An answer from the plane is recorded under the rule name `Review bar`: the delivery has no rule of its own.
- Amends D948: the button is no longer the only way to answer; with a set, its answer lands the frozen frame.
  (Since 2026-12-24 it supersedes D948, see the amendment.)

## Enforcement

`review-set-store.spec`, `review-answers.spec` (two simultaneous answers give one saved and one already),
`review-plane.spec` (a user who lost access gets 403), `push-payload.spec` (an oversized push keeps `review`
until the last step), `retrain-verdict-review.spec` (a box-off box is never pre-confirmed).

## Amendment 2026-12-24: the bar is the only way to answer

The rule option that put Correct / Wrong buttons on a notification (D948) is removed with its
buttons, body links, grant and the push's `verdict` mark. `answerBox` has one caller, the review
plane. A stored or incoming `askVerdict` is dropped by the rule schema, never refused. A button
delivered before the update is unknown to the restarted process: the action plane says so in the
hub's language and nothing changes. The ledger, the retrain marks, the "Notification verdicts"
collection and the 24 h hold on an answered track stay. The cost: a target that is not an app has no
way to answer from the notification.

## Amendment 2026-12-24: the subject's path, and the debug still beside the rule's picture

The review set carries an optional `path`: the subject's own trail up to the frame's instant, as
fractions of the frame, oldest first, ending at the subject's box. At most 64 points (first and last
kept). No trail, or fewer than two points, means no `path`; a read that failed is logged and never
blocks the set. It is frozen with the set.

A target that is not an app gets the debug STILL instead of a set: the same frame with every box, every
zone of the camera and the same path burnt in. Where it goes is read from the target KIND's descriptor:
a kind that takes two pictures or more keeps the rule's own picture first and gets the still second; a
kind that takes one, or whose descriptor could not be read, gets the still in place of the rule's media.
A group's own descriptor is no evidence (it declares the most any member could take): the choice is made
per member, from the member's kind, and an app member gets the rule's media and the bar. A still beside
the rule's picture that could not be drawn is left out with a logged reason and the notification goes.

Rejected: always replacing the rule's picture (the person loses the notification they chose in order to
see the debug one), and a list of notifier names (a new notifier would silently be on the wrong side).

`dispatcher-review-set.spec`, `debug-still.spec`, `nc-target-instances.spec` and
`group-face-and-live.spec` hold this.
