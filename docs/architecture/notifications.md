---
title: Notifications
applies-to:
  - packages/addon-post-analysis/src/notification-center/audience/concerns.ts
  - packages/addon-post-analysis/src/notification-center/audience/audience-gate.ts
  - packages/addon-post-analysis/src/notification-center/audience/audience-at-send.ts
  - packages/addon-post-analysis/src/notification-center/replace-cover.ts
  - packages/addon-post-analysis/src/notification-center/replaces-guard.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-state-machine.ts
  - packages/addon-post-analysis/src/notification-center/audio-rule-matcher.ts
  - packages/addon-post-analysis/src/notification-center/default-tap-url.ts
  - packages/addon-post-analysis/src/notification-center/elapsed-text.ts
  - packages/addon-post-analysis/src/notification-center/app-entry-cap.ts
  - packages/addon-post-analysis/src/notification-center/camera-pictures-settings.ts
  - packages/addon-post-analysis/src/notification-center/live-cameras.ts
  - packages/addon-post-analysis/src/notification-center/primary-camera.ts
  - packages/addon-post-analysis/src/notification-center/recipient-pictures.ts
  - packages/addon-post-analysis/src/notification-center/hour-text.ts
  - packages/addon-post-analysis/src/notification-center/device-report/device-report-body.ts
  - packages/addon-post-analysis/src/notification-center/device-report/device-report-content.ts
  - packages/addon-post-analysis/src/notification-center/device-report/device-report-curve.ts
  - packages/addon-post-analysis/src/notification-center/occupancy-content.ts
  - packages/addon-post-analysis/src/notification-center/occupancy-drawing.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/timelapse-content.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/detection-moments.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/detection-intervals.ts
  - packages/addon-post-analysis/src/notification-center/device-mute-store.ts
  - packages/addon-post-analysis/src/notification-center/my-device-stop-store.ts
  - packages/addon-post-analysis/src/notification-center/my-device-stop-verdict.ts
  - packages/addon-post-analysis/src/notification-center/my-device-stop-at-send.ts
  - packages/addon-post-analysis/src/notification-center/summary/summary-audiences.ts
  - packages/addon-post-analysis/src/notification-center/device-prune.ts
  - packages/addon-post-analysis/src/notification-center/device-prune-runner.ts
  - packages/addon-post-analysis/src/notification-center/dispatcher.ts
  - packages/addon-post-analysis/src/notification-center/outbox-key.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-text.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-window-buffer.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-delivery.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-close-pass.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-payload.ts
  - packages/addon-post-analysis/src/notification-center/grouped/grouped-mosaic.ts
  - packages/addon-post-analysis/src/notification-center/grouped/notified-tracks.ts
  - packages/addon-post-analysis/src/notification-center/grouped/nc-group-store.ts
  - packages/addon-post-analysis/src/notification-center/grouping-guard.ts
  - packages/addon-post-analysis/src/notification-center/clip-retention-ask.ts
  - packages/addon-post-analysis/src/notification-center/occupancy-dry-run.ts
  - packages/addon-post-analysis/src/notification-center/__tests__/occupancy-media.heavy.spec.ts
  - packages/addon-post-analysis/src/notification-center/rule-ai.ts
  - packages/addon-post-analysis/src/notification-center/__tests__/rule-engine-scene-gate.spec.ts
  - packages/addon-post-analysis/src/notification-center/rule-test-plan.ts
  - packages/addon-post-analysis/src/notification-center/__tests__/scene-state-cache.spec.ts
  - packages/addon-post-analysis/src/notification-center/__tests__/snooze-does-not-suppress-actions.heavy.spec.ts
  - packages/addon-post-analysis/src/notification-center/snooze-exempt.ts
  - packages/addon-post-analysis/src/notification-center/snooze-at-send.ts
  - packages/addon-post-analysis/src/notification-center/still-shelf.ts
  - packages/addon-post-analysis/src/notification-center/summary/summary-rule.ts
  - packages/addon-post-analysis/src/notification-center/calendar-events/calendar-events-selection.ts
  - packages/addon-post-analysis/src/notification-center/calendar-events/calendar-events-window.ts
  - packages/addon-post-analysis/src/notification-center/calendar-events/calendar-events-producer.ts
  - packages/addon-post-analysis/src/notification-center/calendar-events/calendar-events-handover.ts
  - packages/addon-post-analysis/src/notification-center/device-report/device-report-producer.ts
  - packages/addon-post-analysis/src/notification-center/device-report/device-report-read.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/pacing-check.ts
  - packages/addon-post-analysis/src/notification-center/trigger-zone-still.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/window-bounds.ts
  - packages/types/src/capabilities/calendars.cap.ts
  - packages/types/src/capabilities/calendar-source.cap.ts
  - packages/addon-post-analysis/src/notification-center/zone-owner-cache.ts
  - packages/addon-post-analysis/src/notification-center/zone-ownership.ts
  - packages/addon-post-analysis/src/notification-center/nc-actions.ts
  - packages/addon-post-analysis/src/notification-center/timelapse/timelapse-rule-clear.ts
  - packages/addon-post-analysis/src/notification-center/summary/summary-rule-clear.ts
  - packages/addon-post-analysis/src/notification-center/event-intake.ts
  - packages/addon-post-analysis/src/notification-center/index.ts
  - packages/addon-post-analysis/src/notification-center/rule-last-runs.ts
  - packages/addon-post-analysis/src/notification-center/alerts/consumable-subject.ts
  - packages/types/src/device-health/supply-band.ts
  - packages/addon-admin-ui/src/pages/system/hub-rule-schema-probe.ts
  - packages/addon-post-analysis/src/pipeline-analytics/services/audio-marker-projector.ts
  - packages/addon-post-analysis/src/pipeline-analytics/services/sensor-marker-projector.ts
  - packages/addon-post-analysis/src/notification-center/evaluation-cycle.ts
  - packages/addon-post-analysis/src/pipeline-analytics/pipeline/package/package-collector-mirror.ts
  - packages/addon-post-analysis/src/shared/llm-vision/prompt-hygiene.ts
  - packages/types/src/notification/audio-condition.ts
  - packages/types/src/notification/degrade-engine.ts
  - packages/types/src/notification/rule-kinds.ts
  - packages/types/src/notification/template-vars.ts
  - packages/types/src/notification/system-event-filters.ts
  - packages/types/src/notification/system-event-families.ts
  - packages/types/src/notification/condition-taxonomy.ts
  - packages/types/src/notification/__tests__/rule-kinds.spec.ts
  - packages/addon-admin-ui/src/lib/node-url-selection.ts
  - packages/addon-admin-ui/src/pages/system/notification-rules.helpers.ts
  - packages/addon-admin-ui/src/pages/system/notification-system-event-field.tsx
  - packages/addon-admin-ui/src/pages/system/scope-pickers.tsx
  - packages/addon-admin-ui/src/pages/system/scope-pickers.helpers.ts
  - packages/addon-post-analysis/src/notification-center/rule-family-guard.ts
  - packages/addon-post-analysis/src/notification-center/sensor-transition-guard.ts
  - packages/addon-post-analysis/src/notification-center/device-scope-guard.ts
  - packages/addon-admin-ui/src/pages/system/rule-scope-model.ts
  - packages/types/src/notification/sensor-raised.ts
  - packages/types/src/notification/system-event-summary.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-model.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-sources.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary-scheduler.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/system-state-ledger.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary-delivery.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary-service.ts
  - packages/addon-post-analysis/src/notification-center/state-summary/state-summary-test.ts
  - packages/addon-post-analysis/src/notification-center/boot-window-rows.ts
  - packages/addon-admin-ui/src/pages/system/notification-system-event-delivery.ts
  - packages/addon-admin-ui/src/pages/system/notification-rule-test.ts
  - packages/addon-post-analysis/src/notification-center/rule-summary-guard.ts
  - packages/addon-admin-ui/src/pages/system/NotificationSystemEventDelivery.tsx
  - packages/types/src/notification/alarm-membership.ts
  - packages/types/src/capabilities/notification-rules.cap.ts
  - packages/types/src/capabilities/notification-output.cap.ts
  - packages/addon-notifiers/src/secrets.ts
  - packages/addon-notifiers/src/provider.ts
  - packages/addon-admin-ui/src/pages/system/NotificationTargetsPanel.tsx
  - packages/addon-admin-ui/src/pages/system/use-notification-targets.ts
  - packages/addon-pipeline/src/recorder/addon/export-shrink-for-read.ts
  - server/backend/src/core/agent/node-directory.ts
  - viewer/src/components/notifications/system-event-family.ts
  - viewer/src/components/notifications/SystemEventField.tsx
  - viewer/src/components/notifications/ScopePickers.tsx
  - viewer/src/components/notifications/scope-pickers.helpers.ts
  - scripts/check-nc-simulate-mirror.ts
  - scripts/check-nc-system-filter-scope.ts
  - scripts/check-nc-mirrors-in-sync.ts
  - scripts/check-device-selection-in-sync.ts
  - scripts/check-notification-tap-targets.ts
  - scripts/check-summary-ladder-reachable.ts
  - scripts/check-viewer-condition-mirror.ts
  - packages/addon-post-analysis/src/notification-center/detection-audio-guard.ts
  - packages/types/src/i18n/state-labels.ts
  - packages/addon-admin-ui/src/pages/system/notification-condition-layout.ts
  - packages/addon-admin-ui/src/pages/system/rule-condition-scopes.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-mode-delays.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-sensors.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/stream-health-policy.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/device-stream-outages.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/stream-broker-manager.ts
  - packages/types/src/notification/alarm-settings.ts
covers:
  - packages/types/src/capabilities/notification-send.cap.ts
  - packages/types/src/notification/group-posts.ts
  - packages/types/src/schemas/notification-block-list.ts
  - packages/types/src/schemas/notification-block-figures.ts
  - packages/types/src/schemas/notification-block-steps.ts
  - packages/types/src/schemas/notification-blocks.ts
  - packages/types/src/schemas/notification-blocks-text.ts
  - packages/system/src/builtins/personal-devices/push/closed-notification.ts
  - packages/system/src/builtins/personal-devices/push/late-media.ts
  - server/backend/src/api/notify-route.ts
  - packages/addon-post-analysis/src/notification-center/alarm/alarm-zone-gate.ts
  - packages/addon-media-library/src/notifications/**
  - packages/addon-post-analysis/src/notification-center/**
  - packages/addon-notifiers/src/**
last-verified: 2026-12-30
---

# Notifications

The Notification Center (NC) turns a persisted pipeline record into one
`notification-output.send` RPC per addressee. It spans four addons and one cap
boundary, which is why the shape below matters more than any single file:

```mermaid
flowchart TD
    subgraph analytics["pipeline-analytics process (post-processing node only)"]
        P[persist moment<br/>object event · track close · sensor ·<br/>audio · package · occupancy edge] --> EV[RULE EVALUATION<br/>notification-center, serialized evalChain]
        EV -->|per matched rule × target| OB[(OUTBOX<br/>SQLite, durable, dedup by<br/>ruleId : trackId-or-record-generation : targetId)]
        OB -->|drain every 2s (at once for a device event), batch 20,<br/>backoff 5s→300s, 8 attempts| DI[DISPATCHER]
        DI --> MS[media store<br/>best still AVAILABLE at send time]
        DI --> FS[fMP4 SEAM<br/>mp4 only: own ffmpeg, -c:v copy,<br/>native H.264 + AAC, D85]
        FS -.->|declined: H.265 · remote broker ·<br/>child would not start| SB
        DI --> SB[streamBroker.renderPreBufferClip<br/>gif · mp4 fallback, from the clip ring, D32<br/>ring retention asked per camera by the rules, D500]
        DI -.->|BEFORE the one send, bounded 30 s: the anchored<br/>moment is older than that camera's ring| RC[recordingExport.createExport<br/>recorded clip + gif derived from it, D682<br/>rides the SAME single message, D686]
        DI --> AP[artifact plane<br/>HMAC-signed public URL per attachment]
    end
    DI -->|notification-output.send<br/>routed by target.addonId| NO[addon-notifiers / HA provider]
    NO --> DE[DEGRADE ENGINE<br/>per-target: what this backend can take]
    DE --> B[backend: ntfy · pushover · gotify · telegram ·<br/>discord · webhook · zentik · whatsapp · HA]
```

Which capabilities exist and who provides them is in
[`reference/capabilities.md`](../reference/capabilities.md) — not repeated here.
Evaluation runs **only on the designated post-processing node**
(`evaluationActive`); every other node loads rules and serves CRUD but never
fires — worth remembering before concluding a rule is broken on a multi-node
cluster.

## Tracing a delivered notification back to its detection

`rule matched — enqueueing`, `notification delivered`, the cooldown skip and the
failed-condition line all carry `eventId` and `trackId` (2026-07-31). Before
that they carried only `ruleId` and the rule name — which rule fired, never on
WHAT — so the correlation had to be done by hand against timestamps. The match
line also carries the subject's confidence and its stamped zones, the two fields
that decide the quality and zone conditions, so "why did this fire?" is
answerable from the line itself.

What a `zones` condition tests is NOT the zone rule's inclusion percentage — see
[object-detection.md](object-detection.md#what-a-zone-scoped-rule-actually-tests).

### A zone belongs to ONE camera, so the condition is scoped per camera

`conditions.zones` is a flat id list on a rule that routinely names several
cameras, and evaluated flatly it MUTED every camera but one: a detection on
camera B can never visit a polygon drawn on camera A, so B failed `zones`
forever and nothing said so. Zone ids are unique per camera, so the rule needs
no new field — `zone-ownership.ts` narrows the list to the zones the SUBJECT's
camera owns, and the three answers are:

| ownership of the rule's ids, for this camera | verdict |
| --- | --- |
| owns some of them | evaluate against those only (a legacy stored `match: 'all'` too — "all of MY zones") |
| owns none of them (positively known) | the condition is inert; the camera matches whole-frame |
| unknown, or the rule names no camera | the flat, pre-scoping list — unchanged |

Both "keep the flat list" cases are deliberate. Ownership comes from a mirror
(`zone-owner-cache.ts`, refreshed on the rule-reload tick, never read on the
event path — D49), and a read that failed must never look like "this camera has
no zones": that would fire exactly the notification the operator scoped away. An
ALL-DEVICES rule is left flat for the mirror-image reason — widening it would
arm every camera on the hub, including the ones nobody named.

`zonesExclude` is NOT scoped, and needs no scoping: excluding a zone of camera A
is already a no-op for camera B, which can never visit it. Scoping a veto would
also be the unsafe direction — a missing ownership answer would drop the veto.

### A track's notifications are derived from the history, never copied (planning#1377)

`pipelineAnalytics.listTrackNotifications({ deviceId, trackId })` answers the notifications
raised about a track or a discarded track. It stores nothing: it asks
`notificationRules.getHistory` for the camera's rows whose `trackId` is the asked id or an id
absorbed into it by an L2 fusion (`getHistory`'s `trackIds` filter, served by the outbox's
`queryTrackHistory`), and groups the deliveries of one rule into one notification with its
targets. Three answers are kept apart: `ok` with a list (an empty list means nothing was sent),
`unavailable` (the notification centre could not answer, so nothing is claimed), and per image
`available` / `expired` / `unknown`. The image shelf is 14 days; a track kept longer reports
"expired" for the image, never a missing one.

## One door in — and it does not know who knocked

Every producer reaches the centre through **one** method,
`consumeEvent(NcIncomingEvent)` (`notification-center/event-intake.ts`). The
envelope is `{ subject, kind, origin, log, controls? }` and nothing else; the
six `on*Persisted` hooks are two-line adapters over it, kept only because their
NAMES document when they fire.

The line this draws is the one that matters:

- **The producer owns persistence.** The tracker persists its tracks, the sensor
  ingest its rows, the boot reconcile replays durable ones, and the SYNTHETIC
  producer persists nothing at all. Whether a row exists is never the consumer's
  business.
- **The consumer owns match → media → delivery** and cannot tell the producers
  apart. `origin` rides the ENVELOPE, never `NcRuleSubject` — so a condition
  cannot reach it and no rule can be authored that behaves differently for a
  test. It exists for the logs and for the `synthetic: true` marker frozen on
  the outbox row.

`NcIntakeControls` is the one per-event override set, and every field gates
something AROUND a match rather than the match itself: `onlyRuleId` narrows the
candidate list, `bypassCooldown` fires without consuming the window (a test must
not silence the real notification due a second later), `bypassMute`, and
`runActions` — off for a synthetic injection, because a rule's `onTrigger`
sequence opens gates and an operator checking what a notification looks like has
not asked for that.

**The tester is the seam's first proof.** `nc.injectTestEvent` (an
`addons.custom` bridge action on `pipeline-analytics`, admin-only — no cap, no
codegen, no train) takes a described event, photographs the camera NOW, holds
that JPEG in RAM for ten minutes and serves it through the same
`(ownerKind, ownerId)` lookup the dispatcher already calls. The dispatcher has
no branch for it.

It reports honestly rather than flatteringly. `still: 'unattachable'` means the
chosen TRIGGER carries no picture in production either — `buildEntries` freezes
an `eventId` only for object/package events and a `trackId` only for kinds that
have one. Do not "fix" the tester to attach one; fix the payload, or accept it.

Only `system-event` is left in that list. A `device-event` came out on
2026-08-08, an `occupancy-event` on 2026-08-12 and BOTH audio kinds on
2026-08-15 — see **the doorbell's picture**, **the occupancy edge's picture**
and **the sound's picture** below. So a sound rule's Test button now answers
`live` (or `unavailable`, naming the camera that refused), never
`unattachable`.

### The doorbell's picture — a device event's media owner

A device event has no detection behind it: nothing was boxed, so no object-event
row and no track own a frame of it. Every doorbell notification this hub sent was
therefore text-only, from the day the centre was written until 2026-08-08, when
the operator caught it on a real 12:44 press (gif and video attached, no photo).

The fix is **not** a second photograph taken at delivery time. The same state
change already materialises a synthetic marker track carrying a picture of the
camera (`services/sensor-marker-projector.ts` → `SyntheticTrackMaterializer`). So:

- `handleSensorStateChanged` runs the projection **before** it hands the row to
  the centre, and passes the marker's id: `onSensorEventPersisted(ev, trackId)`.
- `subjectFromSensorEvent` puts it on `subject.trackId`; `buildEntries` freezes it
  as it does for any track-scoped subject, and the dispatcher resolves the still
  through the ordinary `getMediaForOwner('track', …)` ladder. **There is no
  device-event branch on the notification path.**
- One snapshot, one owner, one persistence point — the producer's. The feed and
  the timeline read the same marker, so the picture is not duplicated.

**The event never waits for its picture ([D1334](../decisions/adr-1334-an-event-is-told-at-once-and-its-picture-says-when-it-was-taken.md)).** What is awaited before the
hand-off is the marker's ROW, written bare; its frame is captured in the background and lands on the
same marker. From a press to the message leaving:

| Step | Cost |
| --- | --- |
| Device state reaches post-analysis, timeline row and bare marker written | two writes |
| Rules evaluated, outbox row written | one pass of the evaluation chain |
| Delivery | at once: a `device-event` that queued a row runs the drain itself (`evaluation-cycle.ts`), it does not wait for the 2 s tick |
| Picture | the live window (doorbell only): 0.5 s of post-roll, one cut, one decode, at most 1.5 s (`NC_PRESS_STILL_WINDOW`, `DEFAULT_PRESS_STILL_TIMEOUT_MS`); on a miss the snapshot, 2.5 s a try; then the D60 retries |
| Still wait | ends when the capture ends (`stillLanding`), at most `NC_STILL_WAIT_MS` (3 s) |
| Storing the still | with the picture, inside the one deadline below |
| Footage | a GIF or a clip needs its post-roll and the cut; who waits for it is below |

**One deadline before the push.** A message told at once (a `device-event` without footage, or any
message whose footage is made apart) has its still read, drawn and stored within `NC_PUSH_WITHIN_MS`
(5 s) from the start of its send: the picture by the fourth second, its copy in the hub store by the
fifth. Past it the message leaves without what is missing, with the warning `notification leaves
without waiting any longer` naming it. A still the store did not take in time goes as bytes to a
notifier that takes bytes; the app reads its pictures by id, so it shows none. The id of the GIF is
asked for at the same moment and is waited for at most 1 s (`NC_RESERVE_WAIT_MS`). Outside the
deadline, because the rule or a person asked for them: a linked camera being woken moves it by as long
as it is waited for (D998), the AI confirmation and the AI text have their own bounds, and the debug
still and the frozen review set of a target with the debug tools on have none. So do the reads that
decide who may be told.

**Who waits for the footage.** A phone's target says what its app does with a GIF, clip or sound that
is still being made (`lateMedia` in the instance, written from the platform and the app version by
`personal-devices/push/late-media.ts`):

| Destination | What it gets |
| --- | --- |
| Android, any version (`LEAVES_WITHOUT_LATE_MEDIA`) | the message at once with the still, without the footage |
| A platform and version in `ASKS_FOR_PENDING_MEDIA_SINCE` (iPhone from 0.1.257) | the message at once, with the id the GIF will have |
| Everything else: other notifiers, an iPhone with an older app, a phone whose version is not known | one message, when the footage is ready, with the footage in it |

Nobody is told twice (D686, D692). A group is sent in two rounds, first to the members that do not
wait, then to the others; the outbox row names the members still owed, so a restart between the two
rounds repeats nobody. A group with a member that is only sent to when others were not reached is
never split, and waits whole. A rule that asks for a clip or a sound beside the GIF has no entry a
phone can ask for again, so a `pending` phone waits for it. No round is made for nobody: a member
whose target is off, who is off in the group, whose lowest priority is above this one, or whom the
group already left out in the first round is not waited for. A member with hours or an alarm condition
is judged when its round is sent; left out then, it leaves no error on the row.

**The first round is on the row as soon as it is over** (`round-record.ts`): its words, its files and
the members it told (`toldMembers`), so those people have their entry in the app's history while the
others wait. Whatever happens in between (a snooze, a deleted rule, a cancelled backlog, a target that
fails until the retries run out), the row then ends `sent` for the members told, never `dead`. A
failure or a deleted rule leaves its reason in `lastError`; a snooze or a person's own stop in between
ends the row as sent with no reason. A member of the first round that failed for good is named there
too. Once the others were sent to, `toldMembers` goes and the row speaks for the whole group. A member
reached on the last attempt joins `toldMembers` of a row that ends with others unreached.

A round that did not wait records the id it named before the file existed (`promisedArtifactId`). A
later round that made the file again under another id, as after a restart, replaces it on the row and
in the history. Files made late for a row that is still waiting join it, or leave it, when it ends.

The footage is made once per row (`footage-apart.ts`), filed on the delivery when it is ready
(`outbox.fileLate`, `delivery-index.addMedia`), and logged as
`notification footage made apart from its message`. It is filed whatever the notifier answers, also
when the send throws and is retried.

The history names the GIF from the start, by the id it will have, on Android too: the open entry shows
it as being made, asks again every two seconds for at most five minutes and only while it is on screen
(`use-artifact-checks.ts`), and shows the file when it is there. A GIF that could not be made leaves
the entry (`withdrawnArtifactId`). Without an id (the store gave none within a second) the GIF joins
the entry when it is ready.

**The entry of a GIF still being made.** The id is reserved in the artifact store before the message
leaves ([an id before its body](artifacts.md#an-id-before-its-body)). In the push it is
`GIF_PENDING:artifact:<id>` in `att`, at the place the GIF will have; only `GIF` and `IMAGE` have the
suffix. It is not in the sealed `media` list, which holds finished files alone. A destination that
takes a URL is never given such an id. A push names an id only while its file can still come or is
there: without one in time, or for a retry after the GIF was given up, the message goes without the
entry. The id says "making" for 45 s past the expected time and never
longer than 4 minutes from the reservation (`NC_GIF_PROMISE_MAX_MS`); the app stops asking after 5. A
GIF that cannot be made ends its id at once (`410`). After a restart the GIF of a message already
sent is not made again, and its id ends at that time.

The live window is the broker's clip ring. It exists only while the camera has one: asking for it
starts nothing and wakes nothing, and a camera without one answers at once and is pictured by the
snapshot. So is one whose stream has sent nothing for more than 2 s (`CLIP_LIVE_EDGE_MAX_AGE_MS`,
`clip cut refused: the stream is silent`): the newest packet is taken as "now", so an old one would be
dated as the press. A live camera sends packets all the time, however far apart its keyframes are.

**A frame is stored with the time it was taken.** `snapshot.getSnapshot` answers `capturedAt`; a
frame from more than 2 s before a sensor change (`SENSOR_MARKER_FRAME_MAX_AGE_MS`), of unknown time,
or a generated card is refused, and the reason is on the marker's line. `maxAgeMs` asks for a recent
frame under the cap's ordinary gates and never wakes a sleeping camera, so a sleeping camera's event
has no picture unless its last frame is that recent.

| State | Line, per camera |
| --- | --- |
| No marker at all (the projection failed, or the window's marker never landed) | `device event has no marker track — this notification ships text-only` (warn, centre) |
| The picture landed | `synthetic marker media attached`, with `source` (`live-window` / `snapshot`), `offsetMs` from the event and `attempt` |
| No picture | `synthetic marker media not attached (gave-up / stale-refused)` with the reason, and `no still could be resolved — this notification ships text-only` (info, dispatcher) |
| Sent | `notification delivered` with `eventToSentMs`, split into `eventToQueuedMs` (detection and evaluation, until the row was written), `queuedToSendMs` (the drain, or a retry's backoff: see `attempt`) and `sendMs` (the send itself, its picture wait included), and, when it carries a still, `pictureAgeMs` (how old the picture was when the message left) |

**Superseded by D897 (2026-10-21):** a sensor rule has the same picture selector
and the same render stage as a detection rule again, and its stored gif / clip are
honoured; a rule stored before D897 maps to the clean scene it actually shipped.
The history below is kept for the owner resolution it describes. Since D1249 the modes are
`clean`, `crop` and `none`.

**Changed 2026-10-01 (operator ruling): the media CHOICE is gone, the owner is
not.** Before this, a sensor subject's `trackId` fed the SAME best/keyFrame
ladder, gif and clip options as any detection rule — the editor offered
`attach: 'best' | 'best-matching' | 'keyFrame'`, zone crop, gif, clip, profile
and playback speed exactly as for a detection. A sensor subject has no
detection to chase a crop or an animated cut around, so a sensor rule now
always attaches ONE whole-scene snapshot — `effectiveMediaPolicyForRule`
(`rule-engine.ts`) overrides a sensor-kind rule's media policy to
`NC_SENSOR_MEDIA_POLICY = { attach: 'keyFrame' }` at evaluation, regardless of
what the rule has stored; `mediaPolicyFields` (`index.ts`) is the one place
that reads it, so every outbox row a sensor rule addresses (and a combined
alarm row whose source rule is a sensor rule) gets the override. A rule
authored before this ruling keeps whatever `media` it stored — it still LOADS
and still fires — but the stored choice is IGNORED, once per rule id,
sampled-logged (`sensor rule carries a media choice — ignored at evaluation…`,
info). The marker-track OWNER resolution above (`sensor-marker-projector.ts`,
`getMediaForOwner('track', …)`) is unchanged: it is still what produces the
one snapshot, only the LADDER that used to pick among several kinds is gone.
`media.linkedCameras` (ADR 0632 — which camera(s), on a multi-camera sensor)
still applies and is still authored normally; it is a camera-selection field,
not a media-TYPE choice. Both editors (admin, viewer) render no selector at
all for a sensor rule — a note plus the linked-cameras picker, nothing else.

**A debounced change shares the window's marker** (2026-09-29). The marker is
debounced per `(camera, kind, sensor)` for 10 s, and a change inside that window is
answered with the marker the window's FIRST change landed — awaited while its row
is being written, same `trackId`, same media — logged `synthetic sensor-track
projected` with `reason: debounced` (`materializeOrShare`). It used to answer
`null`: one doorbell press on camera 101 arrived as two `DeviceStateChanged` 7 ms
apart, the debounced one won the rule and shipped without a still while the
other one's marker had it. Audio keeps the old contract (`materialize`, `null`
when debounced): a second audio episode must not adopt the first one's row.

The **gif and the clip were never affected**: `produceEventMedia` takes a camera
and an instant, so the window works for any event of that camera. Only half the
"the doorbell has no media" report was true.

### A sensor linked to cameras — every linked camera, one notification ([D632](../decisions/adr-0632-a-sensor-notification-shows-every-linked-camera.md), [D700](../decisions/adr-0700-a-linked-camera-snapshot-does-not-need-a-tracked-row.md))

A sensor linked to one or more cameras is evaluated **once**, at the sensor
level, and every linked camera is photographed at the trigger via the snapshot
capability (`getSnapshot` — not a detection-event frame). The tracked-events
opt-in still governs timeline rows and markers only ([D700](../decisions/adr-0700-a-linked-camera-snapshot-does-not-need-a-tracked-row.md));
a single untracked link uses the same linked-stills shelf as a multi-camera set
(plain still). Cameras that are offline, disabled or unreachable are left out
before any dial; a tile captured more than 10 s before the event is dropped as
`stale`. A SLEEPING battery camera is woken, once, unless the rule opted out
(`media.wakeSleepingCamera`, [D998](../decisions/adr-0998-a-notification-that-needs-a-sleeping-battery-camera-wakes-it-once-by-the-rules-leave-and-waits-bounded.md)):
the shelf makes one forced `getSnapshot` under a 15 s bound, at most once per
camera per 60 s, and a `waking` camera is re-polled without force. The
dispatcher holds the row for that wake (up to 15 s, instead of the 3 s still
wait) — nothing is attached after the push. Every exclusion and every wake is
logged per camera, with its reason (`wake-skipped:policy`,
`wake-skipped:recent-wake`, `wake-skipped:unreachable`, `wake-timeout`,
`wake-refused`). `force` is never set for an unreachable, disabled or
offline camera, nor for the still shelf of a sound or an occupancy edge. An
AWAKE verdict is not trusted on a battery camera (the state read is the fallible
side, as in D49: a hub-summary sleep flip refused inside its grace leaves a
sleeping camera reading awake while the provider serves its cached picture): an
unforced capture that came back `timeout` or `empty`, or a frame older than the
bound, is followed by ONE forced wake, logged with the triggering outcome — even
when the camera was merely slow rather than asleep (the wake is bounded by the
60 s min gap per camera; a wake refused inside it leaves a stale tile to the
D60 re-poll). A
mains camera never wakes — its stale tile keeps the unforced re-poll (D60).

The default TITLE of a sensor row is the sensor's name (`sensor.title` =
`{{sensor}}`), not the rule's and not the linked camera's (`{{device}}`). The
name is frozen on the row at enqueue (`subject.sensor`); an authored title, an
alarm intrusion title (D706) and a finished appliance cycle keep theirs.

- **Which rules fire is exactly what the per-camera rows fired.** A rule scoped
  to devices matches the SENSOR or a camera that took a timeline row for the
  change (`rowCameraIds`, not muted). The primary camera is only the camera the
  notification leads with: one that links the sensor without opting it in keeps
  its rules silent, and an opted-in camera that is not the primary fires its own.
- **Mutes reach as far as they did per row (D62).** A muted SENSOR drops the
  event. When the change took rows and EVERY row camera is muted, the event is
  dropped too (`every camera that took its row is muted`, on the sensor) — a
  live-view link from another camera does not resurrect it. A muted camera with
  at least one unmuted row camera loses only its tile. No row at all (no camera
  opted in) is the sensor's own event: only the sensor's mute drops it.
- **The capture is started only for a rule that could fire on THIS kind.** The
  gate reads the rule mirror: media wanted, device scope as above, `sensorKinds`
  including the event's kind, and no `occupancy` condition (such rules ride the
  same delivery but never fire on a sensor). A doorbell rule does not photograph
  every edge of a multi-linked motion sensor.
- **Only a change the ingest evaluates is a set.** `resolveSensorNotificationCameras`
  answers cameras only for `dropReason` null or `no-camera`; a camera's own
  `motion` no camera opted in stays a drop. A camera's own `motion` that some
  linking camera DID opt in, with two or more cameras linking it, is a
  camera-to-camera set like any other.

What ships is `media.linkedCameras`, a **sensor-rule-only** media field:

| Value | Picture |
| --- | --- |
| absent | the cluster setting `linkedCamerasDefault` (`each` unless changed), read when the notification is SENT ([D1321](../decisions/adr-1321-a-notification-about-several-cameras-shows-one-picture-per-camera-where-the-recipient-takes-several.md)) |
| `mosaic` | one image composed from every surviving tile |
| `each` | one image per camera for a recipient whose notifier has room for all of them; the composed image for any other |

The choice between the two pictures is made per RECIPIENT (`recipient-pictures.ts`), also for each
member of a group: a member that gets the composed picture is handed a list of its own. The room is the
`max` the kind declares, shared with the other entries the row asks for (`recipient-room.ts`: footage the
kind takes, the debug still, and in the app the first live view and the controls); without room for every
camera the composed picture is sent and the log says so (`the mosaic is sent: the notifier has no room for
one picture per camera`, with `cameras`, `others`, `max`). A row freezes both
(`subject.linkedMedia`: the mosaic's owner and one owner per camera), and the mosaic is composed on its
first read, so nobody pays for one nobody is sent. A camera without a picture is skipped and the next
one leads; the owners are fixed before the capture settles, and the still wait ends when it does.

**The AI confirmation asks one question.** Where one picture per camera is sent it is asked about the
composed picture (`confirm-picture.ts`), so every recipient of an event is judged on the same picture. No
composed picture is the ordinary "no picture" case of the rule's policy, and is logged (`confirm check goes
without a picture: the mosaic of the cameras has none`).

**The rule may choose the primary camera of a device.** `media.primaryCameras` is a list of
`{deviceId, cameraId}`, one entry per device. `NcPrimaryCameras.subjectFor` moves that camera to the front
of the linked list for that rule alone, so the first picture, the live view, the controls, `opensOn` and
the `rule-device` cooldown follow it. It also decides WHO is notified: the people a rule names are kept when
they may see the primary camera (`resolveUserTargets`), as with the first linked camera before. A primary without a picture gives the lead of the PICTURES to the
next camera; live and controls stay on the primary. A choice whose camera is not shown changes nothing
and is logged once on the device (`the primary camera a rule chose is not shown: the first one leads`,
`reason: not-linked | muted`). On an update, an absent list keeps the stored one and `[]` clears it; a
deleted or replaced device is dropped from it or moved in it.

**Cluster settings** (section `camera-pictures` of the notification centre's addon settings):
`linkedCamerasDefault` (`each` | `mosaic`, absent is `each`) and `liveCamerasMax` (1 | 2, absent is 2).
They are drawn on Notifications → Settings (`NotificationSettings.tsx`), and the rule editor names the
first one in its empty choice.

**The admin rule editor asks for the primary camera** (`PrimaryCameraField.tsx`, `primary-camera-model.ts`)
on every sensor rule, also with no picture, because the live view, the controls and who is notified follow
it. One row for each device the rule hears that several cameras link, in the hub's own order; no such
device, no row. The links come from one `getLinkedDevicesBatch`, the heard devices from
`listDeviceIdsByCaps` over the kinds the rule chose. While a read is pending or failed the editor says so
and shows only the stored choices. A save sends the list only when there is one, `[]` after the last
choice was removed, and always the entries of the devices it did not draw.

Zero surviving tiles ⇒ text-only; one ⇒ that camera's plain still. The default is
applied when the notification is sent, never as a Zod `.default()`, so absence stays absence
through a partial patch.

`media.wakeSleepingCamera` is the sensor-rule-only opt-out of the wake above:
absent means on, an explicit `false` leaves a sleeping camera out of the picture
(`wake-skipped:policy`). A set wakes when ANY rule that could fire on the event
did not opt out.

**Both editors author it, and only for a sensor rule.** The admin rule editor
(`mediaLinkedCameras`, Notification tab) and the viewer's Notification section
(`MediaPolicyFields`) show the control only when the rule's kind is `sensor`
and something is attached; `buildRuleInput` (admin) and `pruneMediaPolicy`
(viewer) drop the key for every other kind and under `attach: 'none'`. Before
the editors authored it, each rebuilt `media` field by field and a save
silently reverted a stored `each` — the admin editor first carried it as a
preserved key, which it no longer does: the form is the authority, so choosing
the default again really clears it.

### The occupancy edge's picture — a counted object as the media owner

Same shape, same fix, 2026-08-12. An occupancy edge froze no media owner either,
so every "Cortile occupato" notification shipped text-only — even though the
snapshot that produced the edge lists, per zone, the trackIds of the very objects
being counted.

- `resolveOccupancyScope` (one function, used by the watcher AND the tester's
  probe) returns the scope's count **and its members**. Zone-scoped: that zone's
  list. Frame-scoped: the union across zones — the snapshot lists members per
  zone only, so an object inside no zone cannot be named.
- At commit, `chooseOccupancyMediaOwner` picks the **arrival**: a member that was
  not in the scope at the last confirmed-level sample is the object whose entry
  caused the crossing. No arrival ⇒ the most recently listed member. Parked
  pseudo-tracks (`stationary:…`) are never candidates — they own no track media.
- The chosen id rides on `OccupancyEdge.mediaTrackId` → `subject.trackId` →
  the ordinary `getMediaForOwner('track', …)` ladder. **No occupancy branch on
  the notification path**, exactly as with the doorbell.

A became-free edge on an empty zone names nobody. That is an emptiness, not a
defect, and it is deliberately NOT reported through the `device event has no
marker track` warn: that line is gated on the `device-event` SUBJECT KIND, and
occupancy carries its own kind (`occupancy-event`) all the way to
`buildEntries`, which lands it as a `device-event` outbox row. Widening that gate
to the delivery would make every empty-zone edge report a defect;
`occupancy-media.heavy.spec.ts` pins both directions.

#### …and an emptied scope falls back to a PHOTOGRAPH ([D178](../decisions/adr-0178-an-absent-subject-is-photographed-once-by-one-shelf.md), 2026-08-18)

Text-only was the honest answer only until there was a better one. "Posto
libero" (camera 102, parking) is the notification the operator most wants a
picture on and the one edge that can never own one — the vehicle whose departure
IS the news has left — so it shipped `no still could be resolved … owners=[]`
twice a day.

The fallback is the SOUND's, through the SAME shelf: `onOccupancyEdge`
photographs the camera and the subject names the shelf's owner id on `trackId`
(`still-shelf.ts`). A picture of the empty space is the answer to the question
the notification asks. Two gates, and both are exact:

| Gate | Why |
| --- | --- |
| only an edge with **no `mediaTrackId`** | a member track is a picture OF the counted object; a photograph is only ever the stand-in for not having one. This is the absence itself, not the polarity — a became-occupied edge whose members are all `stationary:` gets one too |
| only when a rule that **would fire on THIS edge** wants a still (`matchesOccupancy`, shared with `evaluateRule`, plus `media.attach !== 'none'`) | the watcher commits BOTH polarities of every watched key, so a hub with only a became-occupied rule still produces free edges — photographing those would be a snapshot no notification can carry |

`the camera did not answer the occupancy still — this notification ships
text-only` (warn, `tags: { deviceId }`) is the one failure line, and a shelf id
can never enter a group: `admitToGroup` declines any `isStillShelfId` trackId,
once, for every trigger the shelf serves.

#### …but a DEPARTURE is pictured on what left ([D691](../decisions/adr-0691-a-departure-is-committed-on-time-and-pictured-on-what-left.md), 2026-10-01)

The live photograph above is taken at the COMMIT, a sustain window after the
car left at best — on 102 it was 4 min 52 s, and the operator got the empty
space. A became-free edge is now pictured on the subject that left:

| Case | Picture |
| --- | --- |
| a media-ownable member of the confirmed baseline is gone from the committing read | that track (`chooseDepartedMediaOwner`) — its best shot was taken on its way out |
| only a parked entry (`stationary:`) left | a frame from the clip ring 1 s before `observedAt` (`ring-still.ts`, shelf `source: 'past'`) |
| the departed track resolves no media (fused away, too short) | the same ring still, cut lazily on that miss |
| the ring has lost the moment (long sustain, ring byte cap) | ONE recorded export of the same ±1 s window, D686's 30 s bound |
| undated, or no ring still on this node | no picture: `occupancy departure still: none — no picture of the empty space` (`moment-unknown` / `no-ring-still`, `tags: { deviceId }`) |

An ARRIVAL that owns nobody keeps the live photograph: its subject is there now.

#### …and is committed when its sustain ends (D691)

The watcher has no timer, so a flip commits only on a sample after its sustain,
and a departure's session usually closes first. Each flip is reported as it
ARMS (`OccupancyWatcher.takeArmedFlips`). The centre asks the orchestrator
`requestOccupancyLook({ deviceId, afterMs: sustain })`, and the orchestrator
dials ONE recheck-style burst at the sustain's end plus 2 s
(`reason: occupancy-sustain-look`). It is bounded: one pending look per camera,
moved to the later end, none while a session is open, and ONE per session
(`already-looked` until the next one). The cadence never cancels it. A refusal,
a drop or a failed ask leaves the edge to the 300 s cadence and is logged per
camera (`occupancy early look: …`; a failing ask warns once per camera). The
ask is addon-to-addon: it needs the new orchestrator addon, not a server
release.

### The pick-up's picture — the person who collected it ([D404](../decisions/adr-0404-a-pick-up-is-photographed-on-the-person-who-collected.md), 2026-09-08)

The third instance of the same shape, and the one where the wrong owner was
worse than none: a `package-picked-up` row named the PARCEL's own stationary
track, so the notification that asks *who took my parcel* shipped a photograph
of the empty doormat.

What makes this one different from the doorbell and the occupancy edge is
TIMING. A departure is not observed, it is **concluded** — `PackageStillnessTracker`
retires a promoted candidate only after `PACKAGE_STILLNESS_TTL_MS` (5 min of
observed time) with no re-association — so at `onDeparted` the collector's track
is closed and gone. Looking at the live frame there answers about a scene the
pick-up has left.

- `PackageCollectorMirror` (`pipeline/package/package-collector-mirror.ts`)
  records, per camera, the non-package tracks seen INSIDE a drop-off zone: the
  trackId, its presence span, and its native key-frame media KEY. Handles only,
  never pixels (D9/D18). Same population and same gate
  (`isDelivererInPackageZone`) as the `lastNonPackageActivityAt` stamp that
  already decides a disappearance is a pick-up at all.
- At departure, `pickCollector` names the presence NEAREST the parcel's last
  sighting (`entry.lastConfirmedAt` — never the departure timestamp, which is
  minutes later by construction), bounded at
  `PACKAGE_COLLECTOR_MAX_SKEW_MS` (30 s). Nearness beats quality: a longer,
  better-lit track from earlier loses to the short one that overlapped the
  moment. An exact tie goes to the LATER presence.
- The chosen id rides on `ObjectEvent.trackId` → `subject.trackId` → the ordinary
  `getMediaForOwner('track', …)` ladder, its key frame on the row's `mediaId` (D482).
  **No package branch on the notification path**, exactly as with the other two.

| State | Line |
| --- | --- |
| Nobody in the drop-off zone near the last sighting | `package pick-up has no collector in the drop-off zone` (info, producer, `tags: { deviceId }`) |
| The detector shipped the pick-up on the parcel's owner | `package pick-up has no collector track — the notification carries the parcel frame` (info, `PackageDropDetector`) |

Degraded, never conditional: the pick-up notification always fires. The row's own
timestamp is still the CONCLUSION instant, so `narrowToTriggerInstant` may report
the collector's frame as out of band and ship it with a logged offset — that is
the residual, and D404 names it.

### A parcel's own still — taken from a frame that exists now ([D1000](../decisions/adr-1000-a-parcel-still-is-taken-from-a-frame-that-still-exists.md), 2026-11-02)

A package promoted from a raw look owns no track media, so `package-still-capture.ts`
stores the picture BEFORE `delivered` is emitted. The look frame's native handle
is only good while the runner's lease lives (about 1 s), so the ladder is: the
handle if fresh, then a live `snapshot.getSnapshot` retried under a 6 s bound.
`package still stored` (with its `source`) is logged next to every
`package still NOT stored` and its reason.

### Audio rules — TWO EXCLUSIVE MODES (D157, 2026-08-14)

There are two audio paths, and telling them apart is the whole point.

- **Legacy, read-only since D690**: an `immediate` rule naming an `audio-*`
  class fires on ONE classified sample (`subjectFromAudioEvent`, gated by
  `referencesAudioClass`). It can no longer be SAVED — the hub refuses a
  detection rule whose `classes`/`classesExclude` carry an audio class
  (`detection-audio-guard.ts`, both save routes; an update only for a sound it
  ADDS, so the rule stays editable) and neither editor offers one —
  but a rule stored that way keeps loading and firing, and the loader reports
  it once at WARN with its `ruleId` (`notification rule is a detection rule
  naming sounds`). Recreate it as a Sound rule.
- **`conditions.audio`**: an `immediate` rule in ONE of two modes, decided by
  WHICH FILTER IT CARRIES (`audioModeOf` — there is no stored `mode` field, so
  every rule authored before D157 migrates for free):
  - **LABEL** (`labels` present) — fires on the **first frame** the classifier
    labels with one of them. No window, no `hitPercent`. The confidence gate is
    the analyzer's per-device `classificationMinScore`, applied upstream; the
    rule's cooldown is the only other brake.
  - **LEVEL** (`dbThreshold` present, no labels) — the sampling window: over
    `samplingSeconds`, at least `hitPercent`% of the samples cleared the floor
    (dBFS, **negative-going**, bounded `[-96, 0]`).

  Naming neither is fail-closed. Naming both is unauthorable (`patchAudio`
  clears the other filter on every write) and a legacy rule carrying both is
  read as a LABEL rule.

**Why label mode has no window.** It had one, from 2026-08-12 to 2026-08-14, and
it could not fire: the analyzer emits ~1 frame/s but YAMNet labels only one to
three frames per episode, so the maximum `hitPercent` ever measured over the
live history was 40 — under the shipped default of 60. A percentage of frames is
the wrong question to ask of a sparse classifier, and lowering the default would
have left the same trap for the next class. Full record: `docs/decisions/adr-0157.md`.

`audio-rule-matcher.ts` is the pure matcher (label mode is stateless; the level
window must be FULL, slides half-open, RE-ARMS on confirmation); the engine's
`audio-window` subject rides
`immediate` and the ordinary dispatcher — no new delivery member, exactly as
occupancy added none. The safety gate is symmetric: a window fires only a rule
declaring `audio`, and a rule declaring `audio` never fires on a detection, a
track, a device event or the legacy audio subject.

A sample says whether the analyzer's model RAN on it (`classifyOutcome`,
[D660](../decisions/adr-0660-an-audio-window-waits-for-the-classifier-it-is-never-dropped-for-contention.md)).
Until 2026-09-27 the analyzer discarded most windows under contention and sent
them on with no labels — the shape of a window that heard nothing — so a label
rule (crying + scream) saw 1–10% of the audio and never fired. The matcher needs
no branch for it (label mode keeps only hit timestamps; the level is measured on
every window), but a label rule that ever counts MISSES must read it first.

#### The sound's picture is a PHOTOGRAPH ([D165](../decisions/adr-0165-a-sound-rules-picture-is-a-photograph-not-a-record.md), 2026-08-15)

Until this landed a sound rule showed `media: none` and could attach nothing.
Two different faults wearing one symptom, and only one was about audio:

- **The gif and the clip always worked.** `renderFootage` takes a camera and an
  instant, never anything track-shaped. What made them unreachable was the admin
  editor declaring the `sound` kind `carriesMedia: false` — a correct statement
  about the STILL, generalised into a policy over all media, which then wrote
  `attach: 'none'` on every save. (The viewer never made that mistake: it gates
  media on `delivery !== 'system-event'`, so it has been offering controls the
  hub was overwriting.)
- **The still genuinely did not exist.** A confirmed window owns no frame and
  persists nothing at all, by design.

The fix is NOT the doorbell's. Materialising a synthetic marker track would put
a durable `Track` on the timeline per confirmation — counted by the digest's
`listTracks`, swept by retention, and behind the back of the ceilings
`audio-marker-projector.ts` exists to impose. Instead the confirmation
**photographs the camera** and holds the bytes in RAM on `NcStillShelf`
(`still-shelf.ts`); the subject names the shelf's owner id on `trackId` and the
dispatcher resolves it through the ordinary `getMediaForOwner('track', …)`. No
audio branch anywhere downstream, and nothing durable descends from a sound.

| Property | Why |
| --- | --- |
| the capture STARTS at the confirmation, before evaluation, and is never awaited | a sound is transient — a still fetched after the cooldown verdict is of a scene the noise has left; and no notification waits on a camera |
| the gate is the RULE's `media.attach`, not the trigger | label mode has no re-arm timer, so an ungated capture photographs at whatever rate the sound occurs |
| two confirmations within 10 s share ONE capture, under TWO owner ids | the reuse window is the only bound on the snapshot cap; distinct ids stop two rows reading as one subject |
| the picture is the whole scene (`keyFrameSmall`/`keyFrame`/`fullFrame`, ≤960×540), never a crop | nothing was boxed — so `frame: 'cropped'` resolves nothing, and the editor stops offering it (`carriesSubjectCrop: false`) |
| a RAM shelf, TTL 15 min | covers the outbox retry horizon; a respawn costs the picture on queued rows and nothing else |

A camera that will not answer costs the picture and never the notification:
`the camera did not answer the audio still — this notification ships text-only`
(warn, `tags: { deviceId }`). No owner AT ALL — this node has no snapshot cap
wired — is its own line, `audio match has no still owner`, the audio counterpart
of the doorbell's.

Grouping stays OFF for audio subjects, now explicitly: before the shelf
`admitToGroup` declined them for having no `trackId`, and grouping them now
would group photographs.

The legacy `audio-*` class trigger gets the same picture, through the same
shelf and the same gate — it had been text-only for exactly the same reason.

**The ordering was enforced by a guard, not a promise.** The viewer mirrors the
descriptor enums BY HAND and STRIPS condition fields it does not know when a
rule is saved from the phone, so publishing the descriptor first would have cost
an operator the condition by opening the rule.
`check-viewer-condition-mirror.ts` refuses a `valueType`, `group` or
`NcDelivery` member the viewer cannot render — so the viewer mirror went first
(P3, OTA v1.0.309), and the `audio` descriptor followed (P2, 2026-08-13):
`group: 'audio'`, `valueType: 'audio'`, `appliesTo: ['immediate']`, rendered by
`AudioField` in both editors.

Two things about that descriptor are worth keeping in mind:

- **It reaches a hub only with the next TRAIN.** It is data in
  `@dominevo/types`, not an addon asset, so a hub running an older server serves
  a catalog without it. The admin UI therefore merges a local descriptor list
  over the served catalog (`withLocalConditionDescriptors`) — without it,
  `buildConditions` prunes to the SERVED catalog and an open-and-save would
  strip `conditions.audio` from a rule the running engine already evaluates.
  An EMPTY catalog is left empty: that means "the hub has not answered".
- **The fail-closed rule is in the served `description`, and both editors also
  warn in place.** A condition naming neither `labels` nor `dbThreshold` matches
  nothing, and nothing else about the form says so.

The authoring logic itself (the mode derivation, the mode-exclusive `patchAudio`,
bounds, clamping, the `audio-`/bare label equivalence, the offered dBFS seed) is
one shared module — `packages/types/src/notification/audio-condition.ts`, beside
`condition-taxonomy.ts` for the same reason: the admin UI imports it, and the
viewer's copy is a deliberate mirror because it is a separate app.

The offered floor is **−43 dBFS**, not the −30 it shipped with: real crying on
this installation measures −43…−14 dBFS, and dBFS is negative-going, so −30 is a
NARROWER filter that excludes most of the sound the operator turned it on for.
The editor now says which way the scale runs.

**That band was restated, not re-measured, and it is the only constant in this
repo that had to be**
([D459](../decisions/adr-0459-one-g711-one-amplitude-and-the-instant-it-changed-is-named.md),
[D460](../decisions/adr-0460-a-dbfs-constant-says-which-meter-it-was-read-off.md),
2026-09-11). The measurement behind it was taken while the native RTP decoder
reported G.711 levels 12.04 dB low (PCMU; 18.06 dB for A-law, phase-inverted as
well), so the −55…−26 it used to say was a reading off a broken meter — and −26
is a quiet room, not a close cry. `NC_AUDIO_DB_OFFERED` is now
`Math.round(ituDbfsFromPreEpoch('PCMU', -55))`, so the derivation lives in the
source instead of becoming a number somebody preferred. Two properties keep this
from spreading:

- **Only a MEASUREMENT converts.** A statement about the scale (`-96` is the
  floor, `0` is full scale, `3 dB` is one perceptual notch) was true on either
  meter and is untouched. Every absolute-dBFS constant now declares which kind it
  is with a `@dbfs-era` tag, and `scripts/check-dbfs-era.ts` refuses an
  undeclared one.
- **No existing rule was migrated.** This is what an editor OFFERS when the level
  filter is switched on with nothing stored; a `dbThreshold` an operator already
  authored on the old scale is theirs, and D460 says why declaring beats
  rewriting.

**What the tick says.** `refreshOccupancyWatch` also recomputes the audio watch
and reports it, on change only: `audio watched specs` (every vigilated spec, with
its mode and camera scope) plus one `audio rule watching camera` line per scoped
camera carrying `tags.deviceId` — the audio counterpart of
`reportOccupancyWatch`, which the audio side went without. A confirmation logs as
`audio label matched` or `audio window confirmed`.

## The scene GATE — `conditions.scene` ([D159](../decisions/adr-0159.md))

The third narrowing condition, and the first that is not a discriminator.
`occupancy` and `audio` each decide what their rule fires ON; `scene` decides
whether a rule that already has a trigger is allowed to fire at all — the
`deviceState` shape, and the sentence the operator actually wrote: *"a person at
the front door, but only while the bin is still out"*.

So there is **no** `scene-event` subject kind, no `NcDelivery` member and no
scene rule kind. `{ sceneId, deviceId?, requiredState, latched? }` is offered
for the same four deliveries `deviceState` is, and is evaluated in the shared
gauntlet AFTER every subject-kind branch — a rule pointed at the wrong trigger
still reports `delivery`, not `scene`.

**The gate never reads the cap.** `NcSceneStateCache` is an in-memory mirror
with two writers: `SceneMonitorProvider`'s in-process `onSceneEdge` tap (a
direct call, because [D8](../decisions/adr-0008.md) events are droppable and a
latched alarm is exactly the payload that must not be dropped) and the
rule-reload tick's `readSceneStates()` reconcile. It works only because
`pipeline-analytics` hosts the scene provider AND the centre in one process,
gated on the same `isPostProcessingNode` flag. A failed read KEEPS the previous
entries and ages them out at five minutes; it never empties the mirror
([D49](../decisions/adr-0049.md)) — a `listScenes` that threw looks exactly like
the bin having been taken back in.

Three asymmetries worth remembering, all pinned by
`rule-engine-scene-gate.spec.ts` / `scene-state-cache.spec.ts`:

- on the LIVE reading `unknown` satisfies **neither** polarity — a scene that
  cannot judge is not evidence in either direction;
- on the LATCHED reading it satisfies **whatever the latch says**, because the
  latch is a claim about the past and a camera going dark must not clear it;
- `latched` ABSENT follows the scene's own `emit`
  ([D62](../decisions/adr-0062.md) — one authority, not two).

A suppression is **not silent**: `rule suppressed by its scene condition` at
INFO, `tags: { deviceId }` on the SUBJECT's camera (the one whose notification
went missing), on change per rule. Both rule testers carry a caveat saying the
gate reads the real scene and cannot be simulated.

Editors: `SceneConditionField` in the admin UI shows every scene's LIVE state
beside its name in the picker (the common authoring mistake is picking the
polarity backwards); the viewer gets a read-only `SceneGateSummary`, because the
app has no scene list — the same call `DeviceStateSummary` makes, and the same
reason its schema mirror had to land first. Since D690 both keep ONE line under
the condition; what matched / diverged / latched / live mean for a rule, and
when the gate stays silent, is the scenes page:
[Using a scene in a notification rule](../design/scene-state-analysis.md#using-a-scene-in-a-notification-rule--the-gate-current-reference-d690).

### The tester's occupancy answer

`testRule`/`dryRun` scans persisted records, and an occupancy edge persists none —
so an occupancy rule used to dry-run to an empty list, indistinguishable from
"matches nothing". It is now answered from the **live ZoneAnalytics snapshot**,
which is exactly the state the condition is about (`occupancy-dry-run.ts`):

- `readOccupancySnapshots` (wired to `ZoneAnalyticsProvider`) reads the rule's
  own `conditions.devices`, or every camera with a snapshot when unscoped.
- `probeOccupancyNow` reduces it through `resolveOccupancyScope` and builds the
  subject with `subjectFromOccupancyEvent` — the SAME builder the live path uses,
  including `occupancyThreshold` (a `<=C` rule keys on C+1). The verdict comes
  from the ordinary `evaluateRule`.
- The row is a **level** answer and `NcTestResult.label` says so:
  `Cortile: 2/1 person · occupied now · fires on the transition, sustained 5 s ·
  cooldown 60 s`. The cooldown note is there because occupancy rules default to a
  cooldown that can silence an edge the operator just watched happen.
- Fail-closed is a REPORTED row, never an empty list: `no ZoneAnalytics snapshot
  for this camera` and `that zone is not in the camera's current snapshot` are
  two of the three reasons a live occupancy rule silently never fires. The third
  is the class scope — see below — and the label leads with it, because a
  reading of 0 is not the headline when the reason for the 0 is that the question
  is unanswerable.

### The occupancy class scope is MACRO-ONLY ([D135](../decisions/adr-0135.md))

Occupancy COUNTS (`byClass[className]` from the snapshot) where every other class
condition MATCHES, and it is the one class condition the engine does not put
through `expandClassSelector`. `byClass` is keyed on macros only, so a sub-type
scope names a key that does not exist: 0 on every frame, forever. Two live rules
shipped that way (device 102, 2026-08-12).

Three surfaces now agree, from one derived vocabulary
(`isDetectionMacroClass` / `pickerForCondition('occupancy', …)`):

| Surface | What it does |
| --- | --- |
| Both rule editors + the Simulate form | offer macro classes only; a STORED sub-type is still shown, flagged |
| `OccupancyWatcher` | reports an uncountable key once (`occupancy key can never count`, `tags: { deviceId }`) |
| The tester's label | leads with `⚠ "car" is a sub-type, not a macro class` |

Widening a sub-type to its macro at evaluation time would have been the wrong
fix: matching may widen (a `car` IS a `vehicle`), counting may not — it would
return a number the operator did not ask for.

### The cold seed is durable

A key's FIRST observed level is written into the watcher (`seedState`) so an
already-parked car does not announce its own arrival — and it is now also
written THROUGH to the occupancy ledger (`takeSeededRows` → `persistOccupancyRow`,
the same write the edges use). It used to live in RAM only, so every restart
re-seeded cold and a departure that spanned the downtime was lost as a phantom
re-seed. A seed still fires nothing; a durable row still wins on reseed.

The operator surface is the **Simulate** tab on `/notifications`, plus a
per-row **Test** button on the rules list that pre-fills the form with what that
rule would match and pins `onlyRuleId` to it. Its class/kind/zone pickers are
driven by `pipelineAnalytics.listEventKindsBatch` and the NC condition
taxonomy — nothing about the vocabulary is hardcoded in the page.

**The payload is a hand-written mirror**, because `addons.custom` is
`z.unknown()` in and out — that is the price of shipping train-free. The mirror
is held to the real `NcTestEventInputSchema` by
`scripts/check-nc-simulate-mirror.ts`, which builds one payload per trigger with
the UI's own code and fails if the server rejects a field OR silently strips
one. A stripped field is the dangerous half: the simulation would still report a
clean verdict, about a subject the operator did not describe.

Two mistakes this surface has already made once, both fixed, both worth not
repeating: an empty numeric input must send NOTHING rather than `0` (an absent
`confidence` FAILS `minConfidence`, and that state has to be reproducible), and
the form must never author a `source` the server would otherwise stamp — an
`audio-event` is `pipeline`, not `audio`, and pre-filling `audio` made a rule
match a simulated episode that a real one could never satisfy.

## Evaluation happens on the persistence moment, never on the bus

Rules are evaluated where the durable record is written, not from
`ctx.eventBus`. Events are telemetry and may be dropped
([D8](../decisions/adr-0008.md)); a dropped notification is indistinguishable
from "nothing happened". There are SIX triggers, each mapping a subject kind to
the deliveries that may see it:

| Trigger (hook in `notification-center/index.ts`) | Subject | Delivery that sees it |
| --- | --- | --- |
| object-event insert | `object-event` | `immediate` |
| `TrackCloser.closeExpired` | `track` | `track-end` |
| sensor-event persist | `device-event` | `device-event` |
| audio-event persist | audio subject | `immediate` (rule's `classes` must name an `audio-*` id) |
| package-event persist | `package-event` | `package-event` |
| committed occupancy edge | occupancy subject | `device-event` (rule must declare the `occupancy` condition) |

Boot reconcile covers a crash gap for **object and package rows only** — a
sensor, audio or occupancy record persisted in the gap is never re-evaluated
(honestly stated at the hook docblocks). It is bounded at BOTH ends: `since`
closes the previous process's gap, and the instant `start()` opened the intake
closes this one's. A record persisted after that was evaluated live, and
replaying it would run the rule's `onTrigger` sequences a second time — those
actuate before the cooldown gate and before any dedup (D179).

The evaluator checks conditions in a fixed order and reports the FIRST failing
one (`rule-engine.ts:evaluateRule`): subject-kind/delivery gate, then `devices`,
`source` (absent source reads as `pipeline`), `classes` (macro→leaf expansion),
`classesExclude`, `minConfidence`, `minImportance`, `minDwellSeconds`,
`crossing`, `zones` (membership ∪ the crossed zone), `zonesExclude`,
`customZones` (bbox∩polygon, fails closed without a bbox), `labelEquals`,
`identities`, `identitiesExclude` (absent label passes), `minLabelConfidence`,
`plates` (Levenshtein ≤ `maxDistance`), `sensorKinds`, `eventTypeTokens`,
`packagePhase`, and finally `schedule` — evaluated at the **subject's
timestamp**, with `invert` giving quiet-hours semantics. The cooldown is not a
condition; it runs in the center after a match.

A schedule window may end at a sun time (`between`, beside its clock minutes). Only the rule
evaluation and the OSD gate read the sun times, from the site location the centre caches
(`ScheduleSiteCache`; until its first answer, and when no location is set, a window reads its
clock minutes). The timelapse, state-summary and target-settings windows never take a site: they
read the clock fallback minutes of such a window, not its sun times.

The outbox then owns delivery: retry with exponential backoff (5 s doubling to
a 300 s cap, 8 attempts), and a dead-letter row for a genuine misconfig.

A retry is never silent: the first retry of a row, then at most once per five minutes per
row, logs `outbox delivery failed — will retry` at warn with `tags: { deviceId }`, rule,
target, attempts and error. A retry re-registers the same delivery id; the delivery index merges its owners and codes.
Deleting a rule cancels its pending rows (`dead`, or `sent` when part of its group was told already;
`lastError: rule-deleted`, one log line per rule). A rule-backed row whose rule is CONFIRMED gone by a durable re-read (not merely absent
from the mirror: a malformed rule row is skipped by the load) is cancelled at its next attempt
instead of retried ([D1173](../decisions/adr-1173-a-deleted-rule-cancels-its-pending-deliveries.md)).

Failure semantics, all four deliberate — and one honesty caveat:

| Situation | Result |
| --- | --- |
| Target no longer in the catalog | **permanent** — dead-letter, genuine misconfig |
| Target globally disabled (kill switch) | **benign skip** — no send, no dead row |
| Target opted out on THIS rule (`disabledTargetIds`) | **benign skip** at deliver time |
| Transport / backend error, empty catalog | **transient** — retried with backoff |

Both benign skips return success to the outbox, so history marks those rows
**`sent`** even though nothing was sent. The enqueue-time filter avoids most of
this (opted-out targets get no row), but a target disabled between enqueue and
drain is recorded as `sent`.

**History and "last run" are two views over the same outbox rows**, never a
second log. `getHistory` pages rows through a filter; `getRuleLastRuns` answers
every rule's newest row in ONE projected read (`rule-last-runs.ts`: fire time
inside the `outboxDays` window, newest-first, four columns, at most 20 000 rows),
never a history read per rule. Both record deliveries only — a throttled or
unmatched evaluation made no row and is not a run. A rule absent from `runs`
made no delivery inside `horizonMs`; that is the prune window, narrowed to the
oldest row read when the row bound bit, and `null` for a keep-forever outbox
read to its end. Unlike `getHistory`, a failed read FAILS the call: an empty
answer would tell every rule it had not run (D315, D393). The admin rules table
draws it as the "Last run" column, and each row's History action opens the
History tab on `?ruleId=`.

An empty target catalog is TRANSIENT, not "every target was deleted". Treating
it as permanent is how the NC dead-lettered 36 of 36 notifications and delivered
nothing for weeks — the catalog was empty because a collection cap did not fan
out from a forked addon, and every row was destroyed on the first attempt.

## "Tell me when a lock is opened" — a lock has an edge too (planning#1683)

`sensorTransition` covers the `lock` kind: `'raised'` fires when its BOLT opens (`unlocked`),
`'cleared'` when it LOCKS (`locked`), absent on every word, as before.
The words live in `NC_SENSOR_RAISED_WORDS_BY_KIND` beside the boolean table of `sensor-raised.ts`,
and both editors say "opens" / "locks" when the rule is about locks only.

- **A lock fails CLOSED.** `locking`, `unlocking`, `jammed`, an unknown word and an unreadable
  slice are `'neither'`, refused by a rule that names an edge. The safety sensors keep the opposite
  stance (an unreadable flood still notifies): a missed flood is a flood, while "opened" sent for a
  bolt that jammed is a false statement about who came in.
- **The door is not the bolt** ([D1308](../decisions/adr-1308-a-replaced-native-value-is-served-beside-it-and-a-lock-has-two-readers.md),
  planning#1702). A linked door contact replaces the lock's word with `door-open` (D984) and the hub
  serves the bolt's own as `boltState`. `door-open` is no edge by itself. The transition gate keeps
  the side each bolt was last seen on (`LockBoltMemory`) and an edge is the bolt changing side, so
  one opening is told once, at the moment the bolt moved, also while the door reads open. "Left open
  for" (`sensorDwell`) reads the bolt too.
- **A lock that never read `locked` gives no notice to a "when it opens" rule.** Its bolt never
  changed side: a lock left unlocked whose door opens and closes is told by a rule about the door's
  contact, or by a "left open for" rule, not by this one.
- **A rule of the alarm hears the door as well, and in doubt a rule is one** (`ruleHearsDoorAsAlarm`).
  Judged as before D1308, so that `door-open` is an opening whatever the bolt says: a rule gated on a
  panel that is `armed_*`, `arming`, `pending` or `triggered`; one whose on-match Action pulls the
  panel, itself or through the Actions it runs; one with an on-match Action whose steps are not
  known (an addon's own, a list not read yet); and one whose steps, at any depth, start something the
  hub cannot read (`stepRunsUnreadableContent`: `script.run`, `haAutomation.trigger`, `button.press`,
  an `http-request` step). Known limit: a command to a device, or a message, on which a separate
  automation pulls the panel is not visible, and that rule is judged ordinary; gate it on the armed
  panel to make it the alarm's. The centre reads the Actions again every 30 s, so an
  Action edited on its own page counts within that time. A closing keeps the older question
  (`ruleBelongsToAlarm`), where an unknown Action is not the alarm's. One opening
  told by several words is one (`LockOpeningMemory`, `repeated`), and an open door more than 30 s
  after an unlock is a new one. `lock-door-edge.ts` picks which of the two readings a rule is judged
  on. Rows, and rules that name no edge, still get every word.
- **A bolt that moves behind an open door** changes no word, so it is an event of its own
  (`behindOpenDoor`): a row with the bolt's word, heard only by the rules that name an edge. The
  alarm is not told twice.
- **A lock told to lock that is not fully locked** gives the notification of any opening, with other
  words: "is not fully locked" (`not-fully-locked`). It is said when the lock was told to lock through
  the hub in the 10 s before, reports its bolt as not fully locked (`notFullyLocked`), and still does
  2 s later. The bolt may not have gone home, or a hand on the thumb-turn may have moved it: the
  sentence is true of both, says nothing about who, and `{{openedBy}}` reads "unknown". It is never
  said when the door read open, at the edge or in those 2 s: that is somebody at the door. Anything
  else, or a person or an opening command that explains the edge, keeps the ordinary words.
- **Actions.** The locking edge runs `onTrigger`, never `onTriggerOff`: that is what lock rules did
  before they had an edge.
- **The alarm.** It hears a lock through the same hand-off as the rules, by its own readings
  (`observeOpeningEvent`, `observeLockEvent`: neither the edge above nor `repeated` changes them), and
  an alarm rule is one of the rules. So the hand-off waits for no name: the search for who opened the
  lock travels beside the edge and only the text of a notification waits for it (below). What each
  edge does wait for, and did before, is its OWN operation (2 s at most, "The race") and its own
  cameras' pictures.
- **Two edges of one lock** (`lock-edge-order.ts`). An OPENING never waits for an earlier edge, so a
  locking still looking for its operation, or hung, cannot hold back the alarm. A locking waits for the
  openings before it. The 10 s bound is the opening's own, counted from when it was seen: a hung opening
  leaves the queue once, and the lockings after it do not each wait for it again. A locking that a later opening went past is handed over as
  `overtaken`: the lock is open, so its row stays on the timeline, no rule is judged on it (one line
  says so) and the alarm's lock keeper is not told. For a lock excluded when the alarm was armed it
  still counts as having been shut once. Words that are neither (`jammed`, `locking`) wait for nobody.

## Who operated a lock — `lockUsers`, `lockMethods` (planning#1234)

A lock names who acted on it in the slice's `lastOperation` (a `DevicePrincipal`). Two conditions
judge it, both offered only on a rule whose `sensorKinds` names `lock` and excluded from the
occupancy kind:

- **`lockUsers`** matches a user by trimmed, case-insensitive name, or by a `ref`
  (`{ deviceId, userRef }`, the lock's own slot). It FAILS CLOSED: a lock that named nobody never
  passes, so "only Alice" cannot become "anyone".
- **`lockMethods`** matches the method (`pin`, `rfid`, `fingerprint`, `remote` …); a lock that named
  nobody reads as `unknown`.

Both go through the one matcher in `@dominevo/types` (`lock-principal-match.ts`); an automation's
`device-becomes` leaf on `lock-control` carries the same filter (`principal: { users?, methods? }`,
on the `state` field only). A list is never empty (an empty one could never match and is refused),
and a rule that names either condition never fires on a subject that is not a lock.

**The race.** A state edge and the operation that explains it can reach the hub as two patches
(Matter). `readLockOperation` believes an operation only when it leads to the edge's state and sits
within 10 s of the event, so an older operation is never read as the cause of a later edge. The
intake (`handleSensorStateChanged`) therefore re-reads the slice for up to 2 s when the operation is
stale, only for `lock-control`, alongside the camera capture (only the rule evaluation waits); past the bound the principal stays `null` and one line says so. A
lock that reports no operation at all is not waited on. An automation leaf does the same bounded
read when it fires, so it does not combine with a hold.

**Text.** `{{lockUserName}}` and `{{lockMethod}}` (worded through `lock.method.<method>`) are frozen
on the outbox row; both are empty when nobody was named. A user the lock knows only by its slot reads
"User N".

**Opened by.** `{{openedBy}}` and the default title of a lock's opening ("Front door opened by Anna")
read one answer, frozen as `lockOpener` (`lock-opener.ts`): the lock's own user (name, else "User N"),
else the command sent through the hub that explains the opening, else the method (each has its own
sentence, `lock.opened.<method>.title`), else that it is not known. The command comes from
`DeviceCommandSettled`, kept in memory (`lock-command-memory.ts`), and is asked for only when the lock
names no user and no way used at the door. It counts only when it was asked for BEFORE the edge (100 ms
of clock difference allowed), inside the same 10 s window, when its call returned without a failure, and
when it is the only candidate: two people, or a failed or a locking command after it, is a doubt and
reads as not known; a lock that locked has used up what came before. The outcome is the call's own
for every caller, an addon in its own process included; that the lock obeyed is what the edge says.
The search takes 1 s from the edge, and 1 s more for the name. Meanwhile the row is already in the
outbox, held back from the drain (`lock-opener-wait.ts`, 3 s at most) with the later rows of the same
lock behind it, so "locked" is never told before "opened". The push of an alarm rule whose match
reached the armed panel is never held, whether it leaves as an intrusion or as the rule's own text
(`alarmMatch` on the row): it may leave without the name. A search that fails or is late costs the name only. An actor is shown by display name, never
by id. There is no condition on the service: `lockUsers` and `lockMethods` judge
what the lock said.

**Names.** The addon that owns the lock keeps Dominevo's name per user slot and puts it on the
principal when it records the operation ([D1303](../decisions/adr-1303-a-lock-users-name-is-kept-by-the-addon-that-owns-the-lock.md)):
free text or a household account, given on the lock's Access tab (`lockCredentials.setUserName`),
never written to the lock. Everything that shows a principal follows with no lookup of its own.

**The ledger.** Every provider's operations are kept in the `device-lock-operations` record kind
(`events` database, idempotent on `deviceId:at`, swept under the transition retention, removed with
the device). The Interactions history uses it to name the user on a derived lock row, and
`deviceTransitions.listLockPrincipals` lists the users a lock has named (the editor's picker).

**The phone.** The viewer re-emits `conditions` as a full replacement, so a build that does not
mirror the two keys strips them on save. Until the viewer carries them keep-only, both guards
(`check-viewer-condition-mirror`, `check-nc-mirrors-in-sync`) allow the gap through `aheadOfViewer`.

## The rule editors — one mode per list, everything visible ([D690](../decisions/adr-0690-the-rule-editor-scopes-in-one-mode-and-a-detection-rule-names-no-sound.md))

What both editors must keep true (operator review, 2026-10-01):

- **Tags on every kind the centre edits.** Event, summary and timelapse rules
  carry optional, admin-only `tags` ([D1054](../decisions/adr-1054-a-tag-lives-on-the-record-it-labels-and-only-its-style-is-registered.md));
  every Rules area, All included, filters and groups them through
  `TaggedDataTable`, and a kind whose list failed shows an error, never "no rules".

- **One mode per list.** Classes, zones, known faces and labels are each ONE
  field, "All | Only these | All except these" (`rule-scope-model.ts`); labels
  have no exclusion. No "any of / all of": `zones` is written as `{ ids }`, and
  `match` is an optional LEGACY key the engine still honours when stored.
  "Only these" with nobody picked is, for faces, `identities: []` — any known
  face. Zones are listed in BOTH modes, from every camera the rule covers, as
  `camera:zone`.
- **A detection rule names no sound** (see the Audio section above).
- **A default is shown as its value.** The crossing select offers Entering /
  Leaving / Entering or leaving and no "not set"; Entering is written as absent.
  A new detection rule starts on `source: 'pipeline'` (`ruleSeedForSection`,
  the seed both editors use), dropped if the rule moves to a sensor or system
  trigger.
- **Everything visible.** No "Show more": one Advanced section holds the
  detection source and the crossing direction; minimum confidence sits with the
  object classes; the Devices tab lists every device, never paged. The admin
  editor does not offer — nor SHOW — the viewer-drawn `customZones`: a rule
  carrying them keeps them on every admin save, but only the viewer displays
  them.
- **State words through ONE dictionary** — `stateLabel` / `STATE_LABELS` in
  `@dominevo/types` (en + it): alarm, cover, lock, switch/contact, presence and
  the scene gate's verdicts and read modes. An unknown word renders as itself.
- **The list** (admin): sorted by name; the whole row opens the rule; a Snooze
  column with a switch (on while a rule-scoped window is live; an empty cell on
  a rule no window can silence — no prose); delete confirmed in a popover on the
  button.

## A rule has a KIND, and the kind decides which fields it has

`delivery` is not enough to say what a rule is. Two features ride an existing
delivery and are discriminated by a CONDITION, exactly as the engine
discriminates them:

| kind | delivery | discriminator | subject |
| --- | --- | --- | --- |
| detection | `immediate` / `track-end` / `package-event` | — | object event, closed track, package phase |
| sensor | `device-event` | — | a persisted `SensorEvent` |
| occupancy | `device-event` | `conditions.occupancy` | a committed ZoneAnalytics count edge |
| sound | `immediate` | `conditions.audio` | a labelled frame (LABEL mode) or a CONFIRMED sampling window (LEVEL mode) |
| device-events | `system-event` | `conditions.systemEvent` | a device/stream liveness edge, the switch, a battery/consumable/tank band crossing, `detection-blind` |
| system | `system-event` | `conditions.systemEvent` | a node, addon, server/wrapper update, backup or export event |
| alarm | `system-event` | `conditions.systemEvent` | one of the alarm panel's nine transitions |
| mixed | `system-event` | `conditions.systemEvent` | a STORED rule whose kinds span more than one family — read-only |

A `system-event` rule's kind is not fixed by its delivery alone: it is the
FAMILY its selected kinds belong to (`ruleKindOf` → `systemRuleKindOf` →
`systemEventFamilyOf`), never stored — see "System rules come in three
families" below ([D637](../decisions/adr-0637-a-system-rule-answers-one-family.md)).

The consequence editors kept getting wrong: an occupancy rule offered the whole
`device-event` condition surface, three fields of which the engine FAILS CLOSED
on for a count edge — `sensorKinds` (the edge carries no sensor kind),
`eventTypeTokens` (no event-emitter slice) and `source` (always `pipeline`). A
sound rule is worse: its subject carries no detection at all, so every class,
zone, label and geometry condition fails closed. It DOES carry a picture — a
photograph of its camera taken at the match (D165) — but never a crop of one,
which is why the kind carries two media flags and not one: `carriesMedia: true`,
`carriesSubjectCrop: false`. Only `system-event` is left in the list
`triggerCanCarryStill` keeps.

So condition visibility is `appliesTo` × `kind`: the served catalog stays the
authority on the trigger, and the kind subtracts what the sub-type cannot
satisfy. That table is ONE module — `packages/types/src/notification/rule-kinds.ts`
— and both editors import it. The admin UI's local copy was DELETED on
2026-08-19: the Module-Federation singleton constraint it was justified by was
never true for the admin UI, which is the federation HOST and bundles
`@dominevo/types` from the workspace at build time (the lag is real only for
addon widget remotes, which declare `import: false`). Its spec
(`packages/types/src/notification/__tests__/rule-kinds.spec.ts`) checks BOTH
directions against the real `NC_CONDITION_CATALOG` — including that a condition
newly offered for a sub-kind's delivery must be classified before it can ship.

A detection rule is NOT offered `audio` (D690): authoring it converted the rule
into a sound rule and listed every detection condition as what Save would drop —
the way a detection rule broke itself. `rule-kinds.ts` excludes it, the rule
class picker (`pickerForRuleClasses`) lists no audio kind, and the hub refuses a
detection rule naming one. `occupancy` is still offered on a sensor rule, where
authoring it converts the rule. In the VIEWER the kind is chosen first and
locked, and changing it means a new rule
([D631](../decisions/adr-0631-the-viewer-edits-a-rule-per-kind-on-its-own-route.md)).

**Changed 2026-10-01 (operator ruling): the admin's rule LIST was the one
surface still mixing `sensor` into `detection`.** `ruleMatchesSection` /
`ruleSectionOf` (`NcRuleSectionKey`) gained a `sensor` section —
`device-event` with no occupancy condition — between `detection` and `audio`,
matching the viewer's existing kind order (`NC_VIEWER_KIND_ORDER`) and giving
"New sensor rule" its own button and seed (`{ delivery: 'device-event',
conditions: {} }`) instead of silently landing inside "New detection rule".
Before this a doorbell rule had no type-first creation path on the admin at
all — only the viewer did (`KindPickerScreen`, `rule-kind-nav.ts`). System
family kinds are untouched: a system rule carries no Devices tab at all
(dropped by `ruleTabsFor`), so there is nothing for a section to narrow there.

**Which DEVICES a kind's picker offers is now capability-derived, not every
device** (operator ruling, 2026-10-01): `ruleDeviceCompatCapNames(kind)`
(`rule-kinds.ts`) names the caps a device needs — `detection` / `occupancy`
read the `detection-pipeline` cap, `sound` reads `audio-metrics`, `sensor`
reads `EVENTFUL_CAP_NAMES` (the identical table `EVENT_KIND_BY_CAP` turns a
device's bound caps into sensor event kinds with, in
`capabilities/sensor-event-kinds.ts`) and the system families are `null` (no
filter — a device-event rule's scope legitimately spans every device type).
The admin's Devices tab resolves the ids via
`deviceManager.listDeviceIdsByCaps` and narrows `actuatable` to
`compatible ∪ already-selected` — a stored, now-incompatible device is never
dropped from view (D49), and an unanswered read keeps showing every device
with a "Checking…" note rather than claiming none are compatible (D315). The
SAME table backs a save-time refusal (`device-compat-guard.ts`): `createRule`
/ `updateRule` reject an INCLUDE list naming an incompatible device, clearly
and by id; a STORED rule that predates this ruling (or was saved while the
capability read was unreachable) is never re-judged at load, and the read
itself fails OPEN — an unreachable `deviceManager` refuses nothing, because a
data-integrity check must never make the save path itself unavailable.

**Changed 2026-10-01, same day:** both gaps above closed. The `nc.createRule`
/ `nc.updateRule` rule-bridge route (`nc-actions.ts` — the path a
programmatic caller, and `NcActionDeps.listDeviceIdsByCaps`, uses) now calls
the SAME `guardRuleDeviceCompat` / `guardPatchDeviceCompat` the cap-provider
route does, wired to the identical `deviceManager.listDeviceIdsByCaps`
passthrough (`pipeline-analytics/index.ts`'s `buildNcActionHandlers`) — the
two save routes cannot drift on which devices a rule may be saved with.

And the viewer's own Devices section (`rule-device-source.ts`) now reads
`ruleDeviceCompatCapNames` too: `detection` / `occupancy` / `sound` fetch
their picker's list by capability (`DevicePickerSource: {kind: 'caps',
capNames, subject: 'camera'}`, over the SAME `useDeviceIdsByCaps` hook a
sensor rule's picker already used) instead of the plain camera-TYPE list —
so a camera with no `detection-pipeline` (or `audio-metrics`) binding is no
longer offered there either, D315-correct (pending → loading, not "no
devices"; failed → a notice, never a silent empty list). The `subject` field
on `DevicePickerSource`'s `'caps'` variant exists only to pick the right
"every …" / "unavailable" / "widens" WORDING independently of the fetch
mechanism — before it, `source.kind === 'caps'` alone decided the wording,
which was correct only while sensor was the sole `'caps'` consumer and broke
silently the moment a second kind of rule started fetching by caps too (a
camera-kind rule's picker would have read "every sensor" / "sensors
unavailable"). Built directly against the dominevo-server workspace SOURCE,
ahead of a publish (same pattern as the D690 `stateLabel` dictionary): a
plain `npm run ts-check` is red on exactly one line,
`rule-device-source.ts` importing `ruleDeviceCompatCapNames`, until
`@dominevo/types` publishes it and the viewer's pin is bumped.

**Fix round 1 (2026-10-01, review of the above).** Four corrections to the
guard, each pinned by a test that goes red without it:

- **An update judges only the ids it ADDS.** `guardPatchDeviceCompat` diffs
  the merged `conditions.devices` against the stored one; a device already on
  the rule is never re-judged. The capability answer is not stable —
  switching detection off on a camera removes its `detection-pipeline`
  binding (D62), and an agent camera's native caps are missing during the
  handshake — so re-judging made every rule naming that camera un-editable
  (thresholds, classes, zones) until the operator dropped it.
- **A sensor rule may be scoped to a camera.** The engine matches one (a
  per-camera row carries the camera's id; a linked set matches on
  `rowCameraIds`, D630 §6), so the compatible set is
  `ruleDeviceCompatCapQueries(kind)` (`rule-kinds.ts`): the eventful caps PLUS
  `NC_CAMERA_SCOPE_CAP_NAME` (`camera-streams`, a `defaultActive` wrapper on
  every Camera). Two queries, unioned, because `listDeviceIdsByCaps` takes at
  most 16 names and `EVENTFUL_CAP_NAMES` is exactly 16. The admin's Devices
  tab asks the same queries; the viewer's sensor picker still offers sensors
  only (its own `sensorRuleCapNames`).
- **Failing open is never silent.** Unwired, a read that throws, and an EMPTY
  answer (the registry not yet warm at boot — `getAllBindings` answers `[]`
  with a warning, which is not a measurement, D315/D393) all accept the save
  and log `nc rule saved WITHOUT the device-compatibility check — accepted
  unchecked` (warn, `reason: unwired | read-failed | answered-empty`, rule id,
  the unjudged ids), sampled per rule per 10 min. A booted spec
  (`device-compat-guard-wiring.spec.ts`) drives both save routes of the real
  addon, so dropping either `listDeviceIdsByCaps` wiring line goes red.
- **The admin says when it could not check** (`rule-devices-compat-failed`)
  instead of silently listing every device.

The sensor one-snapshot policy is now read EVERYWHERE a sensor rule's media
decides something, not only where the row is built: the linked-stills capture
gate, the "no owner — ships text-only" log gate and the clip-retention ask all
read `effectiveMediaPolicyForRule`. A sensor rule with a stored
`attach: 'none'` used to start no capture and then ask for a `keyFrame` from
an owner that never existed — text-only, contradicting the ruling — and its
stored gif/clip held ring history nobody would cut. The admin no longer hides
the Linked-cameras picker on such a rule.

### A command given to a device is a system event (`device-command`, D1022)

When the hub settles a vocabulary command (`device.command-settled`), the
`device-command` kind (family `device-events`) lets a rule speak about it. The
command is identified ONLY by its vocabulary action id (D983). Filters:
`commandActions` (action ids, and the ids of the commands only told by name,
`timedRun.runFor` and `timedRun.turnOnFor`; the hub refuses any other with
`unknown-command-action`, and reads a stored id of the retired "Run for" actions
as both of these, D1315), `commandOutcomes`
(`ok|failed`) and `commandActorKinds`
(`user|addon|action|scheduler|composition|node`). Template variables
`actionLabel`, `actorLabel`, `outcomeLabel`. The kind was held back from an old
viewer until viewer 1.0.728 (`NC_TEMPLATE_HELD_BACK_SYSTEM_EVENT_KINDS` is empty today).

### A system-event filter is scoped to its kind family

`conditions.systemEvent` carries four optional narrowing lists beside its
required `kinds` gate, and each one belongs to a FAMILY of kinds:

| filter | speaks about |
| --- | --- |
| `deviceIds` | `device-*`, `stream-*`, `detection-blind`, `motion-*`, `alarm-triggered` — NOT `export-completed` ([D637](../decisions/adr-0637-a-system-rule-answers-one-family.md): an export is the operator's own job, not a device's) |
| `deviceTypes` | `device-*`, `detection-blind`, `motion-*` — the kinds emitted for EVERY device type |
| `nodeIds` | `node-*`, `addon-crash-loop`, `alert-*` (when the alert names a node), and the four update kinds (an update is pinned to a node) |
| `packageNames` | the four update kinds |
| `excludeDeviceIds` | the `deviceIds` family — applied AFTER it, never fail-closed ([D636](../decisions/adr-0636-battery-alerts-are-authored-apart-and-an-unheard-raise-stays-pending.md)) |
| `consumableLowPercent` | `device-consumable-low` / `-normal` only — the rule's threshold ([D642](../decisions/adr-0642-a-consumable-is-judged-at-each-rules-threshold-and-tanks-notify.md)); unlike the lists, ABSENT is not "no narrowing" but the default, 15 |
| `consumableKeys` / `excludeConsumableKeys` | `device-consumable-low` / `-normal` only (planning#1135) — WHICH item of the device (`foodTank`, `sensor`; the key is read off the episode subject `consumable[@<threshold>]:<deviceId>:<key>`). Include fails closed on a subject with no readable key, exclude never does; absent or empty = every consumable. The state summary judges each item through the same engine call, so a scheduled digest lists only the selected consumables. An old hub strips both keys, so update the hub before saving such a rule |

`systemEventFilterApplies` (`packages/types/src/notification/system-event-filters.ts`)
is the ONLY statement of that table. The engine consults it, the admin editor
derives its filter-input visibility from it, and
`scripts/check-nc-system-filter-scope.ts` fails the build if the two disagree on
any (kind × filter) pair.

**Out of family ⇒ IGNORED, never fail-closed.** The engine used to apply all
four filters to every kind, and the operator's live rule paid for it: eleven
kinds selected, `deviceTypes: ['camera']` set — the only way to say "only my
cameras" about the two liveness kinds — and nine kinds silently undeliverable,
because only `device-online` / `device-offline` carry a device type. Four days
of history held 66 + 69 liveness rows and not one node, stream, update or
export event, through a window in which agents were restarted and addons were
updated. Nothing logged, and the editor kept rendering the rule as covering
eleven kinds.

Inside its family a filter still narrows, and still fails CLOSED when the
subject cannot produce the identity it tests — a device the mirror cannot name
is not evidence of a camera. That drop is legitimate and is therefore REPORTED:
`evaluateRule` returns `excludedBySystemEventFilter` naming the filter, and the
centre logs `system event excluded by a rule filter` at INFO, tagged with the
subject's numeric `deviceId` when it has one.

Since [D637](../decisions/adr-0637-a-system-rule-answers-one-family.md) split
the one editor into three family editors, the viewer's LIVE path is
`familyFilterVisibility` (`viewer/src/components/notifications/system-event-family.ts`):
the family's allowed set (`NC_SYSTEM_EVENT_FAMILY_FILTERS`) intersected with
`systemEventFilterAppliesToAnyKind` from `@dominevo/types` — no hand-rolled
predicate. The admin's twin is `systemEventFilterVisibilityFor` in
`notification-system-events.ts`.

## `node-decode-failed`: a node that decodes nothing ([D1207](../decisions/adr-1207-a-node-whose-decode-produces-no-frames-is-reported-and-excluded-never-masked-by-a-software-fallback.md), 2026-12-21)

An authorable, unpaired system kind in the `system` family (Nodes group). The
pipeline orchestrator emits `pipeline.node-decode-failed` once per episode, when
two distinct cameras on one node end a session `no-first-frame` and the node is
excluded from placement. The body names the node, the cameras, the decode
backend and the exclusion window; its subject is `node-decode:<nodeId>`, so it
never shares a dedup slot with `node-offline`. When the node is the only
usable runner it cannot be excluded and its cameras stay: the event carries
`couldNotExclude` and the body (`system.node-decode-failed.body-kept`) says so.
There is no recovery kind: the recovery is an `info` log on the orchestrator.

## System rules come in three families ([D637](../decisions/adr-0637-a-system-rule-answers-one-family.md), 2026-09-25)

A `system-event` rule's kind is not one thing — it splits by the FAMILY its
selected event kinds belong to, stated once in `NC_SYSTEM_EVENT_FAMILY`
(`packages/types/src/notification/system-event-families.ts`):

| family | kinds | filters it may carry |
| --- | --- | --- |
| `device-events` | device/stream liveness, the switch, battery, consumable and tank band crossings, `detection-blind`, `motion-noisy` / `motion-calm`, recording health, device attention, `package-llm-silent` / `package-llm-answered` (20 kinds) | `deviceIds`, `excludeDeviceIds`, `deviceTypes`, `consumableLowPercent`, `consumableKeys`, `excludeConsumableKeys` |
| `system` | nodes (incl. `node-restarting`), `addon-crash-loop`, addon/server/wrapper updates (incl. `node-updating`), `backup-completed`, `export-completed`, the three `alert-*` kinds (16 kinds) | `nodeIds`, `packageNames` |
| `alarm` | the panel's nine transitions (`NC_ALARM_SYSTEM_EVENT_KINDS`) | `deviceIds` (the camera whose rule set the alarm off) |

The four legacy `camera-*` kinds carry no family (`null`): parsed for an old
outbox row or an unmigrated rule, never produced, never offered.

**The kind is derived, never stored.** `ruleKindOf` → `systemRuleKindOf` →
`systemEventFamilyOf` reads the rule's kinds: one family when every kind
agrees, `mixed` when they span more than one, name a legacy kind, or the
condition is empty. `mixed` KEEPS FIRING — the engine reads `kinds` as a set
and has no notion of family — and stays listed, but is never edited
(`NcRuleKindSpec.editable: false` — a save that touched its kinds would flip
the family mid-edit). The hub accepts a save that leaves its conditions
unchanged; the admin can switch it off (the rule list's enable column,
`setRuleEnabled`); both
UIs can delete it. Neither UI offers a rename or retarget. The viewer draws it as a plain read-only line
(`MixedSystemEventSummary`) rather than a family editor.

**The hub refuses what the family forbids.** `rule-family-guard.ts` runs
`assertRuleFamily` on every create and `assertPatchKeepsFamily` on every
update, through both save paths — the cap-provider route and the rule bridge
(`guardRuleFamily` / `guardPatchFamily`) — naming the offending kind or filter,
and logs a refused save as `nc rule refused: outside one family` (WARN, with
who tried, the rule's delivery and kinds, and every problem in words). An
update is judged on the rule the patch WOULD produce, merged the way the store
merges it, and only when the patch actually CHANGES `delivery` or `conditions`
relative to what is stored: a save of a stored `mixed` rule that leaves its
conditions unchanged passes, because nothing about its family changed. The
admin's enable toggle is a separate method (`setRuleEnabled`) the guard does not
judge.
`scripts/check-nc-system-filter-scope.ts` asserts `NC_SYSTEM_EVENT_FAMILY_FILTERS`
equals the union of `systemEventFilterApplies` over each family's kinds, and
that the hub validator (`systemEventFamilyProblems`) refuses exactly what the
table forbids.

**Node and package filters are pickers, not free text.** Both editors read
`nodes.directory` — the cheap registry-plus-durable-history merge
(`toNodeDirectory`, `server/backend/src/core/agent/node-directory.ts`) — and
`addons.listPackages`, never `nodes.topology`, which walks the whole cluster
(32–51 s, D315). A stored node or package id missing from an ANSWERED,
COMPLETE directory (`complete: true`) is judged "removed"; missing from an
incomplete one, unknown rather than removed (D315) — the picker says it could
not vouch for the id. Every stored id stays a removable chip whatever the
verdict (D49). The admin and viewer copies of the judging helper
(`scope-pickers.helpers.ts`) are byte-identical;
`scripts/check-device-selection-in-sync.ts` pins it, alongside the
device-selection and picker-model pairs it already covered.

### A node announces its own restart ([D723](../decisions/adr-0723-a-node-announces-its-own-restart-and-a-stale-updating-is-dropped-once-the-update-landed.md), 2026-10-06)

`system.restarting` (hub: `AddonPackageService.restartServer`; agent:
`AgentRestartAnnouncer`, before the self-SIGTERM) becomes `node-restarting`
(a plain restart, group `nodes`) or `node-updating` (an update: node, package,
from → to; group `updates`). The split is `restartIsUpdate` in
`event-intake.ts`, the same predicate `server-updated` uses, so one marker is
never an update on one side and a restart on the other. The runner declares
the category in `NC_SYSTEM_EVENT_CATEGORIES`, or an agent's announcement is
filtered out (D718).

The viewer mirrors both kinds (1.0.667), so they are served in the template
catalog again.

#### An update is one message ([D1253](../decisions/adr-1253-an-update-is-one-message-and-its-facts-are-read-back.md), 2026-12-25)

`node-updating`, `server-updated`, `addon-updated` and the two
`*-update-available` server and addon kinds are not sent when heard:
`takenByRollout` (`system-events.ts`) hands them to `NcUpdateRollouts`
(`update-rollout.ts`), a durable ledger (records kind `update-rollouts`).

| Situation | What is sent |
| --- | --- |
| every node landed, the job over, `ROLLOUT_QUIET_MS` (5 min) without activity | one `server-updated`: the version, each node, the addons that landed |
| only addons landed | one `addon-updated` |
| a node returns on another version (`runningVersion` of `system.restart-completed`, or `getServerPackageStatus`) | `system.update-failed.*` at once |
| nothing confirms a node within `ROLLOUT_NODE_DEADLINE_MS` (12 min) | the same, `unconfirmed`; not repeated if the missed return was already announced |
| the cluster-update job failed at a node (read by RPC every 30 s) | the same, `stopped`, with the job's detail |
| the job failed at its backup or its addons, or outside its steps | the same, titled as that step and charged to no node; the final message repeats the detail |
| a version or addon became available | after the same 5 min, and only what no rollout installed |

**A read that fails decides nothing.** While the job cannot be read it may still be
driving a node, so the deadline of that node is `ROLLOUT_UNREAD_JOB_DEADLINE_MS`
(35 min, more than the 30 min a job gives a server). A job is read again after it
ended: a step older than what the node did since is ignored. While it reads as running
the rollout stays open, however long that takes; the 3 h bound (`ROLLOUT_MAX_MS`, from
the last activity) is for a job that can no longer be read.

**A failed node is read again** every `STANDING_FAILURE_READ_MS` (10 min) for as long as
its failure stands: one that arrives late on the version it was asked for, its landing
lost, is no longer reported. Only for `unconfirmed` and `other-version`: a node the job
stopped at may already run the version, so its failure ends on a landing or a later update.

**An available addon is checked on its node before it is said.** An addon that reaches an
agent with its server update announces no `addon.updated`, so `nodes.getNodeAddons` is
asked which versions the node has. What it already has is dropped, from the scheduled
summary too. The nodes of a settled rollout are asked as well, for an addon whose
availability was said long before the update.

- A node that does not answer (an error, a timeout, an empty list) decides nothing: its
  list stays held, no notification of its own is sent, and it is asked again every 5 min
  (`ADDONS_ASK_AGAIN_MS`) until it answers or is removed. Logged once per silence.
- A node that answers without one of the addons may still be loading it: that one waits,
  the others go at once. 3 h after it was heard (`ROLLOUT_MAX_MS`) it is said anyway, as an
  addon that is not loaded there.
- **A scheduled summary does not wait.** It lists what the system-state ledger holds open,
  so while the node is silent a summary rule does list the addon, as available.
- A newer list of the same node replaces a held one. In a grouped message each available
  addon names its node.

**A message is a row until the outbox has it.** What was decided to be said is stored
in the same ledger first; `update-rollout-sender.ts` offers it and it is forgotten
only when the outbox stored the rows. A stop, a throw or a refused write is offered
again, by the next process too, under the same event id, so it is one notification.
After a throw or a refusal it waits 90 s and does not run the rule's actions again; a
message still not stored after a day is given up, with an error in the log.

**A failure is worded by the catalogue.** The subject carries `failure`, also on a
final message that names one, and `buildEntries` then freezes no rule template: a
template written for "updated" would report a failed node as updated. The "did not come
back" message (`planned-update-return.ts`) carries it too, since it also reaches rules on
`server-updated`. On a success
`{{nodeName}}`, `{{nodeId}}` and `{{fromVersion}}` name every node, comma-joined.

**A summary-only rule** reports the failure in its summary: it is an open row of the
system-state ledger until the node is confirmed on a version it was asked for (for a
job step, until an update goes through). A node that did not come back counts too.

A success between 22:00 and 07:00 in the hub's zone (`quiet-night.ts`) has its
priority capped at 2, which every notifier delivers without a sound. A burst a rule
groups is capped when every message in it is. A failure is announced at once and is not
capped. The one exception is the final message at night: it is capped even when it names
a failed node or step, because that failure was already announced on its own. `alsoKinds` on the subject lets a rule that names only one of the
replaced kinds match the one message.

Logs: `update rollout: node joined`, `update rollout: node failed, announced now`,
`update rollout: the job stopped at a step, announced now`,
`update rollout settled`, `update available held`, `update available not announced`
(with the reason), `update message not stored yet, kept`, `update message given up`,
`the node did not say which addons it has: asked again until it does`,
`update available kept: the node does not list the addon`,
`update failure over: the node runs the version it was asked for`,
`update event ignored: it names no node or no package`.

**After a restart, device and recording states are a baseline.** The hub's mirror
marks an online nobody confirmed, over a stored offline, `presumed` on the
`device-status` slice; the centre drops it (`presumed-online`) and after 30 min
takes it as the baseline without a notification. `recording-episodes.ts` remembers
which cameras were announced as not recording: a stall the recorder cannot date
(`sinceStart`) is not said twice, and "recording again" needs an announced stall.

**A node that announced an update is told about, never silenced.**
`planned-update-window.ts` records the last `node-updating` / `node-restarting`
per node (RAM, from the event; a lost event behaves as before). A `node-offline`
within `PLANNED_UPDATE_OFFLINE_GRACE_MS` (10 min) of it skips the node hold-off:
`armNodeLiveness` in `system-events.ts` arms it with a zero delay and the body
`system.node-offline.body.agent.updating` ("is restarting for an update"), and
logs INFO `offline notified: restarting for an update`. The node's return then
takes the normal hold-off and the normal online wording, so every online has its
offline — also when the centre itself restarts in between, because the fresh
process seeds the hold-off from the liveness ledger (`offline`). An announcement
older than the window, or none, leaves the 60 s hold-off untouched.

**Three things can be updated, one event announces each.** The payload's `what`
(`PendingRestartMarkerPayload.what`, absent = the server closure) names the part
being replaced, and `packageName` its operator-facing name; a non-closure update
gets its own dedup slot (`node-updating:<node>:<what>:<version>`), so it never
swallows a closure update to the same version.

| `what` | Emitted when | Where |
| --- | --- | --- |
| (closure) | `applyServerUpdate` is about to restart the node | `AddonPackageService.restartServer`, `AgentRestartAnnouncer` |
| `desktop-shell` | the hub asked the Electron app to install its downloaded update (`installDesktopUpdate`, request file written) | `RootUpdateService.onDesktopInstallRequested`, wired in `ServerUpdateService` and `AgentUpdateService` |
| `container-image` | a node boots with a `DOMINEVO_PRODUCT_VERSION` different from the previous boot's (`<dataDir>/last-boot-product-version`); silent under the desktop shell | `announceProductVersionChange` from `PostBootService` (hub) and `AgentUpdateService.announceImageChangeIfAny` (agent) |

The container case is announced AFTER the swap, not before: the old container is
gone before the new process exists, so "about to update" cannot be known earlier.
A shell that quits to install on its own (`autoInstallOnAppQuit`) without the
hub's request is not announced. There is no "back online after update" for the
shell and the image: `server-updated` needs the restart marker only the closure
writes, so the return is the ordinary `node-online`.

## Template variables — declared once ([D629](../decisions/adr-0629-template-variables-are-declared-once.md), 2026-09-24)

Three places used to build a `{{var}}` map at render time — `buildTemplateVars`
(dispatcher.ts, ordinary rules), the timelapse delivery's own `templateVars`,
the summary/digest delivery's own `templateVars` — and every editor that
wanted a picker kept its own hand list of which names to offer, because
nothing declared the vocabulary. That drifted in both directions: the admin
digest editor's picker list (`SUMMARY_TEMPLATE_VARIABLES`,
`NotificationSummaryEditor.tsx`) offered `{{tiles}}`, which no producer ever
supplied, and
an operator's own template could type `{{scope}}` on a detection rule and get
the camera name back under a name the catalog reserves for occupancy.

`NC_TEMPLATE_VARS` (`packages/types/src/notification/template-vars.ts`) is now
the one declared catalog: one `NcTemplateVarDescriptor` per variable — name,
label, example, `group`, and the `family`/`field`/`kind` axes it applies to,
plus an optional `systemEventKinds` narrowing for system rows.
`templateVarsFor(ctx)` filters the catalog for one editor context
(`family`/`field`/`kind`/`delivery`/`systemEventKinds`); `isKnownTemplateVar(name,
ctx)` answers one name — pure functions over the catalog, no I/O, so the cap
provider, the `nc.*` bridge and both shipped editors read the same answer.
The list of names is deliberately not repeated here — read the catalog, it is
the only copy and would otherwise rot exactly like the hand lists it replaces.

Filtering rulings worth knowing, because they are not obvious from a var's
name alone: `subject` is never offered for kind `system` — a system row's
`{{subject}}` resolves to the event's DEDUP SLOT key (e.g. `battery:102`),
never a composed sentence. `packageName`/`count` are offered for
`addon-update-available`/`server-update-available` but not
`wrapper-update-available`, whose `textParams` carry neither. `node`/`nodeId`/
`nodes`/`list` are restricted to exactly the system-event kinds whose intake
handler actually fills them. `camera` is offered on a system rule only for the
kinds whose intake freezes a device — a node, backup or update row renders the
filler `'system'` (`NC_DEVICELESS_CAMERA_NAME`, dispatcher.ts
`notificationDeviceName`). `mode` is not offered on a disarm or a trigger. An
alarm a detection rule set off (the combined row) offers that rule's
`class`/`label`/`confidence`/`zones`/`zone`/`inZones` on `alarm-triggered`,
empty on a manual trigger.

New in this pass: `sounds`/`hitPercent`/`db` for `sound` rules, `eventType`
for `sensor` rules, `exportId` for `export-completed`, and the alarm's coverage
params (`rules`, `names`, `skippedNames`, `bypassedNames`, `devices`,
`seconds`) the arm/arming/refusal bodies already froze.

**A finished appliance cycle** (sensor kind `appliance-cycle`, transition
`cleared`) has its own default sentence in the text catalog:
`appliance.finished.title` («{{device}} ha terminato» [has finished]) and
`appliance.finished.body`, whose parts are separate keys —
`appliance.finished.duration` (« dopo {{duration}}» [after]) and
`appliance.finished.energy` (« e ha consumato {{energy}}» [and used]). The scalars
`{{duration}}` ("52 minuti", "1 h 12 min") and `{{energy}}` ("0,84 kWh") and the
fragments `{{afterDuration}}` / `{{usedEnergy}}` are declared for `sensor`
rules; a part whose fact is unknown (no recorded start, no power meter, a failed
read) is empty and its fragment vanishes, so the sentence never dangles. The
row freezes `subject.applianceCycle` at intake, and the dispatcher reads the
facts through ONE port (`resolveApplianceCycleFacts`,
`notification-center/appliance-cycle.ts`). The implementation reads the newest
`device-runs` record (D992) through `ctx.api`
(`notification-center/appliance-cycle-runs.ts`): a closed run gives duration and
energy; a run still open waits a bounded 3 s for its close, then falls back to
the open run's start (energy unknown). The default title is
sentence-cased; a rule's own template is rendered as written. `eventKind` and `db`
are implemented and declared. `{{time}}` renders hours and minutes in the
notification's OWN language via `ncClockText`
(`packages/addon-post-analysis/src/notification-center/clock-text.ts`,
`Intl.DateTimeFormat`, host time zone) — `it` "20:05", `en` "08:05 PM" — in all
three families (rule, timelapse, digest); it used to be the SERVER locale's
`HH:MM:SS` (`toLocaleTimeString()`) for rules and a host-24h `HH:MM` for
timelapse and digest. `{{from}}`/`{{to}}` keep the 24-hour form; a timelapse says them in the
zone of its rule (`hour-text.ts`), the host's when it has none. Two producer fixes changed what an
OPERATOR-WRITTEN template renders on rows that were already shipping:
`{{scope}}` no longer equals the camera name on non-occupancy kinds, and
`{{class}}` no longer renders the filler word `"event"` on a plain system
row — both now render empty there. No shipped (built-in) text used either
variable outside the kinds where it was genuine, so nothing shipped changed.

Parity is enforced, not assumed, in both directions:

- **Producer → catalog**: `template-var-parity.spec.ts`
  (`addon-post-analysis/src/notification-center/__tests__/`) runs each
  producer — `buildTemplateVars`, the exported `timelapseTemplateVars`,
  `summaryTemplateVars` — and asserts its output keys equal exactly what
  `templateVarsFor` declares: nothing supplied that isn't declared, nothing
  declared that isn't supplied. System rows are built by the REAL intake
  (37 samples through `incomingFromSystemEvent`, the battery/consumable band
  builders and `incomingFromAlarmTransition` with the real arm bodies), and
  every one of the 26 authorable system kinds must have a sample; `{{device}}`
  is fed the name `notificationDeviceName` derives. Two named carve-outs:
  `{{subject}}` on a system row (the dedup slot) and `{{deviceName}}` on
  `export-completed` (the in-flight-row rescue's id).
- **Shipped text → catalog**: `scripts/check-nc-text-catalog.ts` fails CI when
  a shipped title/body key (the six dispatcher prefixes:
  `detection.`/`package.`/`occupancy.`/`system.`/`timelapse.`/`summary.`)
  names an undeclared `{{var}}`, with a named carve-out for the
  `detection.subject*` fragments composed by `ncSubjectText` rather than the
  catalog.

An operator previews before saving: `notificationRules.getTemplateCatalog`
serves the catalog; `notificationRules.previewTemplate`
(`packages/addon-post-analysis/src/notification-center/template-preview.ts`)
renders a draft title/body against example values through the LIVE
`NcTextCatalog`, so the preview speaks the hub's current language and text
overrides — the same words a delivered notification would use — and lists any
`{{var}}` the template names that the context does not know. Both are
mirrored on the `nc.*` bridge (`nc.getTemplateCatalog`/`nc.previewTemplate`)
with the same auth as `getConditionCatalog`: protected (signed in), `view`
access. `previewTemplate` is a MUTATION on both, for transport only — a long
draft does not belong in a GET URL; it sends nothing.

`packages/addon-post-analysis` builds self-contained and INLINES
`@dominevo/types`, so the addon never lacks a schema it was built with and the
`nc.*` mirrors work on the addon deploy alone. The coupling is the hub's
cap-router INPUT validation, which uses the copy of `@dominevo/types` that
`@dominevo/server/system` inlines (`bundleTypesMainEntry`): install the
`@dominevo/server` release that carries the new shapes before a caller sends
them through `notificationRules.*` — the same coupling as D628.

**Adding a variable costs three things in one change**: a descriptor in
`NC_TEMPLATE_VARS`, the producer code that actually supplies it, and a
`template-var-parity.spec.ts` sample that exercises it — either guard fails
closed if one is missing.

## Device values in a rule's text ([D1025](../decisions/adr-1025-a-device-template-is-resolved-at-run-time-by-the-one-hub-renderer-for-the-caller-scope.md))

A rule's authored title and body may carry device templates
(`{{ states('sensor.x') }}`, D1021). `withDeviceTemplates` in the dispatcher
renders them through `device-manager.renderDeviceTemplates` BEFORE the `{{var}}`
pass, with the `{{var}}` placeholders set aside (`device-template-pass.ts`), so a
variable value is never template source. An unknown value prints `—` and the
reason is logged with `tags: { deviceId }`; a refused render sends the catalog
sentence and logs why.

### Which editors take a device value

| Editor (admin UI) | Text | Rendered by the hub as a device template |
| --- | --- | --- |
| Notification rule dialog | title, body | yes: `withDeviceTemplates` in the dispatcher |
| Summaries editor, Delivery tab | digest title, body | yes: the producer fills `{{var}}` first, keeping every value (camera name, the model's sentence) and every catalog sentence hidden with `escapeLiteralMarkup`, and enqueues the row with `payload.template`; the dispatcher renders only the operator's own markup, and its final `{{var}}` pass restores the hidden braces |
| Timelapses editor, Delivery tab | digest title, body | yes, same path as a summary |
| Summaries editor, Mosaic tab | caption burned onto the mosaic | no: `summaryCaptionText` is `{{var}}` substitution only |
| Timelapses editor, Delivery tab | caption on the preview frame | no: `timelapsePreviewText` is `{{var}}` substitution only |
| Texts tab (shipped-sentence catalog) | one sentence per key | no: the catalog is `{{var}}` substitution only (`text-catalog.ts`), so the field is a plain box with the variable chips (`TemplateField` with `deviceValues={false}`) |
| Summaries editor, "Your question" | the question given to the model | no: sent to the model as written |
| Build → Actions, scheduler points | free-text step arguments | yes: `resolveStepArgsWithTemplates` (see [device-model](device-model.md)) |

The `dominevo` MCP tool `configure_automation_save` vets every templated step argument
with `deviceManager.checkDeviceTemplates` before offering the save and prints the
hub's refusal with its reason.

## Emptying a field on update — `clear` ([D628](../decisions/adr-0628-an-editor-empties-a-rule-field-by-naming-it.md), 2026-09-24)

`updateRule` persists `{ ...existing, ...patch }`. That merge cannot tell "the
editor never touched this field" from "the editor emptied it and saved" —
both arrive as an omitted key, so a cleared template or target-user list used
to silently come back on the next open. `schedule` cannot even be patched to
"empty" at all: `NcScheduleSchema` requires `windows.min(1)`.

`NcRuleUpdateInputSchema` (`notification-rules.cap.ts`) therefore carries
`{ ruleId, patch, clear? }`, where `clear` is `NcRuleClearableKey[]` —
`NC_RULE_CLEARABLE_KEYS` names the eight fields a rule may lose this way:
`template`, `schedule`, `targetUsers`, `snoozeOptions`, `snoozeAllowGlobal`,
`actions`, `confirm`, `groupingSec`. It also lists the two RETIRED keys
(`waitForEnhancement`, `groupIdleSec`, `NC_RULE_RETIRED_CLEAR_KEYS`, D692): an older
editor still sends them, and the enum is closed, so removing them would fail every such
save with BAD_REQUEST. They are accepted and strip the stored key, nothing more; they go
one release after the viewer pin stops sending them.
`rule-store.ts#update` removes the named keys from the existing rule BEFORE
applying the patch, and refuses a key that is both set in `patch` and named
in `clear` — a contradiction, not an ordering question.

Each editor sends only the keys it authors, derived from its own
form-to-input builder rather than hand-listed twice: a key is cleared only
when that editor's assembled input has no value for it.

| editor | authored (clearable) keys | builder |
| --- | --- | --- |
| admin UI | `template`, `schedule`, `targetUsers`, `snoozeOptions`, `snoozeAllowGlobal`, `groupingSec`, `actions` | `buildRuleClears` (`notification-rules.helpers.ts`), over `buildRuleInput` |
| viewer (phone) | `template`, `schedule`, `snoozeOptions`, `snoozeAllowGlobal`, `groupingSec`, `confirm`; plus `targetUsers`, `actions` for a confirmed admin only | `ruleClearsFor` (`viewer/src/components/notifications/rule-editor.ts`), over `formToInput` |

In the admin UI `confirm` is not authored and is carried over unmodified via
`rulePreservedFields` (edit AND Duplicate; Duplicate is a
`createRule`, never `updateRule`, so it has no `clear` question to answer).
The viewer authors `confirm` since the parity work
([D631](../decisions/adr-0631-the-viewer-edits-a-rule-per-kind-on-its-own-route.md)).
It clears a key only when the form emptied it AND the stored value said
something — a disabled all-default `confirm`, or an empty list, is absent in
all but name, so an untouched save clears nothing. `groupingSec` is authored by
both editors (D692): each clears it when the operator turns grouping off (the viewer
once its D692 branch ships). Until the viewer pin is bumped, the viewer mirror
(`viewer/src/data/notification-center.ts`) may still carry the retired keys and lack
`groupingSec`; `scripts/check-nc-mirrors-in-sync.ts` allows exactly that and expires on
its own (`aheadOfViewer` / `retiredInViewer`).

Clearing `targetUsers` counts as ABSENT for the "at least one addressee"
check in `updateRule`'s cap provider (`notification-center/index.ts`) — the
same refusal an omitted `targetUsers` with no `targets` already got, so
clearing the only addressee off a rule is refused rather than silently
leaving it with nobody to notify. `nc-actions.ts`'s `nc.updateRule` forwards
`clear` straight through to the same `rule-store.ts#update`.

Both editors send `clear` only when it is non-empty, so a save that clears
nothing keeps the old wire shape. Against an older hub that predates this
field the patch still lands and `clear` has no effect: the generated cap
router validates `updateRule` input with `.loose()` and passes `clear`
through to a provider that never reads it, while the `nc.*` bridge (plain
`z.object`) strips it as an unknown key. Either way, emptying a field against
such a hub reverts to the pre-D628 behaviour rather than failing the save.

**A new clearable field must be added in both enum copies**, or an editor can
offer a control it cannot actually clear: `NC_RULE_CLEARABLE_KEYS` in
`packages/types/src/capabilities/notification-rules.cap.ts` and the
hand-mirrored `NcRuleClearableKeySchema` in
`viewer/src/data/notification-center.ts`. Nothing generates or guards this
mirror the way `scripts/check-viewer-condition-mirror.ts` guards the
condition catalog — see D628's Enforcement section.

Whether a rule's addressee policy should be richer than "targets plus
targetUsers, cleared like everything else" was raised and deliberately left
alone here — `nc.updateRule` adds no new addressee policy of its own; see
Plan D0.

### Two fields only an admin may author — enforced on the bridge ([D631](../decisions/adr-0631-the-viewer-edits-a-rule-per-kind-on-its-own-route.md))

`actions` runs cap methods on devices when the rule fires (a lock, a siren)
and `targetUsers` delivers to OTHER people's phones. Before the viewer parity
work (2026-09-24) the only thing keeping them off a non-admin's personal rule was the viewer's Zod
mirror stripping them; `nc.createRule` / `nc.updateRule` took them from any
caller. `assertAdminOnlyFields` (`nc-actions.ts`,
`NC_ADMIN_ONLY_RULE_FIELDS`) now refuses a non-admin that SETS, CHANGES or
CLEARS either one (`forbidden: '<field>' requires admin`). It refuses a
change, not an echo: a value deep-equal to the stored one passes (an empty
list counts as absent), because the viewer's editor sends the whole rule back
and an owner's rename of a rule an admin wired must not fail.

The addressee invariant ("at least one target or user") has ONE authority,
`assertRuleHasAddressee` / `assertPatchKeepsAddressee` in `nc-actions.ts`,
called by the bridge AND by the cap provider's `createRule` / `updateRule` in
`index.ts` — the bridge used to skip it, so a crafted `nc.updateRule` could
leave a rule that fires to nobody.

### `clear` on the timelapse and digest families — addon-local

`nc.upsertTimelapseRule` and `nc.upsertSummaryRule` MERGE a patch over the
stored rule too, and before the parity work only a `null` could remove
anything (`template`; `filters` and `ai` on a digest). Both now take a
`clear` beside the patch:

| family | clearable keys | list |
| --- | --- | --- |
| timelapse | `template`, `previewText`, `reportClasses`, `denseCadenceSec`, `minDwellSec` | `TIMELAPSE_RULE_CLEARABLE_KEYS` (`timelapse/timelapse-rule-clear.ts`) |
| digest | `captionText` | `SUMMARY_RULE_CLEARABLE_KEYS` (`summary/summary-rule-clear.ts`) |

Same semantics as the rule store: the store refuses a key both set and
cleared (and writes nothing); a create with a non-empty `clear` is refused;
the timelapse store accepts `template: null` together with a clear of
`template`, since both mean "remove". A cleared `denseCadenceSec` no longer
constrains `cadenceSec`. The digest list holds only the key `null` cannot
remove, on purpose: an OLDER addon understands `null`, while Zod silently
strips a `clear` it does not know.

The lists are ADDON-LOCAL — neither family rides a cap method — so they cost
no `@dominevo/types` release, and the viewer mirrors them by hand
(`NcTimelapseRuleClearableKeySchema`, `NcSummaryRuleClearableKeySchema` in
`viewer/src/data/notification-center.ts`). The consequence is a deploy
order: `addon-post-analysis` must be live before a viewer that sends
`clear`, or an emptied field silently comes back on that hub.

## Testing one rule for real — `nc.testRule`

`nc.injectTestEvent` asks the operator to describe an event. `nc.testRule` asks
the RULE: the server plans the synthetic subject from the rule's own conditions
(`rule-test-plan.ts`) and hands it to the same injection, so there is no second
matcher, no second delivery leg and no branch anywhere downstream.

Server-side, and not in the client, for two kinds that cannot be planned
elsewhere: `matchesAudio` compares the window's spec fields to the rule's for
EQUALITY, so a window built from anything but the rule's own condition fails
closed; and a system subject carries the catalog KEYS the intake freezes, so
client-side prose would test the client's prose rather than the hub's texts.

It bypasses the cooldown and the per-camera mute — the operator pressed a
button and must receive the notification, not a report that a window from ten
minutes ago swallowed it — and CONSUMES neither, so the next real fire is
unaffected. It never runs `onTrigger`: those sequences unlock doors.

The delivered notification is marked `[TEST]` in the BODY, through the
`test.prefix` catalog key (so it translates and is re-wordable). The title is
left alone: it is what a lock screen truncates to, and the rule's own words
have to survive there. The marker is driven by `NcOutboxPayload.synthetic`,
which the outbox has frozen since the tester shipped.

Conditions the plan reports rather than fakes: `deviceState` reads a REAL
device, `deviceReading` reads a REAL number, and a `customZones` polygon needs
a box the plan places but cannot guarantee. For `deviceReading` the action reads
the gate ONCE, fresh (`NcDeviceReadingCache.readFresh`), and the note says
whether it currently passes, fails (a real notice would not fire now) or is
unknown — a read that failed, threw or is stale is `unknown`, never `false`
(D393). A test that passes where production fails is the one outcome a tester
must never produce.

A `sensorDwell` rule is tested as the notice the dwell engine sends for a fired
episode, minus the wait: the plan hands the injection the rule's state and its
`afterSec` as the held time, and `buildDwellFact` (`sensor-dwell-fact.ts`, the
same builder the dwell watch uses) freezes the `sensorDwell` fact on the
subject. The dispatcher then words it exactly as it words a real one ("still
open", the dwell variables). Nothing touches the dwell ledger or an episode, so
a real later notice is never suppressed; the plan carries no plain sensor edge,
because a live dwell subject has none.

The phone offers both tests to a confirmed admin only — the dry-run
(`notificationRules.testRule`) under a rule's Conditions, Test now
(`nc.testRule`, after a confirm) on a saved rule's summary — and both methods
are `auth: 'admin'` on the hub, so hiding the buttons is not the guard
([D631](../decisions/adr-0631-the-viewer-edits-a-rule-per-kind-on-its-own-route.md)).
The dry-run sends the draft through the same conversion a save uses
(`ruleDryRunInput`), so it tests what Save would store.

## Testing a phone with media — the test push and `produceTestMedia`

`personalDeviceApp.sendSelfTestPush` (the owner, from the viewer's Notifications
tab) and the admin `sendTestPush` take `mediaKinds` (`image`, `gif`, `video`,
`live`) and `cameraDeviceId`. Absent or empty kinds is the text-only test it
always was: the answer has no `media` key and nothing is asked of the
notification centre. With a kind, the camera is required (refused by the input
schema otherwise).

The phone push carries an attachment only as a link (`IMAGE:<url>` in the sealed
plaintext, `push/push-payload.ts`), so the media is not made in
the `provider-personal-devices` builtin. It asks the centre through
`notificationRules.produceTestMedia({ cameraDeviceId, kinds, audienceUserId? })`
(`notification-center/test-media.ts`) and gets links back. No bytes cross the
two addons.

There is no detection event behind a test, so `produceTestMedia` asks the
producers a rule delivery ends on, for "this camera, now":

| kind | source | when it is refused |
| --- | --- | --- |
| `image` | a forced `snapshot.getSnapshot` | `no-snapshot` |
| `gif`, `video` | ONE cut of the broker's clip ring (4 s before now, 2 s after), shared by both | `no-clip-ring` when no rule asks that camera's ring to retain footage, `clip-empty` when the cut came back without the kind |
| `live` | nothing yet | always `not-supported`, until a live-page producer is added to the `PRODUCERS` table |

The bytes are published on the artifact plane (the scratch shelf, not the
viewer's gallery) and only the signed link is returned; a hub with no public
address answers `no-public-url`. A throw is `render-failed`. A cut waits for its
post-roll and the render, so a call with a gif or a video takes 5 to 15 s.

**Who may see the camera.** The self test names its caller as
`audienceUserId` (an admin owner is not named). The centre then answers with
`userMayBeToldAbout` (`device-access.ts`), the same function a rule's
`targetUsers` fan-out uses: an owned camera is the owner's and its grantees',
an unowned one follows `auth.usersWhoSeeDevice`, and an unreadable answer fails
closed. A user outside it gets `no-access` for every kind and nothing is
produced. The admin `sendTestPush` names no audience.

**One at a time.** The centre runs one media test per user it is for, and one
per camera for an ask with no audience. A second ask while the first is still
cutting is refused `busy` for every kind; the push it belongs to still goes out
as text.

**A refused kind never stops the push.** The push goes out with the kinds that
worked, and with the text alone when none did. `media[]` in the answer lists
every requested kind as `attached`, or `refused` with its reason (a refusal
always has one). The centre logs each refusal once, with the camera's
`deviceId` tag (`test media refused`): at info for the ones a caller can expect
(`no-access`, `not-supported`, `busy`), as a warning otherwise. The sender logs
one summary line per push with the phone's tag (`test push media: 1 of 3 kinds
on the push`, the refusals in `meta.refused`), at the same two levels.
`producer-unavailable` means nothing could be asked or checked: the centre did
not answer (for example an older `addon-post-analysis`), or it has no device
directory to check the camera against. Two reasons belong to the sender alone:
`trimmed` (the links were made, then left out because the sealed push must fit
the relay's 3900 bytes, where the shrink drops every attachment at once), and
`not-sent` (the push itself did not go out, see `status`).

## The phone as a target — `dominevo-app` ([D1162](../decisions/adr-1162-a-registered-phone-is-a-derived-notification-target-and-its-owner-sends.md))

Every phone with a push registration is a notification target of the kind `dominevo-app`, served by
the `provider-personal-devices` builtin (the addon that holds the send credential also sends). The
target is **derived, never stored**: `integration-instances` computes one instance per registration
on every read (id `dominevo-app-<deviceId>`, name = the device name, `ownerUserId` = the device
owner), so `unregisterPush` and the device removal hook, which already delete the registration,
remove the target with it, and nothing can disagree. A registration in state `lost` stays listed; a
send to it answers `success: false` with `push-lost: <reason>`.

- It is read like any other target (`listNotificationTargets`), user-scoped: a user sees and
  addresses only their own phones, an admin sees all. A rule's `targetUsers` therefore reaches the
  owner's phone with no setup.
- Create, update, delete and enable/disable are refused ("managed by the device's push
  registration"); silencing one phone is the rule's per-target opt-out or a snooze.
- The kind carries up to **8 media**: `attachments.mediaTypes: ['image', 'gif', 'video', 'audio',
  'live-grant']`, `max: 8` (`APP_KIND_CAPS` in `app-target-kind.ts`). The sealed relay payload
  carries **ids and codes, no links** (planning#1285): media as `<TYPE>:artifact:<id>`, the live view
  as `live/<dlv>`, a rule button as `{t:'RULE', c:<code>}`, the full content of a trimmed push as
  `more = push/delivery/<dlv>`, where `<dlv>` is the delivery's opaque reference (below). The phone resolves them with its
  own device credential (`deviceExtension` routes of post-analysis and personal-devices); the
  delivery index (24 h, persisted as the `delivery-index` records kind and re-read at boot) says whose each delivery is, and a
  miss is a typed refusal (`unknown`, `expired`, `not-owner`) logged with the device.
- **A delivery is named by ONE opaque reference** (planning#1404, [D1208](../decisions/adr-1208-a-notification-hands-out-only-opaque-references-the-hub-artifact-store-is-the-only-media-home.md)).
  At registration the delivery index mints `dlv_` + 22 base64url characters (128 random bits), persists it with the
  delivery row (the `delivery-index` records kind) and answers by map, never by scan; a row without one is skipped at
  boot. The push payload's `n` and the signed typed-action token's `n` are that reference (the own-history `ref` too,
  below). The hub paths are
  `live/<dlv>`, `controls/<dlv>`, `action/<dlv>/<code>` and `push/delivery/<dlv>`: the camera is read out of the
  record, never spelled in a path, and every character is within the extension's segment set
  (`A-Za-z0-9-_`), so there is no escaping, no alias and no length budget to manage. The extension fetches
  `<registered https endpoint>/addon/<addon>/` + the path with `Authorization: Bearer <device-extension
  credential>` (ADR 1186); a token without the scope is `401 {reason:'scope'}`. The reference is a lookup key,
  not a credential: another person's reference answers `404 unknown` (the log says `not-owner`), and an old form
  (`live/<camera>/<id>`, a bare internal delivery id, an `~h` alias) answers `404 unknown` with no translation.
  A reference that resolves to nothing is logged with the camera when the record still names it. A typed action
  pressed after the index forgot the delivery (24 h) is refused `expired` (a reference the index never held, and an
  internal delivery id, are `unknown-notification`); the ledger's `metadata.deliveryId` stays hub-internal and is never
  handed to a phone.
  **Own history** (`notification-own-history`, D1222): a person's notification INBOX, one durable row per (person, notification)
  in the `inbox` record kind (the outbox stays the only truth for delivery). A row is written when an outbox row is really
  sent (`isReallySent`: `sent`, rendered words, not folded, not replaced) for each person its target reaches (an app target's
  owner, or every owner of a member of a notifier group), by `NcOutbox.onSent` and by the boot reconcile (`inbox-sync.ts`,
  watermark in the `meta` kind; the first start backfills the kept rows as READ). Two devices of one person are ONE row; a
  row reaching a person both ways keeps the group; media and sources are unioned and read state is never reset by a later
  delivery. Deleting leaves a tombstone (`inbox-tombstones`) so a reconcile never brings the row back. External group posts
  (`notificationGroups.history`) are pulled on read and at boot, idempotent by post id. A row's `id` is a keyed digest of
  `<ruleId>:<dedupRef>` (`own_` + 22 base64url, HMAC with the install secret kept in the addon's state): the same forever,
  the client keys on it, and an id that is not the caller's is "not found". `ref` (the `dlv_` reference) is recomputed from
  the row's sources while the index holds the delivery (24 h); `thumbnail` and `media` (`artifact:<id>`) are kept on the row.
  Methods: `getOwnHistory` (filters `groupId`, `unread`, `withMedia`, `critical`, `search` over title and body, `since`/`until`,
  `order`; all applied before the page is cut; `nextCursor` is a position in (fire time, id) valid only for the filters
  and order it was issued for), `getOwnUnread` (total and per group the person is in), `markOwnRead` (ids, one group,
  or all), `deleteOwn`, `getOwnEntry` (by id or `dlv_` ref), `getOwnTrackTexts` (`deviceId` + 1..200 `trackIds`: the caller's own newest
  title and body per track, for the viewer timeline; two keyed reads through a pointer in `inbox-refs`, an absent track is simply missing). A read that fails throws: an unread count is never a guessed 0.
  There is no subtitle. Retention: 35 days and the newest 5000 per person, a removed person's rows go, a removed camera's rows
  follow the device-removal hook. Reads go through eight declared indexes (`userId` ... `createdAt`), proved by `EXPLAIN` in
  `person-inbox.sqlite.spec.ts`. `live/`, `controls/` and `action/` take `ref`.
  **In the Notifications app** (planning#1600) an entry that was shown is marked read (`inbox-read-on-view.ts`): what stays in
  view for 800 ms without a break while the person scrolls is collected and sent in one `markOwnRead` a second after the last
  movement; opening the list marks nothing. The model measures that time itself, per row and the same way on the web and on a
  phone: the list's own `minimumViewTime` reports rows that a fast scroll only carried across the screen. A list shorter than the screen cannot be scrolled, so there an entry counts after two uninterrupted
  seconds in view. Nothing is sent while the person selects, an entry they set to unread stays unread for that visit, and
  what is collected goes at once when the list closes, its filters change or the app leaves the screen. A refused batch is
  rolled back without a message and goes with the next movement. A list or a count asked while a mark is on its way may be
  answered with what the hub knew before it, in either order (`inbox-marks.ts`): the page is corrected with the marks that
  crossed it and leaves out the entries of a delete that did (one the hub then refuses has the list read again), and a crossed count is not used but asked again once nothing is on its way. A group's face is its look image, read from the artifact
  route; the look of a house group, whose instance row a member is not served, comes from the `face` in
  `personalDeviceApp.listMyGroups` of one of their own phones, and a group on none of them has no known look.
  The list has named views (`inbox-layout.ts`, remembered per person on the device): timeline, the time and a dot on
  the line of the day beside a card (`InboxMoment.tsx`); compact, one row per entry in a block per day; and expanded, a
  card with the entry's files over its full width (`AttachmentStage.tsx`). All three are rows of the one list. That card asks
  `nc.getArtifact` only for the file it shows, keeps one size for all of them, and plays a clip or a sound on a tap:
  one player in the whole list, stopped when its card leaves the screen, a page opens or the app is left.
  `scripts/check-no-internal-id-paths.ts` keeps the spelling helpers out and an internal id out of these paths.
  The list is asked again on a pull and when the person returns after a minute or more (`use-refresh-on-return.ts`);
  the app declares no refresh action, because the viewer's own menu has Reload.
  **A group in that app** (planning#1600). `group-rows.ts` reads the person's own groups and writes them through
  `notificationGroups.*Own`; only for an administrator it also asks `integrationInstances`, for the house groups. A new group starts from the hub's look catalogue (`notificationGroups.presets`,
  `GroupPresets.tsx`). Its picture hangs on a group id, so a picture chosen in the form waits: `NewGroupPage.tsx` creates the
  group once, then `GroupImagePage.tsx` brings the picture over, once a choice being made is made (the viewer's `useKitFileUpload` with a `requestImageUpload`
  ticket, or `importImageUrl`), and a failure there leaves the group and offers a retry.
  A page of the Groups tab closes only itself: a delete, a create or a write answered after it was left reads the list again
  and leaves what is open now.
  Leaving that page stops the transfer; an import the hub has begun ends as a staged artifact that no `setImage` follows. A
  picked file is released when it is forgotten, replaced or its page closes, and one over the hub's 5 MB is refused at the pick. `group-image-crop.ts` holds the crop
  in the hub's terms; a template's own picture is cut in the middle without asking. "Send from outside"
  (`GroupOutside.tsx`, for who manages the group) learns WHETHER there is a code from `hasMagicCode`
  on the group's row (derived on read by `withGroupLook`, never stored, served to the owner and administrators
  alone; absent on an older hub, where the tap tells), calls `revealMagicCode` only when the person shows or copies it, and draws every example with a mask: the real code is in the copied text alone.
- **What a watch needs before it opens anything** (planning#1282). The sealed payload also carries
  `media: [{t, bytes}]` (one entry per downloadable media, in `att` order; `t` is the `att` prefix
  `IMAGE`/`GIF`/`VIDEO`/`AUDIO`, `bytes` the size known at delivery time or `null`, never 0, so a
  clip too big to fetch is greyed out without fetching it), `sentAt` (epoch ms the hub sent it),
  `ttl` (seconds it stays relevant: the push TTL table of its kind), `kind` (the rule's event kind,
  else the notification category, else absent) and `asleep` (the camera's `battery.sleeping`, read
  with a 1.5 s bound; absent when unknown, for a notification with no camera, and for a camera
  without a battery cap). The size comes from the bytes the notification centre held when it named
  the media by delivery id (`Attachment.sizeBytes`); a link it never held stays `null`. Under the
  4 KB budget the shrink gives up, in order: the open target, an alarm button's `alarm.device`, then
  its whole `alarm` (none of the three costs the phone a button or a picture, so the push does not
  count as trimmed), the other alarm modes offered beside Disarm or Arm anyway, media (tail first), every attachment, buttons (Disarm outlives every other one, Delete included), body
  text, the tap URL, the face look, then `sentAt`/`ttl`/`kind`/`asleep`, and the `media` list
  **last** (`shrinkingSteps`); the full payload is still parked behind `more`. `content` (the path of the
  drawing) and `rep: 1` beside it (the body only repeats that drawing: "Closed, then opened") leave together,
  in the very last step.
  `GET /addon/artifacts/a/<artifact id>` (the one artifact read route, [artifacts.md](artifacts.md)) takes `?w=<px>` on a `still` or `gif`: a copy no wider than
  `w`, snapped UP to the ladder 64, 96, 128, 160, 192, 256, 320, 480, 640, 960, 1280 (so a 200 ask
  is the 256 copy; aspect kept, EXIF orientation applied first, never upscaled, a GIF stays
  animated), `400 invalid-width` for anything but a positive integer, ignored on a clip or audio.
  The derived copy is cached per (artifact, ladder width), the "already narrow enough" outcome
  included; identical concurrent asks share one resize and at most two resizes run at once (the
  rest wait). A resize that fails serves the original and logs it. The response carries no width
  header: read the picture's own size. `HEAD` answers the same headers with `content-length` and no body
  (an unresized one is the stored file's size, read without opening the file).
- Delete and edit are not offered for a phone (`allows: {edit: false, delete: false}` on the
  instance) and the provider refuses them anyway.
- A phone that is also a Home Assistant or Zentik target gets one notification per target; a rule
  that must reach it once names one of them.

### An Android phone gets calls and nothing else ([D1337](../decisions/adr-1337-an-android-phone-registers-for-doorbell-calls-only-proved-by-key-attestation.md))

`registerPush` with `platform: 'android'` (absent = `ios`) takes no APNs token, iPhone call token,
watch or widget push; `callPush: true` says the relay holds the phone's call token, and the hub
never takes the token itself. The answer carries `callsOnly: true` and the device credential, so
`call-live/<callId>` works. `updatePush` takes `callPush` and refuses a field of the other platform
(`personal-device.push-platform-mismatch`).

Such a registration is NOT a `dominevo-app` target. An alert or test push is refused
(`refused: calls-only`, before the test rate limit counts it), a widget reload is `dropped: calls-only`, a walkie wake is skipped and
logged `calls-only`. `personalDeviceApp.listMine` and the doorbell list's candidates say
`callsOnly: true`, and the doorbell's device page names them above the list.

The ring and its cancel leave through the same relay send as an iPhone's, in the order they were
asked for. The hub sends each once; the relay's answers are named drops (`calls-only`,
`fcm-unavailable`, `fcm-failed`), and only `410` with `tokenKind: voip` forgets the call token
(`callPush`). Nothing here has been proved on a phone.

## Reloading a phone's widgets — `WidgetWatch` ([D1209](../decisions/adr-1209-a-phones-widgets-are-reloaded-by-what-the-phone-itself-read-on-discrete-facts-within-a-ration.md), planning#1443)

A phone's home-screen widgets refresh on a system timeline; the hub can also tell them to reload
with a silent `widgets` push. The push carries no data and reloads every push-enabled widget of the
app, and the system budgets it, so the hub sends it rarely and only for a change a person would see.

- **What a phone shows is learned from its own reads.** `device-tiles` hands each `getTiles` and
  `readValues` answer of a device credential (`caller.deviceBinding`) to `WidgetWatch`
  (`server/backend/src/device-tiles/widget-watch/`): per phone, in memory, the devices read and a
  fingerprint of what was served (256 entries per phone, 24 hours since the last read; lost on a
  restart and rebuilt by the next timeline).
- **A change is a discrete fact.** After a `DeviceStateChanged` of a shown device and a 2 s settle,
  the watch re-reads the phone's entries as the SAME caller and compares fingerprints: tile state, the
  offered primary action, whether it is gated, a mode's current value, whether something runs, a word
  or flag of a value read. Numbers and rendered text never count. Same: nothing is sent, which also
  covers the phone's own tap (its reload already read the new state). A failed re-read is not a change.
  A tile first recorded absent or failed has an unknown baseline: its first good read sets it and
  sends nothing. A device whose re-reads find nothing new is read less often for that phone (the
  delay doubles from 2 s to 30 s, a found change resets it); an event is delayed, never lost.
- **Each phone has a ration.** A bucket of 10, one push back every 10 minutes, at least 20 s between
  two. When it is empty one trailing push is kept and re-checked right before it goes.
  A phone also keeps a share per device (3, one back every 30 minutes): a push needs the phone's
  ration AND one stale device with share left, so a device that changes every few minutes spends
  its own share, not the ration a light needs. Only devices with share left are charged; the others
  ride along free, and the last state of a device out of share is delayed, never dropped. A push that
  did not leave gives the shares back (the phone's own token stays spent, so a failing phone is bounded).
- **A push that did not leave is retried, not forgotten.** The baseline moves only once the send
  succeeded; after a relay failure, rate limit, disabled relay, refusal or a thrown call the phone
  stays stale against its old baseline (token spent) and the one trailing timer retries it. A phone
  that cannot take a reload at all (no registration, push lost, no widget push or token, no
  transport) is evicted from the watch at debug level; its next tile read adds it back.
- **The send** is `personal-device-app.reloadWidgets({ deviceId })`, server-internal (not mounted on
  the router), implemented by `WidgetReloadSender`: the relay's `pushType: 'widgets'`, body
  `{ aps: { 'content-changed': true } }`, to a registration that declared `widgetPush` (set through
  `registerPush` / `updatePush`). A 410 with `tokenKind: widgets` or a 422 `no-widget-token` clears
  that flag only; the alert and call tokens are untouched. A relay that answers 400 (it does not know
  the type) is logged once per hub run and the flag stays.
- **Every push is logged** with the phone's `deviceId` and the devices that changed
  (`widget reload push requested`); every refusal by name (`widget reload push dropped: <reason>`).

## The push face — `bid` / `bn` / `bi` / `bc` ([D1195](../decisions/adr-1195-an-external-sender-posts-to-a-notifier-group-and-the-bucket-it-replaces-goes-away.md))

The notification bucket (D1174) is deleted: a group is the one audience a sender posts to, and the
category ids the phones already file and mute under are kept as `CATEGORY_FACE_IDS`. A one-shot purge at
personal-devices boot removes the old `notification-bucket*` records and the `bucket-assets/` directory
(it refuses to delete from a kind it could not read).

- The sealed push carries a face: `bid` (the group's or category's id), `bn` (its name), `bi`
  (`artifact:<id>` for a group image, `glyph:<name>` otherwise; the old `asset:` form is gone), `bc`
  (`#RRGGBB`). `thread-id` is `bid`; with no face it is the caller's tag, then the camera the push is
  about (`device-<id>`), then the phone.
- The phone's test push names a `groupId` (`personalDeviceApp.sendSelfTestPush`): an administrator may
  test any group, anyone else only a group their phone is a member of (`group-not-found` otherwise).
- **A push expires (planning#1242 R0).** `push/push-ttl.ts` holds the one TTL table: alarm 30 min,
  detection/audio/occupancy 5 min, device event (doorbell press) 120 s, anything else 15 min. The
  relay request carries `expiration` (`apns-expiration`, UTC epoch seconds) and, when the push names
  a rule and a camera (`metadata.ruleId`, `deviceId`), `collapseId` (`apns-collapse-id`,
  `<rule>:<camera>` for an alarm or device event, where the latest state wins; `<rule>:<camera>:<event or
  track id>` for a detection, so two people stay two banners; none without that id; hashed over 64 bytes). The sealed plaintext carries `exp`, the same epoch
  seconds: the phone's notification service and content extensions drop a push whose `exp` is past
  (show it as missed, never as a fresh alert). A relay without R0 ignores `expiration` on an alert
  push and answers a bare 400 to `collapseId`; the hub then resends without it and, when that send succeeds, remembers for an hour (logged once per relay). The
  wire vector both sides test is `__tests__/fixtures/relay-ttl-vector.json`.

## Where the phone's open button goes — `open` ([D1220](../decisions/adr-1220-the-phones-open-button-goes-where-the-hub-says-an-app-and-a-target-chosen-by-one-function.md), planning#1441)

The sealed push carries `open: {app, target, icon?} | {url, icon?}` at the top level, beside `tap` (which
stays, older apps read it). `decideOpenTarget` (`@dominevo/types`) is the one decision; the dispatcher
and the external group post call it.

| Notification | `open` |
| --- | --- |
| A rule-authored or sender-supplied click URL | `{url, icon: 'external-link'}` (wins over everything) |
| A detection (a device with a camera id) | `{app: 'viewer', target: 'camera:<deviceId>@<epochMs>', icon: 'camera'}` |
| A media library item | `{app: 'media', target: 'item:<itemId>', icon: 'film'}`, given by the media library in its raise |
| A calendar reminder or digest | `{app: 'calendar', target: 'day:<date>' or 'event:<id>', icon: 'calendar-days'}`, given by the calendars builtin in its raise |
| A system event | `{url: <admin page>, icon: 'settings'}` |
| A notification named by its `dlv_` delivery reference | `{app: 'notifications', target: 'delivery:<dlv_ref>', icon: 'bell'}` (an external group post: each app member's push carries a reference of its own, saved on the post before the push and credited to that owner's inbox row) |
| An external group post with no link | none: the app does what `tap` does |

`app` is the `apps.listApps` id; an app declares `acceptsTargets` only for kinds it parses (`viewer` `camera`, `calendar` `day`/`event`/`weather`, `media` `item`; `notifications` none yet). `open` is the first thing the relay budget gives up (a `no-open` step before any media, button, Delete or body is cut; it costs the phone nothing visible, so the push is not marked trimmed), and it reaches only the personal app's kind, and only where the target carries a link. `{url}` is http(s) only: any other scheme gives no `open` and `tap` is unchanged. The destination is the primary camera, as `tap` is today: summary, timelapse and digest deliveries carry `tap` only.

## What a rule is doing right now — `nc.getRuleStatus`

A discriminated union per kind, everything DERIVED and nothing stored — a
persisted status would be a second copy of the watcher's state and would lie the
first time a render failed.

- **occupancy** joins two substrates that must not erase each other: the probe
  (`probeOccupancyNow`, the same one the dry-run uses) answers the count from
  the live ZoneAnalytics snapshot, and the watcher's CONFIRMED row answers
  "since when". A camera with no snapshot still reports how long the condition
  has held. The join is on the threshold the condition KEYS on, so a `>= 5` rule
  never reports a `>= 2` rule's history.
- **timelapse** reports per-camera last generation plus the artefact while the
  shelf still holds it, a render IN FLIGHT (the scheduler tracks `produce()` in
  a bounded map — a 30-minute ffmpeg was otherwise indistinguishable from "never
  produced"), and the next window OPENING via a forward `isScheduleActive` scan
  (`findNextWindowOpen`). Note `endMinute` is EXCLUSIVE: a 00:00→23:59 window is
  inactive for one minute a day and genuinely reopens.
- **dwell** (a `sensorDwell` rule, planning#1145) lists one entry per watched
  sensor: `unknown | idle | holding | owed | notified`, with the deadlines and, for
  `owed`, `blockedBy` (`gate-false | gate-unreadable | sensor-unreadable |
  next-pass`, taken from the engine's own `gateSkipLogged`, so the shown reason is
  the decision it actually made). It is a **pure in-memory read** (D49):
  `NcSensorDwellWatch.statusSnapshot` and `buildDwellStatus` never call a slice
  read, `readGate` or the ledger, so opening the editor cannot move the dry clock.
  The gate verdict comes from the engine's caches (`NcDeviceReadingCache.peek`,
  `stateGateVerdict`), up to one 30 s tick old. Unknown is never idle, false or
  empty (D393, D315): a failed read with no episode is `unknown/read-failed`, a
  cold gate cache is `verdict: null`, and a disabled rule, a node that does not
  evaluate, an unhydrated ledger or unloaded rules answer `sensors: null` with a
  `reason`. A rule that names its devices lists them all; an unscoped one lists
  only sensors with an open episode. The list is capped at 20 (`truncated`).
  The admin rule editor renders it as `DwellStatusLines` (`NotificationRuleStatus.tsx`)
  under the rule title: one headline, the gate verdicts, one sentence per sensor
  (`dwellSensorLine` in `notification-rule-status.ts`). `sensors: null` shows its
  reason, never "idle"; a malformed answer renders nothing. Durations count from the
  server's `at`, advanced by the time since the last 5 s poll.

`kind: 'none'` is a real member. "This kind has no live state" is an answer; an
empty object reads as a read that failed.

## What a rule can actually SEE — and what a passage produces

A rule matches a *subject* built from a persisted record. Which records exist is
therefore the real limit on what a rule can express, and it has surprised us
twice.

An object event is written for a track's MOVEMENT-state transitions
(`object.entering` / `leaving` / `stationary` / `loitering`) and, since
[D35](../decisions/adr-0035.md), for its ZONE crossings. A track's BIRTH is an
`appearanceEvent` and is deliberately kept off the notification bus, so no rule
can trigger on "a person appeared".

Before D35 that left a hole an operator could fall into and never climb out of:
a zone-scoped rule could fire only if a movement-state transition happened to
land on a frame where the box overlapped the zone. A subject walking smoothly
through a zone changed state never, and produced nothing. Compounding it, every
`object.leaving` carried `zones: []` — membership was computed from the tracks
present in the frame, and a leaving event is by definition for an absent one.

**Both crossing directions are emitted, and `crossing` picks one.** An exit
record carries `zoneCrossing: { direction: 'exit', zoneId }`; the condition is
`crossing: 'enter' | 'exit' | 'any'` and **absent means `enter`** — entries and
non-crossing records pass, exits do not — so no rule authored before it started
firing twice. `exit` is the mirror and fails closed on a record that is not a
crossing at all.

The crossed zone is part of what a `zones` condition tests, not just the
record's membership: membership is the box's geometry NOW, and an exit is
confirmed precisely when the box is outside, so `zones: ['uscio']` would
otherwise never see the exit from Uscio.

One exit is still missing: a track that leaves the FRAME while inside a zone.
`ZoneTransitionTracker.forget` returns the zones it was still in for exactly
that reason, and the frame processor discards them — the emitter's zone branch
resolves its track from the present-frame map, so an event for a departed track
would be dropped anyway.

Three more blind spots, each verified:

- **An `immediate` rule can never see a parcel.** The object-event hook skips
  `package`-class events with a bare `return`; parcels reach rules only through
  `delivery: 'package-event'`.
- **`dryRun`/`testRule` covers object, track, package and occupancy subjects** —
  a `device-event` (sensor) or audio rule still reports nothing in the tester
  while firing fine live. Do not read an empty test as a broken rule. Occupancy
  is answered from the live snapshot, not from history (see **the tester's
  occupancy answer**).
- **A rule fires at most ONCE per track per target** — the outbox dedup id is
  `ruleId:trackId-or-recordId:targetId`, held for as long as the outbox prune
  window keeps the row (7 days by default). This is the
  `maxPerTrack: 1` guarantee, and it also means "why did I get only one?" is
  by design. A record whose id is an event ROWID (a package event, a
  classified audio event, an object event without a track) is keyed on its
  GENERATION, `<recordId>@<deviceId>:<recordAt>`, never the id alone — see
  **An event id is not an identity** below.

### An event id is not an identity (D694)

An object, package or audio event id is a SQLite rowid with no
`AUTOINCREMENT` (D474), so SQLite hands a deleted record's id to the next
insert — and a never-moved subject is disposed (D547) while its rows are still
the newest. On 2026-09-30 a deleted vehicle event on one camera and a new
package pick-up on another got the same id within 90 s. Keyed on that id alone,
the pick-up's notification was a dedup hit on the vehicle's row and was
swallowed, silently, for the 7-day horizon.

So the outbox id is built in ONE place, `outbox-key.ts` (`outboxEntryId`), and a
rowid record's dedup ref is `<recordId>@<deviceId>:<recordAt>` — the camera and
the record's own timestamp, both facts of the stored row, so the live hook and
the boot reconcile agree. A track id, an explicit `dedupRef` (a grouped
window's key) and every synthetic record id are unchanged. The
other two places a bare id could cross records follow the same rule:
`supersede` matches the RECORD (`isSameOutboxRecord`: id + camera + record
timestamp), and the dispatcher reads `object:<id>` media for the event's
GENERATION (`getMediaForOwner(…, eventMediaScopeOf(subject))` — camera + the
event's own timestamp, the alarm SOURCE's on a combined alarm row), which the
production reader (`pipeline-analytics/nc-owner-media-reader.ts`) applies to
`listByOwner`. A row still retrying for a deleted record can therefore never
ship another record's crop, and a refused row is logged at WARN (`event media of
another record on a reused event id — not used`). What is still unscoped — the
event-media plane's `/o/object/<id>` ladder, the training export, the orphan
audit, and the media slot index — is listed in D694.

Rows written before D694 keep their ids and keep deduping their own record:
`load()` adds the id each would have today beside its stored id (the line
`notification outbox loaded` reports `translated`), and while the horizon is
still cold the store probe looks for the old spelling and accepts it only when
the row found is the same record. A different record holding the old spelling is
logged (`outbox: a pre-D694 row shares this rowid but is a different record`).

Two escape hatches worth knowing before adding a condition:

- **`delivery: 'track-end'` sees the whole passage.** Its `zones` condition
  tests `zonesVisited` — every zone the track crossed in its life — and it is
  the only delivery where `minImportance`, `minDwellSeconds` and
  `minLabelConfidence` exist at all. The cost is firing at track close rather
  than at detection.
- **`immediate` is per-event** and therefore only ever as good as the events
  above.

## A rule that stops matching must be audible

The per-rule verdict (`rule did not match`, with the failing condition named)
is logged at `debug`, and debug does not reach the log pipeline. On 2026-07-31
that let a live rule stop matching ENTIRELY and stay broken for fifteen hours,
looking exactly like a quiet afternoon; it was found by comparing against a
different product's notification for the same instant.

So `event matched NO rule` is logged at **info** — naming each candidate rule
and the condition that rejected it, plus the subject's classes, confidence and
zones. Rate-limited to one line per device per minute, with suppressed lines
counted into the next report: a signal that floods gets muted, and a muted
signal is the state this exists to prevent.

**The line requires at least one rejection.** When there were ZERO candidate
rules for the trigger — rules never loaded, all disabled, wrong delivery — the
info line is not printed at all; only a `debug` line fires. The exact "nothing
is even being considered" case still reads as a quiet afternoon in Loki.

And a genuinely silent class remains, worth checking before trusting silence:
a persisted rule row that fails schema parse is dropped from the cache with
only a debug count (a rule authored with a field an older server strips can
vanish this way); user fan-out skips unknown users / unroutable devices with
bare `continue`s; and evaluation is entirely inert on every node that is not
the post-processing node.

## Recognition on a rule

A rule's recognition scope (`conditions.identities`, `identitiesExclude`, `plates`,
`labelEquals`, `minLabelConfidence`) is judged on the label a track carries. A face identity
is written on the track after `confirmFrames` agreeing observations (p50 11.4 s from
`firstSeen` on the live hub), so "Person A has arrived" is unsayable on the first object
event of a plain `immediate` rule: the text is FROZEN at enqueue. Plates are the mirror: the
plate is often read on the first frame. A rule that must name the person either fires at
`track-end`, which already carries the name, or groups (the
"Immediate, grouped" section below).
There is no second "…now recognised" message: since
[D686](../decisions/adr-0686-a-notifier-is-one-shot.md) that is a second notification on
every backend, and D692 removed it.

### An identity is matched by ID, not by what it is called

`LabelAttribution.identityId` carries the face `Identity.id` or the plate
`Vehicle.id` behind a tier-2 label, and `identities` / `identitiesExclude` match
it. A display name is renameable — fixing a spelling in the gallery used to
un-match every rule naming that person, silently. The name is what the editor
shows and what `{{label}}` renders; it is never the key.

Stored rules holding names are resolved **on read** (`NcRuleStore.load`), as a
projection that never writes back. Every ambiguity resolves toward leaving the
operator's rule alone: a name the gallery cannot answer for is KEPT and reported
at INFO, and an empty or failed gallery read migrates nothing at all. The engine
keeps a display-name leg for exactly those rules and for records written before
ids existed.

**Three states, and the empty one is authorable:**

| value | meaning |
| --- | --- |
| absent | the rule does not care who it is |
| `[]` | only KNOWN faces — anybody in the gallery |
| a list | only these |

`plates` mirrors it (`values: []` = any readable plate). There is no separate
on/off field: a switch that can disagree with the list under it is worse than no
switch (D62), so the editor DERIVES the switch from the condition's presence.
"Any known face" is decided from the label's PROVENANCE (`labelKindOf`, driven
by the deciding `stepId`), never from the word — otherwise a plate would satisfy
a face rule.

That provenance also picks the sentence: `detection.subject.identity` and
`detection.subject.plate` are separate catalog keys, in both locales, because a
person takes a verb and a plate takes a noun and one `{{label}}` slot cannot
word both.

### The events are a COPY of the track's label, never a second opinion

`EventStore.projectTrackLabel(trackId, patch)` writes the patch the TRACK
accepted onto every one of its object events. It used to re-run the write rule
per row, and a row whose own incumbent outscored the winner kept a different
word — **407 of 437 tracks disagreed with their own events**, so a notification
and a timeline could name the same person differently.

The emitter is the other half: `toObjectEvent` falls back to the track's current
tiers when the frame decided nothing, so rows emitted AFTER the recogniser
answered carry the name too. Without it the back-patch was filling rows behind
an emitter that kept digging.

One consequence: a track that is neither active nor persisted has no decision to
copy, so its events are not labelled. That is the absence of the authority, not
a second one.

## What a cooldown suppresses

`throttle.scope` picks WHOSE window it is (`rule` / `rule-device`, default
`rule-device`); `throttle.granularity` picks how much it silences. `shared` is
one window for everything the rule matches, so a cat mutes the next dog.
`per-class` keys the window on the subject's class, so cat→dog fires at once
and cat→cat still waits. Default cooldown 60 s.

**Changed 2026-10-01 (operator ruling, dated note on [D36](../decisions/adr-0036.md)):**
`per-class` is now the default AND the absent reading — `keysPerClass` in
`rule-engine.ts` treats an unset `granularity` exactly like an explicit
`per-class`; only a `granularity: 'shared'` actually stored still reads as
`shared`. Before this, absent read as `shared` (D36's original design), which
meant a cat muted the next dog unless the operator opted into `per-class`
explicitly. The cooldown KEY differs between the two readings (`cooldownKey`
appends `:c:<class>` for per-class, nothing for shared), so an existing rule
that had never set `granularity` starts fresh per-class windows the first time
it fires after this change — accepted, because a cooldown is a volume budget,
not a correctness-critical state.

`per-class` only has something to key on for a subject that carries a REAL
class: `object-event`, `track-end`, `package-event`, `occupancy-event`,
`audio-event`/`audio-window` (`CLASS_BEARING_SUBJECT_KINDS`). A `device-event`
(sensor) or `system-event` subject's live `classNames` is always `[]` —
`subjectFromSensorEvent`: "a device event carries no detection class; the
discriminator is the kind" — but the OUTBOX row's display `className` falls
back to the sensor kind or the literal `'event'`
(`className: subject.classNames[0] ?? subject.sensorKind ?? 'event'`), purely
for history/UI labelling. Flipping the default surfaced that
`cooldownSubjectFromOutbox` would reconstruct THAT label as if it were a real
class, diverging from the live key — the exact "reseed computes a different
key than the live path" failure mode D141 exists to prevent, caught by
`system-event-cooldown-direction.spec.ts`. `keysPerClass` now gates on the
subject KIND rather than trusting whatever `classNames[0]` holds.

That gate is only as good as the KIND the reseed rebuilds, and occupancy is the
one kind that is stored under another name: an occupancy row is persisted with
`recordKind: 'device-event'` (the delivery it rides), but keyed live as
`occupancy-event` with its edge class (`car`, or `occupancy` when the edge has
none). `cooldownSubjectFromOutbox` therefore rebuilds `occupancy-event`
whenever the row froze `payload.subject.occupancy` — only occupancy rows do.
Without it the reseed addressed `r:<id>:d:<dev>` while the live path wrote
`r:<id>:d:<dev>:c:<class>`, and every unset occupancy rule lost its window on
each respawn (fix round 1, 2026-10-01; pinned end to end by "an OCCUPANCY
window survives the restart too" in the same spec).

The admin rule editor AUTHORS all three (Advanced tab: "Cooldown (seconds)",
"Cooldown counted", "Across object classes") since D654; before it the scope and
the granularity were only preserved through a save, invisible to the operator.
The granularity SELECT offers exactly the two schema values — `per-class`
("Separate windows per class", default) and `shared` ("Shared across
classes") — never a third "unset" entry: the select used to also offer an
absent `''` labelled "Shared across classes (default)" alongside the explicit
`'shared'` option, two entries meaning the same stored value. An unset
granularity is still not WRITTEN merely by displaying the default — the select
shows `per-class` for an untouched field without authoring it — and
`rule-form-cooldown-scope.spec.ts` pins the round trip.

Detection source and zone-crossing direction live in this same Advanced tab,
beside the cooldown (**changed 2026-10-01**, operator ruling): D690 had drawn
them as a SECOND "Advanced" group at the end of the Conditions tab
(`notification-condition-layout.ts`), which read as two different "Advanced"
surfaces in one dialog. `RuleConditionsAdvancedFields` now renders both inside
the rule-level Advanced tab, and the Conditions tab never produces an
`advanced` group any more.

AUDIO subjects are per-class unconditionally, and predate the setting: a scream
must not be swallowed by a bark's window. That precedent is what `per-class`
generalizes — the key is built in one place (`cooldownKey`), and an explicit
`shared` rule still produces the same string it always did, because a
persisted `lastFiredAt` is addressed by it.

### A SYSTEM event's key carries its direction (D141)

`s:<subject>:k:<kind>`, built by `systemEventCooldownScope`. A cooldown is a
budget for VOLUME, and the direction of a state transition is part of the fact:
`Eventi di sistema` (60 s, `rule-device`) covers offline AND online, so on
2026-08-13 a camera that came back 13 s after going down had its recovery
suppressed. Two costs, and the second is the one the operator reports — the
recovery is LOST, and because the liveness ledger advanced on the suppressed
flip anyway, the NEXT outage is a genuine flip and arrives as what reads like a
duplicate of the first. Same split D62 made between `device-switch:<id>` and
`device:<id>`, one level up.

**Fixed 2026-08-14 (was a known defect since 2026-08-02):** the restart reseed
(`seedCooldowns`) used to rebuild the key string itself and knew only the
`r:<id>` / `r:<id>:d:<device>` shapes — so `:c:<class>` windows (`per-class`,
and audio unconditionally) were never reseeded and re-fired immediately after
every respawn. It now calls `cooldownKey` over a subject reconstructed from the
persisted row, so there is ONE key builder. If you add a field to the key, the
seeder follows for free; if you add a `NcOutboxRecordKind`, answer for it in
`cooldownSubjectKind`.

## Boot: `start()` opens the intake, the back-fill is ARMED ([D179](../decisions/adr-0179-start-means-the-intake-is-open-not-that-the-back-fill-has-finished.md))

`NotificationCenter.start()` resolving means **the centre is evaluating** — not
that its durable state has been recovered. Measured on the live hub 2026-08-17
at zero transport contention, the `buildNotificationCenter` boot step took
**270 s**, all of it back-fill inside `start()`, and `addon-runner` publishes an
addon's capability manifest only after `initialize()` returns. So for 270 s the
cluster had no provider for any capability `pipeline-analytics` declares, and
the intake was not open either.

What stays on the critical path is only what a notification cannot be CORRECT
without, one store query each: the text catalog (a notification built before it
goes out in the wrong language), the rules, the snooze windows and the
per-camera mutes (both SUPPRESS, so a cold one fails OPEN), and the
timelapse/summary rule sets the producers read.

Everything else runs in `runBootBackfill`, a single sequential pass armed by
`start()`, ordered by what a cold mirror COSTS and logging its own ms per phase
(`notification back-fill phase`):

| # | Phase | Cold cost, until it lands |
| --- | --- | --- |
| 1 | `deviceDirectory` | a device event is not worded as a camera |
| 2 | `liveness` | a genuine offline is seeded silently, never announced (D130 direction; device liveness is additionally held 90 s by the hold-off, D1100) |
| 3 | `deviceAlerts` | every open battery/consumable episode re-announces — hence straight after liveness, for the same reason |
| 4 | `occupancy` | a confirmed edge re-announces |
| 5 | `outbox` | the dedup horizon is cold — see below. It also hydrates the NOTIFIED set (D692) from the last 24 h of rows, before the replay in phase 10: a cold set would let a replayed window re-notify a track |
| 6 | `cooldowns` | a rule can fire again inside its own window |
| 7 | `zoneOwners` | a zone-scoped rule evaluates camera-wide |
| 8 | `deviceStates` | a `deviceState`-gated rule does not fire |
| 9 | `ruleIdentityIds` | the engine matches identities by NAME meanwhile (an enrichment, not a gate) — and the gallery read behind it measured 119 s, the single largest boot read |
| 10 | `reconcile` | the crash gap is not replayed yet. The persisted watermark is HELD at the oldest open grouped window, so the replay re-opens it under its own key |
| 11 | `prune` | nothing (retention hygiene) — and its windows are the operator's, see **the prune windows** below |

Phases 7 and 8 are the two N+1 loops — `readDeviceZoneIds` and
`readDeviceStates` issue one RPC per WATCHED device, serially, so their cost
scales with the rule set, not with the code.

**A cold outbox horizon costs nothing, structurally.** `knownIds` is what
implements the durable `maxPerTrack: 1` dedup, and `enqueue` persists with an
UPSERT keyed by the dedup id. So while `NcOutbox.hydrated()` is false an enqueue
asks the STORE whether the id already exists rather than writing over it, and a
load that lands with a stale snapshot skips every id this process already knows
(RAM is newer than a 50 s query). Nothing is lost either way: the load only ever
ADDS to `pending`, and the 2 s drain delivers what is there, hydrated or not.

**A refused write is not a duplicate (planning#1505).** `NcOutbox.enqueue` answers one entry
per input: `queued`, `duplicate` (a dedup hit, silent) or `failed` (the store refused). A
failed id is NOT added to `knownIds`, so the next attempt writes it, after reading the stored
row: a write that landed although the store reported a failure is adopted, not doubled. Every
window producer (calendar, device report, timelapse, summary, state summary) stamps its window
"generated" only when no row failed. A refused window stays owed and is tried again one tick
at a time, ten times at most, then it is stamped with an ERROR on the record; a timelapse,
summary or device report keeps the rows it already built, so a retry never renders again
(`enqueue-retry.ts`). What is held belongs to the rule AS IT READS NOW: an edited rule, a removed
or a disabled one, or a state summary whose grace ran out, loses its held rows and its count, so
nothing old goes out late or to old targets; the summary's Test button touches none of it. When the
store cannot even say whether an earlier refused write landed (the lookup itself failed), the row
stays `failed` and is never written over — it may already have been sent.
A grouped close, an alarm or export push and an instant rule have no tick to come back on. Their
refused rows go to the outbox's ONE refused-row queue (`refused-row-queue.ts`, `outbox.refusedRows`):
one timer, unref'd, off the serialized evaluation chain, trying again after 1, 2, 5, 10, 20 and
20 s (about a minute, so a hub busy for a few seconds still lands the row), under the SAME row id,
so a try that lands after a slow first one is a dedup hit. The queue holds 200 rows at most (the
oldest is dropped with an error), asks the rule's own staleness (`ruleGone`) before every try so a
deleted rule's row is never sent late, and stops at shutdown with ONE warning listing what it still
held (never a "not enqueued" per row). A row still refused after the last try is an ERROR naming
the device and the target, never "already existed". `enqueue` is serialized per row id, so a retry
and a later event of the same track cannot both write the id (a SENT row would go back to
pending); the loser answers `duplicate`. A late landing sets the cooldown stamp to the later of
the existing stamp and the event time, and a rule outcome never lists a refused target as reached
(the export picker would skip it). `failedEnqueueIds` is dropped with `knownIds` and after a day.
A held timelapse, summary or device-report window older than an hour is abandoned with an error
instead of being retried every tick forever. A grouped close that stored some targets and not
others keeps the tracks stamped notified (that stamp is per rule and track, not per target); the
refused rows are the queue's, written under their own ids when the store is back, and the log and
the close result name the refused and the reached targets. A close where EVERY row was refused is
still recorded `dropped` / `close-failed` with `enqueued: 0` (nothing is written yet), with the
tracks stamped because the queue owes the rows.

The line to read after a boot is `notification center started` (`ms`, and
`backfill: armed`) followed by eleven `notification back-fill phase` lines and
`notification center back-fill complete`. A caller that genuinely needs the
hydrated state — a spec about a reseed, an operator readiness surface — awaits
`whenHydrated()`.

## A liveness subject that never spoke is seeded from the DIRECTORY (D141)

The other half of the same incident, and the opposite failure — this one is not
about cooldowns at all: two of those four cameras produced NO notification
whatsoever. `NcLivenessLedger` learns a subject only
from an incoming event, and [D130](../decisions/adr-0130.md)'s rule is that the
FIRST observation seeds and notifies nothing — which is what stops a hub restart
announcing every camera as newly online. For a camera whose first observation
ever is its own death, that rule threw the death away. Nothing bounded how long
a quiet camera could sit in that state.

`hydrateLiveness` now follows the durable reseed with
`seedFromDirectory(deviceDirectory.all())`, over the directory the back-fill
phase before it has already refreshed. Two properties make it ONE-DIRECTIONAL, and both are why it
cannot re-arm the D130 flood:

- it seeds **only devices the directory reports online**, as `online`;
- it **never overwrites an accepted row**.

So a seeded row can only ever turn a later OFFLINE into a notification, never a
`device.online` into one — and the flood was made entirely of the latter. The
line to check after a boot is `liveness ledger reseeded`, which now carries
`seededFromDirectory` and `directory` beside `subjects`.

## Immediate, grouped — one message, a mosaic of every subject ([D692](../decisions/adr-0692-a-grouped-immediate-rule-waits-for-its-subjects-and-sends-once.md))

A notifier is one-shot ([D686](../decisions/adr-0686-a-notifier-is-one-shot.md)), so a
name that arrives after the send can only be a SECOND message. D692 therefore keeps one
timing for "say who it was": an `immediate` DETECTION rule with `groupingSec` opens a
window at its first match, waits for the people and vehicles in it to be recognised, and
sends ONE message with the most specific details. The ADR carries the full list of settled
readings; this section is the map.

**The window and its key.**

- `groupingSec` is an integer on the rule, `NC_GROUPING_MIN_SEC` (5) to
  `NC_GROUPING_MAX_SEC` (60). `NC_GROUPING_DEFAULT_SEC` (20) is what the editors PRE-FILL,
  never what absence means: absent is a plain immediate rule. There is no on/off field
  (D62); the editors derive the mode from the field.
- It is not a new `NcDelivery` member. `ruleGroupingApplies` (`rule-kinds.ts`) is the one
  predicate: only a detection rule with `immediate` delivery may group. `grouping-guard.ts`
  refuses it elsewhere on BOTH save routes (cap provider and `nc.*` bridge).
- One window per `(rule, camera)`, keyed `grp:<ruleId>:<deviceId>:<firstTrack>@<firstEventAt>`.
  The key is deterministic, so a replay rebuilds the same window, and it is the row's
  `dedupRef`. At most 64 open windows and 24 members per window
  (`grouped-window-buffer.ts`); past that a subject is refused, with a line.
- It closes at `openedAt + groupingSec`, or earlier once every member is final, but never
  before the 5 s floor. The floor is re-checked on the 2 s drain tick, so a window of
  members that were final from the start (a dog) closes between 5 and 7 s.

**Admission, finality, outlook.** A subject joins as a MATCH (the full rule passes) or as a
CANDIDATE (everything passes except `NC_RECOGNITION_CONDITIONS` and it is not final yet),
through the same `evaluateRule` with a `relax` set. A member is FINAL when it carries a
label, its track closed, no recognizer applies to its class on that camera, or its face
timed out (`FACE_SETTLE_HOLD_MS`, 20 s). `recognitionOutlook` answers that synchronously,
in-process; an answer it cannot give is PENDING (D49), which costs latency and never a
wrong early close. A plate has no "unreadable" verdict, so a vehicle on a plate camera
waits for its track close or the deadline.

**Fusion and promotion.** A label accepted on a track (`onTrackLabelAccepted`) promotes
its member; a retracted one (D665) demotes it. `onTracksFused` merges two members, or
re-keys one, to the survivor; an absorbed member whose survivor was already notified is
dropped. A fusion after the message left leaves two tiles for one subject (D683 prefers
extra ids to mix-ups); a line measures it.

**The close pass.** On the serialized evaluation chain every member is judged against the
FULL rule on its latest subject. Dropped members carry a named reason:
`recognition-not-final`, `recognised-out-of-scope`, `already-notified`,
`fused-into-notified`, or `failed-condition:<id>`. A window left empty sends nothing and
says so (`grouped window closed with NO notification`). A snooze that covers a target at
close writes NO row for it (`rule-snoozed-at-close`), judged by the same function the send
gate uses (a notifier group: only a window set for everybody, see Snooze); a mute set mid-window does the same. A member sent in one window of a rule is
never in a later one (`notified-tracks.ts`), and a member dropped because it was not the
identity the rule asks for is not re-opened while its track stays unrecognised for it
(a RAM-only judged set, 30 min TTL).

**Cooldown at close.** The cooldown gates OPENING a window, never a member joining one. At
close it is stamped once per distinct member CLASS, so `per-class` works (a cat window
does not block a person window). A window that sends nothing stamps nothing. The row's
`payload.cooldowns` lists every key stamped, and a confirm rejection hands each one back
only while its fire is still the latest.

**Restart.** Window state is RAM. The persisted watermark never passes an open window, or a
window whose close is in flight: the boot reconcile replays the held span and re-opens the
window under the same key, on the events' own clock. The notified set is re-hydrated from
the outbox inside the `outbox` back-fill phase BEFORE the replay, and the dedup id is the
second line of defence. `stop()` closes every open window as `shutdown` and waits at most
2 s. The bounds and their limits are in the ADR.

**The message.** One row per target, `payload.group` v2, ordered recognised members first
and then by first sight, so the sentence and the picture read in the same order.

- The sentence is `ncGroupSubjectText` (`grouped/grouped-text.ts`): names first, capped at
  two, the rest counted per class. A group of one delegates to `ncSubjectText`; it is a
  plain row, byte for byte, with the window's `openedAt` as the footage anchor.
- N ≥ 2 is a mosaic of one cropped tile per member, at most `NC_GROUPED_MOSAIC_MAX_TILES`
  (6). The sentence still counts everybody. The still wait is one shared 3 s bound. A
  member whose still never lands is omitted from the picture and named in a line.
- **No captions.** A burnt-in word cannot be removed (D118, D121). **Bytes only:** the
  mosaic is never written to the media store, because a composite is permanently
  disqualified as model input (D154). If composition fails, the first member's still ships.
- `rule.ai` and the `confirm` gate read the per-member RAW tiles, one budget for the whole
  pass, never the composite.
- **No push `tag` on any row.** `scripts/check-nc-one-shot.ts` keeps it that way.

**Footage and the ring ask.** The gif or clip is anchored on `openedAt` with the rule's
own roll. `clip-retention-ask.ts` asks the ring for `groupingSec` more seconds, capped at
`NC_CLIP_RETENTION_MAX_SEC` (60); past the cap the recordings path serves it under D686's
single-message bound. Worst-case latency is `groupingSec` + the 2 s tick + the 3 s still
wait + the footage; most windows close earlier on `all-final`.

**The record.** `notification-center:track-groups` holds one row per window, written at
open and sealed at close with `outcome`, `closeReason`, each member's fate and `waitedMs`
(`nc.listTrackGroups`). A boot sweep seals any row still open as `orphaned-at-start`.
`nc.getRuleStatus` reports `openWindows` for a grouped rule.

**What the log says.** Every line carries `tags: { deviceId }` and `meta.ruleId`,
`meta.windowKey`; a member line adds `meta.trackId`.

| Line | Level | Extra meta |
| --- | --- | --- |
| `grouped window opened` | info | `closesAt`, `matched` or `pending`, `awaiting` |
| `grouped window: subject joined` | info | `className`, `matched`, `awaiting` |
| `grouped window: subject promoted` / `…demoted — the recognition was taken back` | info | `from`, `to`, `labelKind`, `nowMatched` |
| `grouped window: members fused` | info | `survivorId`, `absorbedId`, `membersBefore`, `membersAfter` |
| `grouped window is full — subject not added` | info | `members` |
| `grouped window: recognition outlook unknown — waiting the full window` | info, sampled per camera / 10 min | `reason` |
| `grouped window closed` | info | `closeReason`, `members`, `sent`, `dropped[]`, `waitedMs`, `pendingAtClose[]` |
| `grouped window closed with NO notification` | info | `reason`, `dropped[]` |
| `grouped member dropped — <reason>` | info | one per dropped member |
| `grouped notification: target snoozed at close — no row for it` | info | `targetId`, `snoozeIds`, `snoozeScopes` |
| `grouped mosaic composed` / `…tiles capped` | info | `members`, `tiles`, `omitted`, `capped` |
| `grouped mosaic: no still for a member — tile omitted` | info | `reason` |
| `grouped mosaic could not be composed — shipping the first subject` | warn | `error` |
| `grouped notification: a member was fused after the message left` | info | `survivorId`, `absorbedId` |

`waitedMs` against `closeReason` is the metric for tuning the window. If most windows close
`deadline` with `pendingAtClose` all `face-unseen`, the cost comes from people who never
turn round, and `groupingSec` is the lever.

**Removed, and why.** `waitForEnhancement`, the `:enhanced` follow-up (D142), the D143
burst revisions with their `:v<n>` dedup suffix, the box-drawn group frame and the push
`tag` are gone: every one produced a second message on a one-shot backend. Stored rules
carrying the retired keys are projected on read and never written back
(`rule-retired-fields.ts`); `waitForEnhancement` and `groupIdleSec` stay accepted as
retired `clear` keys for one release. Track-end delivery stays: it already carries the
name. `runRuleActions` still fires on each subject's own match, before any window, and
occupancy still counts subjects.

## One rule replaces another — `replaces` (planning#1481)

A person walks to the door and rings: the person rule and the doorbell rule both match, and two notifications arrive. The winning rule (the doorbell) lists the rules it covers: `replaces: { ruleIds, waitSec, silenceSec }` (defaults 10 s and 60 s, bounds in `notification-rules.cap.ts`; absent = no link). The link lives on the winner; the covered rule shows "Replaced by" read-only in both editors.

**The hold is the outbox, not a new timer.** At enqueue `coverWinnersFor` (`replace-cover.ts`) names the winners that could cover THIS row: enabled, naming the rule, covering the camera, not opted out of this target, addressing this target (or users). The row is enqueued with `holdMs` (its own `nextAttemptAt`, so a restart keeps the wait) and the winners frozen in `payload.replacers`. At drain, before the FIRST attempt, `settleCovered` judges: a winner row of the same rule, camera and recipient that carries `payload.deliveredAt` and lies in `[fire - silenceSec, fire + waitSec]` covers it. `deliveredAt` is stamped only by the dispatcher's one real send (`delivered: true`): a snoozed, opted-out, throttled, refused or failed winner covers nothing. A winner still pending in memory makes the covered row wait (re-checked every 3 s, at most 60 s past the hold). A failed read sends (D49).

A covered row ends `sent` with `payload.replacedBy`; history shows `replacedBy { ruleId, ruleName }`, and the drop is logged with `tags: { deviceId }` naming both rules. Never held or covered: priority 5 (critical), alarm rules and alarm-source rows. A winner folded into a group summary has no `deliveredAt`, so it covers nothing. The cooldown of a replaced row stays consumed.

**A replaced row is `sent` in the store but reached nobody**, so every reader of `sent` decides: the person's inbox (`inbox/inbox-writer.ts`, `isReallySent`) and the last-run column (`queryLastRunRows`) leave it out (a rule whose only rows were replaced has no last run); a track's notification list (`track-notifications.ts`) leaves it out; the admin history, the notifications app history and its Activity tab show it as "Replaced by <rule>" instead of "sent" (in Activity it is its own `replaced` status, so a "sent" filter does not match it); the Home Assistant export skips it when it picks the last trigger (global and per rule, image included). The other consumers of `getHistory` and of the outbox status (occupancy audit edges, which is diagnostic and lists every status; the outbox's own reconcile and prune; notifier-group member outcomes, a different record) need no change. Silence windows read `deliveredAt`, never the status.

A group window keeps the hold: releasing a single held row never shortens it, and a group summary carries the winners common to all its members plus each member's fire time AND camera (the summary's own camera is the system's, so winners are looked up on the members' cameras). The summary is replaced only when every member is covered; one uncovered member sends the whole group, and the members of a replaced group record who replaced them. `delivered` is stamped only by a send that reached every recipient (a skipped, muted, throttled or partly failed send never covers). A rule at priority 5 (its own, not a fault tier's lowered delivery) is never held, and a rule another rule replaces (a parcel rule too) asks the clip ring to hold the longest covering wait on top of its usual window (settle time past the wait is not asked for).

A person who is not an administrator may name only rules they own; any other id is refused with the message of an unknown id. A save keeps the links already stored on the rule (an administrator may have set them) and judges only the ids it adds; a loop message never names a rule the caller may not name. The wait is at least 1 s (`NC_REPLACES_WAIT_MIN_SEC`).

Saving refuses (both routes, `replaces-guard.ts`): a rule naming itself, an unknown id, a loop (direct or through other rules; the message names the rules) and times out of bounds. Deleting a rule removes it from the `replaces` of the others.

## A notification kept in front — `keepInFront` (planning#1636, [D1278](../decisions/adr-1278-a-notification-kept-in-front-makes-the-others-quiet-on-that-phone-and-is-judged-at-the-push.md))

Every rule may keep its notification in front for 1, 2 or 5 minutes: until then the other pushes to the same phone arrive quietly (listed, no sound, no banner, no wrist tap). A rule about doorbells only starts at 2 minutes, every other one at off; an absent value follows that default (`defaultDelivery`) and is never written back by a read. A rule that also listens to something else than a doorbell is not a doorbell rule. A stored value this version does not know reads as absent (`StoredKeepInFrontMinSchema`), so the rule keeps firing; a save with one is refused.

| Where | Field |
| --- | --- |
| rules behind `app-rules` (calendars, media with its release kinds, device reports) | `delivery: { keepInFrontMin }`, beside `name`; `{}` on a save = back to the default; `RuleKind.defaultDelivery` is filled in by the door |
| rules with their own editor (event rules, summaries, timelapses) | `keepInFrontMin` on the rule (`delivery` is already the trigger there) |
| on the way: outbox row, `notification-send`, `notification-output` | `keepInFront: { minutes }`, absent = nothing; and `safety: true` on a row that tells of a danger |

The personal push `send` (`push/keep-in-front-hold.ts`) is the only reader. It holds one entry per PHONE: a person with two phones, or a group, has one for each phone that received it. It judges right before the push leaves:

| Push, while another one is kept in front | |
| --- | --- |
| priority 4 or 5, the doorbell call included | passes |
| category `alarm` | passes |
| `safety` (the kinds with `danger` in the event taxonomy): smoke, water, gas, carbon monoxide or tamper sensors, alarming sounds, a critical alert, a burst that holds one | passes |
| asks to be kept in front itself | passes and takes over, with its own minutes |
| same delivery or same rule and device as the held one (an update, a replacement) | passes |
| neither a category nor a rule (a test, a direct send) | passes |
| everything else | quiet, sent at once |

A push at priority 1 or 2 is quiet by itself and holds nothing. A push that did not reach the phone holds nothing. Snooze, quiet hours, mutes and `replaces` act earlier, so what they stop never gets here. Each push made quiet is logged once ("personal device push made quiet"), under the `deviceId` of the camera it is about (of the phone when there is none), with `phoneDeviceId`, its own rule and the rule that holds. **A restart loses the holds**: the next notification sounds as usual. The `critical` level is never sent, so an urgent push is `time-sensitive` and stays so. There is no Android push transport yet: nothing changes there, and one that is added must map a quiet push to a channel without sound. Widgets and calls are not notifications and have their own senders.

## Snooze — what a cooldown is not

A cooldown is the RULE's rate limit and belongs to the rule. A snooze is a
PERSON saying "not now", and it belongs to whoever set it. The full reasoning is
[D46](../decisions/adr-0046.md), extended by
[D133](../decisions/adr-0133.md); what matters when reading the code:

**What a window is about is a CAMERA and a KIND OF THING**, not a rule. The key
is `(deviceId, classes[])` and it crosses rules on purpose: "silence the cat on
the courtyard camera" is the sentence, and which of four rules produced the
notification being dismissed is an implementation detail the operator did not
choose. `classes` is optional — **absent means every class**, which is exactly
what every window written before the field meant — and `ruleId` stays on the
row as the scope the operator picked and the thing the digest names. Two
readings are deliberate and fail toward DELIVERING: a subject carrying no class
(a doorbell press, an occupancy edge, a node going offline) never matches a
CLASSED window, and at equal scope a classed window is NARROWER, so an
overlapping unclassed one owns the silence and therefore owns the digest.

**Through a notifier group a silence is each person's own** (`snooze-at-send.ts`). The group
itself is silenced only by a window set for everybody (`global`). Otherwise the send gate asks
once per member, with the owner of that member's phone, and leaves out only the phones whose
person holds a covering window; the person who made the group is one more person here. A member
left out travels as a stopped member, so the group sends no fallback in its place and owes no
retry; when every member is left out the row ends as suppressed. The grouped close drops a group
only for a window set for everybody and leaves the rest to the send gate. Whose window a pressed
button opens is `snoozePersonOf` (`granted-snooze.ts`): the person the phone's own credential
proved, when the group reaches them; a signed link proves nobody, so it opens the window of the
only person behind the group's phones and is refused, with the reason on the page and in the log
(`snooze refused: the press names nobody`), when there are several. A window stored earlier keeps
its meaning as a personal one: it silences its person's own phones, inside a group or not.

| Case | What happens |
| --- | --- |
| the group's owner presses | only the owner's phones stop |
| another member presses | only that member's phones stop |
| a link, several people behind the group | refused, with the reason; nobody is silenced |
| a link, one person behind the group | that person's phones stop |
| a person with two phones in the group | both stop, on one window |
| someone joins the group later | notified: no window is theirs |
| the window ends | by the clock; the next send reaches the phone again |
| the other members | the same message, buttons included |
| a person silences a camera from the app | their phones stop, inside a group or not |
| an administrator silences a rule for everybody | the whole group stops |
| an alarm rule | nobody is silenced, and a press is refused |

**A silence is asked about the devices a message NAMES, never about the device it is filed under**
([D1352](../decisions/adr-1352-a-silence-is-asked-about-the-devices-a-notice-names-and-a-device-leaves-a-rule-through-its-own-list.md)). A list folded from a burst and a scheduled state summary are
filed under the system device. `listedDevices` names every device of the message, one in danger
marked; `coveredDeviceIds` is there only when the message is about devices alone. `spokenDevicesOf`
(what the send gate asks about) and `pressedDevicesOf` (what a press covers) read them
(`silenced-devices.ts`).

- **Before the message is built**, `silencedDevicesOfTarget` / `isRowSilencedForTarget` ask the
  send gate's own decision (`snoozeDecision`) per device, for the target as a whole: a window set
  for everybody, or a window of every person behind the target. The delivery group window
  (`group-window.ts`) releases a silenced row alone, so the send gate ends it with its reason and
  counts it for the window's digest; the state summary (`state-summary-left-out.ts`) words the
  summary without the device for that recipient. Both say how many were left out
  (`summary.silenced-left-out`, a remark row no count includes; a per-section row counts its own).
  Everybody else gets the device. A row that tells of a danger (`isSafetyRow`) is never left out.
- **An activity digest** (`summary-audiences.ts`) is built without the cameras silenced for the
  target, exactly as without the ones its person stopped: tiles, counts and the model's frames.
- **A list with nothing left is not sent**: every row of the burst ends at the send gate as
  `snooze`, and the window logs `group window sends no list: every device of it is silenced`. A
  summary a single reason emptied is queued whole and ended by the send gate; one emptied by a
  stop and a silence together is dropped where it is worded
  (`state summary not sent: every device of it is stopped or silenced`, per device).
- **At the send gate** a message that names several devices travels with `deviceIds`
  (`NcDispatcher.snoozeAskOf`): `snoozeCoverage` judges each of them and the message is silenced
  only when every one is. A list that also speaks of a node or a danger is asked about the system
  device too, so neither that window alone nor its devices' alone silence it.
- **A pressed "Silence"** opens one device window per device the notification names
  (`granted-snooze.ts`), never one on the system device nor on a device in danger; a message that
  names no device opens a window on its rule, and a list of dangers alone carries no such button. The typed push action answers the ids it opened (`snoozeIds`): taking the
  press back is `cancelSnooze` on exactly those.
- **A notifier group** is judged as a whole before the message is built: one member's own silence
  never takes a device out of the list the others get. At the send gate a member whose person
  silenced every device the list names is left out, as for a single notice.

| Case | What happens |
| --- | --- |
| a person silenced one device of a burst | their list is without it and says "1 more is not listed"; the others get it whole |
| a person silenced one device of a burst of two | the other arrives as its ordinary notice |
| "Silence" on a list with an offline camera and a danger | the camera alone is silenced |
| a person silenced every device of a burst | they get nothing; each row ends as `snooze` |
| a person silenced one device of the evening summary | their summary is without it and says so |
| "Silence" pressed on a list of three devices | three device windows for that person |
| the press is taken back | those three windows end; an older window stays |
| a window stored on the system device | it silences no list; it ends by its own clock |
| a rule of alarm kinds, a row that announces an intrusion | never left out, never silenced |

**A row of a list names its device, and offers two actions on it** (D1352, `row-actions.ts`). Every
row of a drawn list carries `deviceId` (`NotificationListRowSchema`; in the drawn data it is the item
field `device`, bound by no node, so a reader that does not know it draws the list unchanged). Both
actions take the delivery reference `n` the notification came with and the row's device; the person
is the session's, never the input's, and a device the delivery does not name is refused.

| Method (`notification-rules`) | Who | What it does |
| --- | --- | --- |
| `silenceRowDevice({ n, deviceId, minutes })` | a signed-in person the delivery reached, who may see the device | a personal device window of one day or seven (`NC_ROW_SILENCE_MINUTES`); taken back with `cancelSnooze` |
| `previewRowDeviceRemoval({ n, deviceId })` | administrator | writes nothing: which list would change, the kinds the rule hears, the other enabled rules that still speak of the device |
| `removeRowDeviceFromRule({ n, deviceId })` | administrator | the device leaves the rule's include list, or joins its exclude list; answers an `undo` ticket |
| `undoRuleDeviceChange(undo)` | administrator | puts the lists back as they were, the device at its old position; `rule-changed` when the rule was written since |
| `restoreRuleDevice({ ruleId, deviceId })` | administrator | the rule hears the device again, from the page, whatever was edited since |
| `listRuleDeviceScopes({})` | administrator | per rule: the devices it ignores, and the only devices it hears when it has such a list |

A refusal is typed (`NC_ROW_ACTION_REFUSALS`): `unknown-notification`, `expired`, `not-allowed`,
`not-listed`, `alarm-rule` (an alarm rule is never silenced), `rule-gone`, `unsupported-rule` (the
rule has no system-event condition), `already-out`, `last-device` (an include list never loses its
last device: an empty one would mean every device), `rule-changed`, `not-excluded`. Every change goes
through the provider's `updateRule` with the rule's FULL conditions, so the ownership and family
checks are the ordinary ones and no other condition is lost; the stored rule is compared at the write
(`writeLists`), and a removal that lost the race is planned again. The page "silenced and excluded" reads
`listSnoozes` and `listMyDeviceStops` for the person, and `listRuleDeviceScopes` for an administrator.

**An alarm rule is exempt, and nobody has to remember to say so.**
`snooze-exempt.ts` derives it: the rule names an `alarm-*` system-event kind,
one of its `onTrigger` steps calls the `alarm-panel` cap, or its device-state gate
names an `armed_*` state (`ruleAutoTriggersAlarm`). A rule that sets off the alarm
through a condition on an armed state is an alarm rule: no snooze silences it, it
carries no snooze buttons, and no other rule replaces it. Its row is never held for a
replacing rule (`replace-cover.ts`) and its category is `alarm` (`category-of.ts`). A
row that carries `alarmIntrusion` is an alarm whatever its rule says by then. Nothing is stored —
a second authority that can disagree with the rule is worse than none (D62), and
the direction it would disagree in is a silent siren. It is applied in BOTH
places and both are load-bearing: the notification carries no snooze button, AND
the suppression gate refuses a window opened elsewhere (a camera window, a
whole-feed window knows nothing about the rules it will meet). The
non-suppression is an INFO line with `tags: { deviceId }`. A rule's
`snoozeOptions: []` is a different statement — no snooze BUTTONS on this rule —
and never widens what a window may silence.

**A snooze suppresses the notification and nothing else.** `runRuleActions`
fires at match time, in the centre; the gate is in `NcDispatcher.deliver`. A
window does not stop a gate opening or an alarm arming, exactly as a cooldown
does not (`snooze-does-not-suppress-actions.heavy.spec.ts` pins it on the real
centre). Moving the gate up to `evaluateAndEnqueue` would look like an
optimisation and would quietly disarm the installation for the length of the
window.

**Personal by default.** A window silences its author's deliveries — resolved at
send time from the target's `ownerUserId`. A target nobody owns (a household
topic) can only be silenced by a GLOBAL window, and a global window is granted
in advance: the rule's `snoozeAllowGlobal` for a rule-scoped one, admin for a
camera or the whole feed. A request for one the caller may not have is refused,
never quietly downgraded.

**A notifier group is judged on its OWNER** (what the code does today, planning#1557;
`group-snooze-facts.spec.ts`). A group is one target with one owner, so the owner's
window silences the whole group. Another member's phone shows the same Silence buttons,
but the tap is refused (`not-allowed`), and a camera window that member opens in the app
silences nothing sent through the group. When the push carries the buttons by code (the
hub has no public https address), that member's tap runs the OWNER's grant and silences
everybody. The grouped close judges a group the same way.

**Nothing ends a window but the clock.** `now >= expiresAt`, compared where the
notification is delivered. There is no sweeper, so no background failure can
extend a silence; "cancel" moves the expiry to now rather than deleting the row,
because the digest is still owed. Every ambiguity — a scoped row missing its id,
an unowned target — resolves toward DELIVERING.

**Where the gate sits is load-bearing.** In `NcDispatcher.deliver`, after the
target resolves (a personal window needs to know whose delivery this is) and
before the notification is built (a snoozed camera must not keep rendering clips
nobody will receive). A suppression is benign — no send, no dead-letter — and
logs an INFO line carrying `deviceId`, because the question a snooze produces is
always "why did that camera go quiet".

**Every window accounts for itself.** Suppression is COUNTED per (window,
target, rule, camera) — not one row per hidden notification, which is unbounded
exactly when the feature is in use. When the window closes, one digest per
target that was actually suppressed goes where the silenced notifications would
have gone. Summary defaults ON, per window. The digest is marked handled after
the ATTEMPT: a summary retried every drain tick for hours is worse than one
missed with a log line, and a half-delivered one must not be re-sent.

**A window can silence ONE value of an addon event's payload** (`payloadMatch`,
planning#859): `{ series: 'X' }` hides only the events whose frozen `payload_<key>`
params carry that value, exact and case-insensitive, AND across keys. The dispatcher
hands the gate the payload (`addonEventPayload`) of an `addon-event` row only, and a
filtered window matches nothing else, so it can never swallow a device event. It is
time-bounded like every snooze (there is no permanent exclusion), valid on a `rule` or
`all` window, and refused at create time for a camera window, with `classes`, or on a
rule that does not listen to addon events. An addon event has no device, so its digest
counter carries no `deviceId` (absent, never `0`) and the digest names the filter
(`series = X`). The admin UI offers it from an addon-event row of the delivery history
and from the rule's snooze control, keyed on the kind's declared payload schema.

**An addon names the subject of its event with `snoozeKey`** (planning#907): a field
on the event-kind declaration (`defineAddonEvents({ 'new-episode': { …, snoozeKey:
'series' } })`) that must name a declared scalar payload property — a kind naming
anything else is refused at definition time and at the hub handshake. It is not an
operator setting. When a notification's row is an `addon-event` of such a kind and its
frozen payload carries a value for the key (within `NC_SNOOZE_PAYLOAD_KEY_MAX` /
`NC_SNOOZE_PAYLOAD_VALUE_MAX`), its snooze buttons REPLACE the whole-rule ones: each
grant carries `payloadMatch: { series: 'Black Clover' }` (and no classes), the tap opens
a rule-scoped window with that filter, and the label names the subject (cut at 24
characters; the window matches the full value). Without a `snoozeKey` or a value the
buttons are the usual whole-rule ones, and the buttons still need an owned target.

## A per-camera MUTE is not a snooze, and lives in a different place

A snooze is bounded at `NC_SNOOZE_MAX_MINUTES` (24h) on purpose. "This camera
never notifies" is a different statement — indefinite, admin-only, and part of
the per-camera function switch group ([D61](../decisions/adr-0067.md)) rather
than of the snooze surface. Widening a snooze to carry it would have removed the
cannot-outlive-a-day property from every snooze.

The mute is `notification-center:device-mutes` (`device-mute-store.ts`), read
and written through `notificationRules.listDeviceMutes` / `setDeviceMuted`.

**Its gate is the FIRST thing in `evaluateAndEnqueue`** — before
`rules.listEnabled`, so a muted camera spends no evaluation at all. That is the
opposite placement from the snooze gate (`NcDispatcher.deliver`, after target
resolution) and for the opposite reason: a snooze is per-person and cannot be
decided before a target exists; a mute is per-camera and every rule's verdict
would be discarded anyway.

Like every dropped branch here it logs at INFO with `tags: { deviceId }`, on the
same per-camera rate-limit window as `event matched NO rule` and with the
suppressed count folded into the next line. And it is reported: a muted camera
appears in `CameraStatus.switchedOff`, so a silent camera never reads as a
working one.

## A person's own STOP of a camera is neither ([D1306](../decisions/adr-1306-a-persons-stop-of-a-camera-is-theirs-alone-and-never-silences-an-alarm.md))

"Not on my phone, this camera, until I say so" (planning#1504) has no end and owes no digest, so it
is not a snooze; it is one person's, so it is not the mute. It is one row per (person, camera) in
`notification-center:my-device-stops` (`my-device-stop-store.ts`), mirrored in RAM and re-read on
every drain tick like the snooze windows. A failed read keeps the last answer.

`notificationRules.listMyDeviceStops` and `setMyDeviceStop` are open to any signed-in person. The
person is always the caller, never an input, and both lists (their own stops, and the cameras muted
for the whole house) hold only cameras the caller may see. Setting a stop is refused for an id the
device directory does not know, after one fresh read of it; when that read fails the answer is "try
again", never "no". A stop goes with its camera through `device-removal-hook`.

The caller must be a person who signed in, on the web or in the phone app
(`requireSignedInPerson`, the test `core-notifier/own-person.ts` applies to own notifiers). The hub
stamps `features` on them, or `interactive` on an administrator. A device credential, a share link, a
minted token and a linked account act for a person without being them, and are refused.

`my-device-stop-verdict.ts` is the one decision. `NcDispatcher.deliver` asks it
right before the snooze gate (`my-device-stop-at-send.ts`), on the owner of the target. A target
nobody owns is never silenced, and an owner that cannot be read means DELIVER, logged. The row ends
`sent` with `stoppedByRecipient`, which the history shows and the person's inbox skips.

**Never stopped, whatever the camera:** an alarm rule (the snooze's own test, above), a row that
announces an intrusion, and a danger (`isSafetyRow`: smoke, gas, water).

**A sensor linked to several cameras is judged on the sensor**, as the house-wide mute judges it: its
row is filed under the first camera, so it carries `linkedSet`, and it is stopped by a stop of the
sensor or of every camera that took its row.

**In a notifier group only the phones of the people who stopped it are left out.** Each member is
judged on its own owner, never on the group's. The send names them under `stoppedMembers` in its
metadata, and `core-notifier` skips them as `stopped`, after the member's own settings, which keep
their reason. `stopped` counts as settled: no retry is owed, and the row still covers a rule it
replaces. It is never a delivery for an `onlyIfUndelivered` fallback: `escalationNeeded` takes the
stopped members out of the list first, so the others decide, and a fallback of stopped members only
stays silent. When every member stopped it, or only
such fallbacks are left, the row ends as `stoppedByRecipient`; otherwise the history lists the
members left out (`stoppedTargetIds`) and their inbox does not show it. A snooze still judges a group
on its OWNER.

**The cooldown is spent when the row is queued, not when it leaves.** With a cooldown per rule, a
stopped camera can use up the one another camera of that rule would have had for that person.

**One message about several cameras loses only the stopped one**, for that person:

| Message | What happens |
| --- | --- |
| Timelapse | One row per camera: the gate ends that camera's row |
| Digest (`ai-summary`) | People with the same stops share a digest built without those cameras: tiles, counts and the model's sentence (`summary-audiences.ts`) |
| State summary | The items of the stopped cameras are left out for that recipient (`wordedFor`) |
| Grouped burst (`group-window.ts`) | The stopped camera's row is released alone and ended by the gate; the rest is summarised |

To a notifier group, a camera leaves such a message only when EVERY member stopped it.

A digest or a state summary is filed under one device that is not what it is about, so its row lists
the cameras it speaks for (`coveredDeviceIds`, `camerasOfRow`). A person who stopped ALL of them
still gets a row, which the gate ends, so the history can say why; no media is read for it.

The stop never reaches the alarm, `CameraStatus.switchedOff` or the camera switches: those read the
mute.

## A DELETED device leaves the rules — and never widens one ([D633](../decisions/adr-0633-a-deleted-device-leaves-the-notification-rules-but-never-widens-one.md), 2026-09-25)

Deleting a camera (or a delivery target) used to leave its id in every store
that named it. The centre now forgets it, and the shape of HOW is the part to
keep: the prune is destructive, and most reads cannot tell a deleted device
from one that is only gone for a moment.

- **Two doors, one bar.** `DeviceUnregistered` (only `removeDevice` emits it,
  after the row is gone — `decommission`, the respawn/rebuild path, never does)
  reaches `NotificationCenter.onDeviceDeleted` through a type guard in
  `wire-subscriptions.ts`. The rule-reload tick reconciles what the event
  missed: a candidate is an id missing from the last TWO **answered** directory
  refreshes (`NcDeviceDirectory.absentFromLastTwoAnswers` — a failed or EMPTY
  `listAll` is not an answer). Either way nothing is written unless this is
  the evaluating node, the rules and the prune ledger have loaded, and
  `deviceManager.getDevice` answers `null` (the `isDeviceDeleted` dep). A pass
  that would act on more than 16 subjects prunes nothing and WARNs.
- **Never widen.** A non-last id is removed. The LAST id of
  `conditions.devices` / `systemEvent.deviceIds` / timelapse or digest
  `deviceIds`, and a `deviceState` / `scene` gate on a deleted device, are
  KEPT and the rule is switched off — the kept id fails closed, and removing it
  is the operator's call (the pickers show it as "Device #id — removed"). An
  EXCLUSION (`conditions.devicesExclude`, D641) shrinks the other way: every
  dead id goes, the last one deleting the key, and the rule stays on — removing
  an excluded device widens the rule only by a device that can no longer fire. A
  `cap` step on a deleted device belongs to the Action, which the Actions
  surface prunes (D1028). Alarm `nonBlocking` lists and
  exclusions shrink, mutes are unset, and the device's battery and consumable
  alert rows are forgotten ([D636](../decisions/adr-0636-battery-alerts-are-authored-apart-and-an-unheard-raise-stays-pending.md) — the reconcile also looks at alert devices no
  rule names). Zones, liveness and history are untouched. The planner is pure: `device-prune.ts`; the writes are
  `device-prune-runner.ts`, and each one is made from the DURABLE row — re-read
  (`durable-reread.ts`) and re-planned immediately before its write, because
  CRUD is served on any node and this node's mirror can be a tick stale: a
  whole-row write from it would revert an edit saved elsewhere a moment ago.
- **Disable once.** `notification-center:device-prunes`
  (`device-prune-ledger.ts`) records each prune per (rule, field, subject). A
  last-id case already recorded is never acted on again, so an operator who
  switches the rule back on is not overridden on the next tick. It is also
  what `nc.listPrunes` (admin-only) serves: the admin editors and the viewer's
  rule / timelapse / digest screens say "Disabled on <date>: its last device
  (#id) was deleted" while the rule is still off (outcome `kept-disabled`;
  `kept` means the rule was already off and gets no banner).
- **Targets** (deleting one emits nothing) ride the same tick against
  the catalog the delivery path already CACHED (`NcDispatcher.catalogSnapshot`)
  — the prune never reads one of its own; each cache refresh is one answer (a
  generation). The catalog is a concat fan-out across providers, so it can be
  PARTIAL: a target is a candidate only when two consecutive
  answered catalogs lack it AND its own provider — remembered from an earlier
  catalog — answered in both. A target this process never saw, and a
  provider's last target, are therefore never pruned — said once per process
  (`referenced target is missing but cannot be pruned`).
- **Reads.** The evaluating node is the ledger's only writer and never
  re-queries it (it retries only a load that has not yet succeeded); any other
  node reads it at the `nc.listPrunes` request. The banner shows only while the
  rule is off AND untouched since the prune (`updatedAt <= at`).

Log lines: `deleted device pruned from notification rule` (INFO) and
`notification rule disabled — its last device was deleted` (WARN), both
`tags: { deviceId }` with `meta: { ruleId, kind, field, source }`; the target
twins carry `meta.targetId`. A refusal (row still there, second read failed,
not the evaluating node) is a DEBUG line — the next tick looks again.

## Batteries and consumables — authored apart, excluded by device, and never "heard" unheard ([D636](../decisions/adr-0636-battery-alerts-are-authored-apart-and-an-unheard-raise-stays-pending.md), 2026-09-25)

For two weeks no battery or consumable alert reached the operator while the
producer worked: the only rule carrying those kinds narrowed them with
`deviceTypes: ['camera']`, a filter written for liveness, and every battery on
the hub belongs to a sensor, a container, a vacuum or a mower. What changed:

- **Superseded by the device-events family
  ([D637](../decisions/adr-0637-a-system-rule-answers-one-family.md), 2026-09-25).**
  The viewer's dedicated battery section (`battery-rules.ts`) is gone: battery
  and consumable kinds are kinds of the `device-events` family (fourteen
  kinds since the tanks joined, D642), authored and listed in that family's
  editor and section alongside device/stream liveness, the switch and
  `detection-blind`. On the hub nothing
  changes — it was always an ordinary `system-event` rule, and still is;
  nothing is stored about the section or the family.
- **A warning in both editors** whenever those kinds meet a `deviceTypes`
  filter (`batteryKindsNarrowedByType`).
- **`excludeDeviceIds`** — "every battery except the thermometer that always
  reads 0 %". Include first, then exclude; a consumable subject
  (`consumable:<id>:<key>`) is excluded by its device id; the drop is named
  (`excludedBySystemEventFilter: 'excludeDeviceIds'`) and logged like the
  other filters.
- **An unheard raise stays pending.** `NcDeviceAlerts` emits through
  `consumeEventAndReport` and asks whether ANY rule matched. When none did,
  the row is put back to `lastNotifiedAt: 0` (`device alert matched NO rule —
  kept pending until the rules change`, INFO, `tags: { deviceId }`), and the
  reload tick re-offers the raise — same record id — when the rule set's
  fingerprint (`id@updatedAt`, in RAM) changed since its last offer, OR once
  per re-notify interval (hourly with reminders off): a raise refused only by
  a rule's SCHEDULE is heard when the window opens. A pending row never
  reminds, a slice write never re-raises it, and a pending episode that
  recovers sends nothing. Reminders are stamped as before.
- **The catalog** lists `device-battery-low/normal`, and a spec pins its
  system-event options to `NC_AUTHORABLE_SYSTEM_EVENT_KINDS`.
- **A subject's device is its SECOND segment** (`alertSubjectDeviceId`):
  `consumable:4385:wheel` → 4385. Reading the last segment had left consumable
  rows without their indexed `deviceId` and their log lines without the tag.

## A consumable is judged at each RULE's threshold, and tanks notify ([D642](../decisions/adr-0642-a-consumable-is-judged-at-each-rules-threshold-and-tanks-notify.md), 2026-09-26)

The operator: "default 15 %, but configurable on the rule". A rule at 25 is
told about a filter at 20 %, and a rule at 10 is not. When the filter later
reaches 8 %, the rule at 10 is told then. One episode per item cannot do
that: it opened at 25 and has nothing left to raise.

- **The threshold is `systemEvent.consumableLowPercent`** (1–95, absent = 15; 95 + the 5-point hysteresis is the most that can still recover).
  It is scoped by `systemEventFilterApplies` to the consumable pair and allowed
  only in device-events. The cluster setting "Low consumable at" is gone. The
  battery threshold, the reminder interval and the all-clear stay cluster
  settings.
- **One episode per (threshold, device, item):**
  `consumable@<threshold>:<deviceId>:<key>`. The thresholds are
  `consumableThresholdCensus` over the RAM rule mirror: every rule carrying a
  consumable kind, enabled or not, and the default when there is none. The
  event carries the threshold it was judged at. `systemEventExclusion` lets a
  rule hear only its own threshold (`excludedBySystemEventFilter:
  'consumableLowPercent'`), the same way an occupancy rule hears only its own
  count. A subject that no band judged (the tester's synthetic event) is not
  refused.
- **A mirror, not a read (D49).** Before the rule mirror has loaded, the census
  is `null`: readings are kept, and nothing is judged or written. A threshold
  that a rule gains is judged on the next reload tick from the last reading. A
  threshold that no rule asks for any more retires its rows only when two
  consecutive ticks agree. Retirement is silent, and each row gets a line
  tagged with its `deviceId`. A pre-D642 `consumable:<id>:<key>` row is carried
  over to the default-threshold episode instead of being announced again.
- **Every form, one signal ([D934](../decisions/adr-0934-a-consumable-of-every-form-is-one-low-signal-and-one-summary-section.md)).**
  Wear parts use threshold episodes; `supply` / `waste` / tank-form items use
  provider verdict on subject `consumable:<deviceId>:<key>` and emit only
  `device-consumable-low` / `-normal`. Wording follows `form` (part, tank,
  product, bin). Removed `device-tank-*` kinds are not parsed anymore ([D935](../decisions/adr-0935-the-device-tank-kinds-leave-the-schema.md)).
  A leftover `tank:<deviceId>:<key>` alert is not a battery: it is skipped, and
  closed when that key is seen as a consumable or by one boot sweep (D934).
  A `supply` item that carries a `level` and no `status` is judged from the
  level: 0 is empty, at or below `NC_SUPPLY_LOW_PERCENT` (10) is low, above is
  ok, an unknown level judges nothing (`supplyStatusFromLevel`,
  `supply-band.ts`). It applies to every device; an item that reports its own
  `status` is never judged from its level, and a `waste` item with only a level
  is still not judged. A fountain's `water` tank is such an item.
- **Held back from the served template catalog (mechanism; empty today).** The installed viewers parse
  `getTemplateCatalog` as a whole, with a strict kind enum, so
  `servedTemplateVars()` drops the kinds in `NC_TEMPLATE_HELD_BACK_SYSTEM_EVENT_KINDS` until
  the viewer mirrors them. The list is `[]` since viewer 1.0.728 (the D723 restart kinds were released on viewer 1.0.667). `check-nc-mirrors-in-sync.ts` reads that list as the
  viewer's allowance (it accepts only the literal `= []` as empty) and notes any held-back kind the viewer already parses.
- **`consumables` is `durability: 'restored'`**, so a wake-window reading (the
  Dreame mower's CMS counters) survives an addon restart.
- **A tank change counts once it has HELD** `NC_TANK_HOLD_MS` (60 s). It is
  confirmed by a later slice write or by the reload tick, with no timer of its
  own, so a sloshing float switch says nothing.
- **"Rules loaded" means a load that READ the store**
  (`DurableLedger.hasAnswered()`). A cold boot with the store down leaves the
  census `null`; it does not become "no rules", which would retire every
  episode.
- **The admin restores the held-back kinds from its own build**
  (`restoreHeldBackKinds`), so its picker offers `{{tank}}` and `{{deviceName}}`
  on a tank rule.
- **Release order is `@dominevo/server` first, and a wrong order is silent.**
  The bundles load on an older closure, but that closure's router strips the
  threshold and refuses the tank kinds. The admin's device-events editor probes
  the router (`hub-rule-schema-probe.ts`: `previewTemplate` with a tank kind)
  and warns when it is too old.

## Stream health events: one per device, and a battery sleep is not one ([D883](../decisions/adr-0883-a-sleeping-battery-camera-is-not-a-stream-outage-and-an-outage-is-one-event-per-device.md), 2026-10-18)

`stream.offline` / `stream.online` are emitted by stream-broker per DEVICE transition
(payload `camStreamIds` lists the profiles). The intake gate accepts `stale-timeout`
(mains) plus the battery failures `wake-timeout`, `connection-error` and
`battery-unreachable` as outages and `recovered` as the end; a battery camera's sleep and
plain wake never reach it, because the broker does not emit them. A `connection-error`
is held in memory for the same 120 s window before it is emitted
([D1048](../decisions/adr-1048-a-battery-connection-error-is-a-sustained-whole-camera-outage.md)):
a recovery inside the window cancels it, and no online is sent for an offline that was
never sent. A hold whose camera has gone back to sleep is dropped instead of emitted. A source failing while another source of the same camera delivers is not
the camera's outage. The system-event
subject is `stream:<deviceId>`; a multi-stream event renders the unprofiled sentence.
The centre then holds each accepted `stream-offline` for its own short window (`STREAM_LIVENESS_HOLDOFF_MS`, 15 s; the device window is 90 s, D1100, but a stream's offline has already waited the broker's 120 s stale window): a return inside it sends neither the offline nor the online.

A device liveness flip also waits for its integration (D1100, planning#718): an `unknown` `device-status` slice cancels the device's pending flip and parks any later one (`markNotReady` / `markReady` in `liveness-holdoff.ts`); the next answered slice arms it, comparing the live state with the last notified one. The log lines are `liveness flip cancelled` / `held` / `released`, each tagged with the `deviceId`.

## An alert reaches a phone only through a rule ([D890](../decisions/adr-0890-the-alert-centre-notifies-nothing-an-alert-reaches-a-phone-only-through-a-system-event-rule.md), 2026-10-21)

The hub alert centre (`packages/system/src/builtins/alerts`) sends nothing: no
push targets, no `metadata.push`, no critical-push settings. A `critical` or
`error` alert is announced on the bus and notified by a system-event rule on one
of three kinds (family `system`, group "Alerts"):

| kind | when |
| --- | --- |
| `alert-critical` | a critical alert OPENS (runner failed / refused, a degraded boot check, a recording location out of space, an expired sign-in, anything an emitter marks `critical`) |
| `alert-error` | an error alert opens (a separate kind: a rule opts in) |
| `alert-critical-resolved` | the critical alert is completed or dismissed. An `error` episode has no closing kind |

Template variables: `{{title}}`, `{{message}}`, `{{severity}}`, `{{category}}`,
`{{source}}` (addon / runner / node id the alert names), `{{node}}` / `{{nodeId}}`,
`{{actionUrl}}` (the alert's own action link, empty when it has none). The
`nodeIds` filter applies when the alert names a node.

**A registry the hub cannot reach is one such alert.** npm and Hugging Face
outages raise a `critical` alert `registry-unreachable:<npm|huggingface>`
(category `registry.unreachable`, source `registry`), so a rule on
`alert-critical` / `alert-critical-resolved` tells the phone and the recovery.
`RegistryReachabilityTracker` (`server/backend/src/core/updates`) has no clock:
npm is heard from the hub's addon sweep (one sweep is one probe: lookups made and
none answered), Hugging Face from the model downloads the hub process makes
(`setHuggingFaceReachabilityObserver`; a 404 is a missing file, a throw or 5xx is
an outage). It opens on the second consecutive failure when the first is at least
10 minutes old, and resolves on the first success. The alert text is English, as
for every alert-centre emitter.

**One notification per EPISODE.** The alert centre stamps `metadata.episodeId`
when an alert opens and keeps it through every re-emit while the alert is open
(whatever `createdAt` the emitter re-stamps); completing or dismissing it closes
the episode, and the next opening is a new one. Any stable alert id works — the
identity does not depend on the emitter. An escalation `error` → `critical` of one
episode is announced again, a downgrade is not.

**Bus event plus reconcile (D8, D11, D49).** `alert.episode`
(`EventCategory.AlertEpisode`, payload `AlertEpisodePayload`) is telemetry and may
be dropped, so `NotificationCenter` also reads `alerts.list` at boot (back-fill
phase `alertEpisodes`, after `liveness`) and every five minutes
(`reconcileAlertEpisodes`). `NcAlertEpisodeLedger` (`notification-center:alert-episodes`,
one durable row per notified open episode) is what makes both paths safe together:

- an open critical/error alert without a row is notified and gets one;
- an episode seen again (a re-emit, the other path) is a duplicate;
- a notified episode whose alert is closed gets `alert-critical-resolved` and its
  row is deleted; a resolution for an episode never notified says nothing;
- a bus edge that arrives before the boot load has been attempted is left to the
  reconcile; the reconcile never runs on a ledger the store has not answered, and an
  alert absent from the answer is never read as closed (rows older than 400 days
  go). A lost ledger write costs one duplicate of a still-open episode, never a
  lost notification.

A critical alert already open when its first matching rule is created is not
notified retroactively. If NC is down nothing notifies; the reconcile notifies
when it is back. The three kinds were held back from the viewer's catalog until its
OTA (viewer 1.0.728 installed; `NC_TEMPLATE_HELD_BACK_SYSTEM_EVENT_KINDS` is empty today, the mechanism remains).

### An alert notification carries the alert's own action

A RAISED episode carries `Alert.action` whole (`AlertEpisodePayload.action`; `actionUrl` stays for
`{{actionUrl}}`). The intake freezes it on the row (`systemEvent.alertAction`) and
`alert-action-buttons.ts` turns it into buttons at delivery:

- `href` → an open-URL action, ABSOLUTE, on the `publicEndpoint` role (`publicUrlBase`, D734 — never
  the `notificationTaps` app link, never `127.0.0.1`). An `app` and a `server` action are both
  `<origin><href>`. No reachable address, no action. A target whose kind has no buttons
  (`caps.actions: 0`) taps into it instead (`clickUrl`), unless the rule authored one.
- `invoke` → a background button on the D47 token plane, grant kind `alert-invoke`: the grant freezes
  `{addonId, action, input}`, a tap runs exactly that through `addons.custom`, once (15 min window).
  Dropped on a link-only target — a preview bot must not run it.
- a rule's `offerAlertAction: false` switches both off; absent means on. A resolved edge has none.

### A climate window notification carries a Spegni button (planning#975)

The `climate-window-watch` builtin raises `climate.window-open-while-running` on a climate that
keeps running while a linked window stays open. The NC subscribes to it and announces it as the
`climate-window-open` kind of the `device-events` family, so a DEVICE rule picks it like any other
device event kind (`{{minutes}}` is the alert time). Recipients are whoever that rule targets; no rule
ships by default. `climate-window-buttons.ts` mints ONE background button, `climate-window-off`, on
the D47 token plane, grant kind `device-command` (frozen device + vocabulary action id `climate.off`,
15 min window, one tap). A tap resolves the id through the action index (D983) at run time and
actuates the climate's `setMode off`; the cap, method and arguments never travel in the URL. Offered
on an OWNED target, when the node wires `actuate`. Turning the climate back on after the windows close
is the watch's own restore, not a second button. The kind was held back from the served template catalog
until the viewer mirrored it (`NC_TEMPLATE_HELD_BACK_SYSTEM_EVENT_KINDS`); viewer 0.1.58 does, so it is served.

### A notification sent by an automation carries the buttons its author wrote (planning#1102, D1155)

A `notify` step of an automation or an Action may store `buttons: [{ label, deviceId, actionId }]`, at
most three. They are not a second mechanism: `sendToExportedTarget` (the send path the Action runtime
and the generated automation code share) asks the NC for them through
`notificationRules.mintDeviceCommandButtons({ targetId, buttons })`, and `device-command-buttons.ts`
registers one `device-command` grant per button on the D47 token plane, the same grant, window (15 min)
and one-tap rule as the climate button above, which now builds its draft through the same
`deviceCommandDraft`. A tap is redeemed by the unchanged action plane and actuates the vocabulary action
(D983) on the frozen device.

A button carries no value: an action with open arguments is refused when the recipe is saved and again
at mint time. The mint answers `{ actions, dropped }`; a drop names its reason (`unknown-action`,
`action-needs-values`, `no-actuator`, `no-public-url`, `link-only-target`, or `mint-failed` when the call
itself failed), is logged with the device id, and appears in the run trace. A dropped button never stops
the notification. An authored button has no ownership gate: the operator picked the target and the
command per button.

### A device fault notification carries a Confirm button (planning#829)

A `device-attention-required` row freezes the fault codes of its episode (`systemEvent.faultCodes`,
from `metadata.faults`). `device-fault-buttons.ts` turns up to 3 of them into background buttons
`device-fault-ack:<code>` on the D47 token plane, grant kind `device-fault-ack` (frozen `faultCode` +
the row's device, 15 min window, one tap). A tap calls the device's own `error.acknowledgeFault`:
the integration clears or confirms that fault (Homematic: acknowledges the CCU service messages of
that code, or clears the WatchDog variable) and answers `acknowledged`, `not-active` or
`unsupported`; the last two show a refusal page, never "Done". Offered only on a RAISE, on an OWNED
target, when the node wires `acknowledgeDeviceFault`. Whether a fault is new is the alert
episode's (`deviceErrorEdge` + `NcAlertEpisodeLedger.admit`, D911/D1088): a button adds no dedupe.

A `server` href behind `access: 'admin'` (the Google "Sign in again") answers a phone browser with no
session by redirecting to `/login?next=<route+query>`; the login page honours `next` with a full
navigation, so the flow resumes after sign-in.

## A rule that cannot work says so ([D905](../decisions/adr-0905-a-notification-rule-that-cannot-work-is-announced-once.md), 2026-10-22)

On the reload tick, after the prune, `NcRuleHealthMonitor`
(`notification-center/rule-health.ts`) judges every rule:

| reason | when |
| --- | --- |
| `unparseable` | the last successful load skipped the row (`NcRuleStore.skippedRows`); the WARN `notification rule rows skipped as malformed` names it with its first Zod issue |
| `device-deleted` | the prune ledger has a `kept` / `kept-disabled` record for the rule and the rule still names that device |
| `target-deleted` | the same, for a delivery target |

The edges go on the bus as `notification.rule-broken` (once per rule per distinct
set of reasons) and `notification.rule-repaired`. The alert centre shows one
in-app card per rule (`nc-rule-broken:<ruleId>`) and closes it on repair, so the
operator sees it with no rule; the centre's intake maps both to the `system` kinds
`rule-broken` / `rule-repaired` (group "Notification rules", subject
`rule-health:<ruleId>`). A reading that is not available neither raises nor
clears. Verdicts are in RAM: a restart announces a still-broken rule once more.
On read, a stored `groupingSec` of 0 or less is dropped and one above the range
clamped, logged once per rule, so that one bad optional field no longer costs
the whole rule.

## A paired system event is ONE class ([D906](../decisions/adr-0906-a-paired-system-event-is-one-class-both-edges-on-an-instant-rule-the-bad-state-on-a-summary.md), 2026-10-22)

`NC_SYSTEM_EVENT_CLASS_SPECS` (`packages/types/src/notification/system-event-classes.ts`)
groups each "went bad" edge with its "came back" edge (stream offline / back
online, recording stalled / recording again, rule broken / repaired …). The
editors show one checkbox per class. Nothing new is stored: the rule lists edge
kinds.

| rule | a class means |
| --- | --- |
| instant system rule | BOTH edges. A stored rule with one edge is read as the class (`withSystemEventClasses`, on load and on every write; log `instant system rule read as its whole event class — both edges`) |
| scheduled state summary | the bad state at the scheduled time; never widened, no recoveries. Recording health, storage space, critical alerts and rule health have no state source in the summary and the editor says so |

## A system rule may send a STATE SUMMARY on a schedule ([D647](../decisions/adr-0647-a-system-rule-may-send-a-scheduled-state-summary-instead-of-an-event.md), 2026-09-26)

A `device-events` or `system` rule chooses its DELIVERY
(`systemEventDelivery`, a top-level rule key):

| value | what the rule sends |
| --- | --- |
| absent / `{ mode: 'instant' }` | one notification per event — every rule before D647 |
| `{ mode: 'summary', schedule }` | nothing per event; at the END of each window of `schedule`, one notification with the CURRENT state of its kinds |
| `{ mode: 'summary', schedule, split: 'section' }` ([D698](../decisions/adr-0698-a-state-summary-may-send-one-notification-per-section-and-a-restart-never-moves-since.md)) | the same, but ONE NOTIFICATION PER SECTION with something to say; `split` absent (or `'rule'`) is the one combined message |

**Modes ([D1019](../decisions/adr-1019-a-system-rule-speaks-at-up-to-three-moments-activation-deactivation-schedule.md)).**
The table above is what is stored on a rule nobody saved since; every
`device-events` / `system` rule is READ (store load and every write) as
`{ mode: 'modes', onActivation, onDeactivation, onSchedule?: { schedule,
grouping } }` — any combination of: the bad edge and every single-edge kind
(activation), the recovery edges of the selected classes (deactivation), and the
state summary (schedule). `systemEventDeliveryModesOf` is the one reader and
`instantKindsOf` the set the engine speaks for at once: a match outside it is
held for the summary when the rule has one (`heldForSummary`), and otherwise
dropped with a debug line (`excludedByDeliveryMode`). A new rule is activation
only; an existing one keeps its old behaviour (migration
`system-event-delivery-modes`). Cluster `alertNotifyRecovery` OFF still silences
battery and consumable recoveries (D934's episodes), whatever a rule asks. The
rule's active-hours `schedule` and `actions` apply to the instant sends; they are
refused only on a schedule-only rule. Test: `nc.testRule` tests the event, or the
summary on a schedule-only rule, or on `summary: true`.

The alarm stays instant. `systemEventDeliveryProblems`
(`packages/types/src/notification/system-event-summary.ts`) is the one verdict,
read by the save guard (`rule-summary-guard.ts`, both save routes) and by the
admin editor: refused on the alarm and `mixed` families, on a non-system rule,
and beside an active-hours `schedule` or `actions` (a summary never matches an
event, so neither would ever do anything).

**What it says.** One block per section — the D637 kind GROUPS
(`state-summary/state-model.ts`): devices offline or switched off, streams
offline, low batteries, consumables, cameras detecting nothing, nodes
with problems (offline / cannot infer), addons stopped (crash-looped runners),
addon updates, server updates (server and container). Addons stopped and addon
updates are two groups since [D708](../decisions/adr-0708-a-system-summary-sends-addons-stopped-and-addon-updates-apart-and-a-crash-loop-closes-on-the-runner-state.md) — a crash and an update are acted on
by different people, and a split rule sends them as two pushes. A section is
reported when the rule selected any kind of its group, so a rule saved with the
old kinds needs no migration. The two update sections are worded ONE HEADING
PER NODE (`summary.node.heading`, the node directory's name), the hub first,
then by name; the lines under a heading do not repeat the node. Backups and exports have no section: a completed job is not a state
(the preview names them in `excludedGroups`). Every item is judged by the RULE —
`evaluateRule` on the raise the instant path sends for that state, the rule's
kinds widened to its sections and its filters untouched (`deviceIds`,
`excludeDeviceIds`, `deviceTypes`, `nodeIds`, `packageNames`, the per-rule
consumable threshold of D642). A muted camera is left out. A cleared state is
absent. A section whose mirror has not been read says **unavailable**, never
nothing (D49/D315). Nothing open and every section read sends NOTHING:
`state summary has nothing to report — not sent` (INFO).

**Where the state comes from** (`state-summary/state-sources.ts`) — the mirrors
the instant raises read, RAM only on the schedule (D447):

| section | mirror |
| --- | --- |
| battery, consumables | the open alert episodes (`NcDeviceAlerts.openEpisodes`, durable rows). A battery whose reading has not arrived is worded with `system.device-battery-low.body.unmeasured` — no percentage, and not the binary sentence (D393). A leftover `tank:` subject is skipped and closed by the D934 sweep; it is not a battery line |
| devices offline, nodes offline | the liveness ledger, past the 5-minute hold-off the instant path waits too |
| switched off, streams, detecting nothing, cannot infer, crash loops, updates | `notification-center:system-state` (`state-summary/system-state-ledger.ts`) |

The system-state ledger is fed by the intake (`onSystemEvent`) and keeps one
row per OPEN state. What closes a row is read from the RAW event, BEFORE the
intake's gates (`observeRawEvent`), because a fact that owes no notification
can still end a state:

| row | closed by |
| --- | --- |
| stream offline (one row per DEVICE, `stream:<deviceId>`) | ANY `stream.online` — a recreated broker's `first-packet` one included, which the gate drops |
| switched off | `device-enabled` |
| detecting nothing | a DETECTION on that camera |
| update available | the next LIST for that (target, node), which REPLACES the node's rows — an empty list clears them. A check with news sends it as `update.available`, one without as `update.snapshot`, which is state and never a notification; also `addon.updated` / `server-updated`, and the proof below. The row of a container image is closed only by its own list |
| crash-looped runner | `addon.started` / `addon.restarted` of one of its addons on that node; the node's liveness edge; a server update on it; the RUNNER STATE read once per summary (D708 — `core-blocks.list` for a `core-block-<id>` runner, `nodes.getNodeAddons` for the rest): only a positive "running" closes, a failed read changes nothing (`runner-recovery.ts`). A core block emits no `addon.started`, so before D708 its row never closed |
| node cannot infer | the balancer placing a camera on the node (`pipeline.camera-assigned`, not pinned — placement skips a node that cannot infer); the node's liveness edge |

**An update row is proved before it is listed (planning#1678).** Before each summary, preview and
test, the nodes that hold a standing addon or server row are asked what they have installed: the
same question the rollouts ask (`NcUpdateRollouts.proveStanding`). A row whose version the node
already has is closed, with one info line
(`state summary: updates the nodes already have are closed`); a node that does not answer keeps
its rows (D49).

**A released image is said once ([D1298](../decisions/adr-1298-an-image-is-compared-with-the-newest-released-image.md)).** At once to a rule that is
told at once, else in its first summary, and in no later one (`dropped: said-once`). This holds
per recipient. When a message naming the image is stored in the outbox, whichever path built it,
the rule's row in `state-summary-stamps` keeps, per node, the version and the outbox row of each
recipient (`saidImages`). Whether it was said is then read from that outbox row
(`said-images.ts`): waiting or really sent, yes; dead, replaced by another rule, silenced by a
snooze or gone, no. So nothing has to take a mark back, and a restart changes nothing. A
recipient who is owed the image gets it in the next summary, and the others get that summary
without it, or none when nothing else is in it. An event that was lost, a window that was missed,
a node directory that did not answer or a send time that was edited leave the image owed too. A
preview, a test and a refused row leave no mark; a mark that could not be written says the image
twice, never zero times. Before the outbox drops its old rows, what they say is written on the
mark (`settleSaidImages`). The marks go with the rule. The row of the image stays
open, and the Cluster page shows it, until the image is replaced. An event without
`releasedImage: true` comes from a server that still compares its baked closure with npm: it is no
news, and its old rows are closed at boot.

**Every row is reconciled before it is listed** (the D8 reconcile,
`state-sources.ts`): a device item only while the device exists in the device
directory; a `device-state` (offline / switched-off) item only while it is
**not** an accessory (`parentDeviceId` set — the liveness filter); an
"offline" one only while the device manager does not call it online. Battery,
consumable and tank alerts are **not** accessory-filtered: a Dreame vacuum
that is a child of its container still owns those episodes (2026-10-05: the
broader filter dropped every tank line of the evening summary while the
episode was open). A node item (offline, cannot infer, crash loops, updates)
only while a COMPLETE `nodes.directory` — read once per summary, never
`nodes.topology` (D315) — knows the node, and an "offline" one only while it
does not call it online. An unanswered directory makes its sections
"unavailable", never a guess. A deleted device's open states leave with it
(the D633 prune port).

**Available and installed read apart (planning#1678).** A message about updates and nothing else —
a summary, one of its sections, a grouped burst — is titled by `updateTitleOf` (`update-title.ts`):
"2 updates available", "4 nodes updated to 0.1.134", "5 updates installed", or both counts,
"2 updates available, 1 installed". Every row says how its update stands (`update.outcome.*`).
With both in one message the headings are "Available" and "Installed" instead of the nodes, and
each row names its node. The drawing and the plain text are built from the same groups
(`update-list.ts`). A title the operator worded before still wins: `formerTitleKey` names it, as
`formerBodyKey` does for the body. A package only an agent has is named by that agent
(`packageDisplayName` of `nodes.getNodeAddons`).

**When.** The send time is the END of a window, as for the fixed-time
digest — COMPUTED, not scanned (`scheduleTransitions` in `@dominevo/types`, shared with every
other scheduled producer, D1291): each window's
start and end minute on each day of the range is a candidate, converted in the
schedule's timezone (`zoned-clock.ts`) and VERIFIED with `isScheduleActive`, so
the decision is O(windows × days), not O(minutes) (a minute scan of a weekly
rule cost ≈ 400 ms per tick). The next close is computed once per arm or stamp
and cached; `isScheduleActive` keeps one formatter per timezone. A window is
owed by its CLOSE: a rule armed in the middle of a window is sent at its end. The admin authors "send at HH:MM on days …" and stores each send
time as a one-minute window that ENDS at that minute
(`scheduleForSendTimes`); a schedule that is not a list of send times is shown
raw. The scheduler (`state-summary/state-summary-scheduler.ts`) rides the
rule-reload tick. `notification-center:state-summary-stamps` holds, per rule,
the last window sent and the floor (`armedAt`: turning summary on, or changing
the schedule, never sends a window that closed before). A window closed while
the process was down is sent LATE within 3 h, and past that it is MISSED —
stamped and logged at WARN. The stamp is last: a failed enqueue is retried on
the next tick.

An open TANK is worded by the band it was raised as — the alert row keeps it
(`detail`) — so a restart does not turn a full dust bin into a low one.

**Split per section (D698).** With `split: 'section'` every section that has
something to say — its items, or the sentence that it is UNAVAILABLE, worded
exactly as the combined text words it — is its own row, record id
`state-summary:<ruleId>:<windowEndMs>:<sectionId>` (the dedup key per section:
a replayed window sends each section once, and the stamp is still last). A
read section with nothing open sends nothing. The row's title and body are
`system.state-summary.section.{title,body}` — `{{summarySection}}: {{summaryCount}}`
(e.g. "Nodes with problems: 1"; a section of updates is titled by how they stand, see "Available and installed" above) and the section's LINES (the title already names the section, so the body
does not repeat the heading). `{{summarySection}}` is the section's name (on a
combined row: every section it reports, comma-joined); the section's own
variable (`{{summaryBattery}}`, ...) carries its block and every other section
variable is empty on that row — so a custom body naming only one section
variable gets `{{summaryText}}` appended on the OTHER sections' rows
(`withSummaryBody(rule, section)`), and the admin and the phone warn before the
save. `systemEventSummarySplitOf` (`system-event-summary.ts`) is the one reader.
A section row carries the rule's first selected kind OF THAT SECTION
(`sectionKindOf`, D708 — it used to carry the rule's first kind, so every row
tapped where the first kind did) and taps through to the section's page
(`SUMMARY_SECTION_PATHS` in `system-event-tap-url.ts`): nodes and server
updates → `/system/nodes`, addon updates → `/system/addons`, unscoped; other
sections tap through their kind.
Changing the split while a window is being retried can send that window in
both shapes (each shape has its own record ids) — an edge, not guarded.

**How it is delivered.** An ordinary system-event outbox row,
`state-summary:<ruleId>:<windowEndMs>` (the dedup key — a restart cannot send
a window twice), through `buildEntries`: the rule's targets, template, snooze,
retries, history. The words are frozen at enqueue (like the digest's). Users
fan out to ADMINS only: the row files under the system device, and a narrower
grant must not receive device names it cannot open — a rule that reaches no
target that way says so at WARN. A custom body that names none of the
summary's content (`templateCarriesSummary`) gets `{{summaryText}}` appended
(WARN), and the admin editor warns about it before the save. The row's kind is the
rule's first kind (a split row: its section's, above) and `data.stateSummary`
says what it is; `{{eventKind}}` is empty on it. HISTORY renders the title with
the dispatcher's own recipe and variables (`renderRowTitle`, D708) — it used to
fill it from the frozen params alone and read ": 17" where the phone read
"Stato: 17".

**Instant rules are untouched.** A summary rule that matches an event pushes a
`matched`, `heldForSummary` outcome and sends nothing — so a battery raise only
a summary rule covers is HEARD (not kept pending and re-offered hourly, D636),
and another instant rule on the same kind fires as before.

**Template variables** — `{{summaryText}}` (every block), `{{summaryCount}}`,
and one per section (`{{summaryBattery}}`, `{{summaryDevices}}`, ...), declared
with `systemEventDeliveries: ['summary']`. A per-event variable (a device, a
percentage) is not offered on a summary rule (`templateVarDeliveryApplies`).
The served catalog HOLDS BACK the summary vocabulary whole
(`isHeldBackTemplateVar`) — an installed viewer ignores the axis and would
offer it on every instant rule — and the admin restores it
(`restoreHeldBackVars`).

**`{{item}}` and the title of a summary (planning#1256).** `{{item}}` on a summary is
the localized names of the items it covers, comma-joined, de-duplicated, in the
order the summary lists them (per section on a split row). The TITLE of a summary
is the rule's authored title; with none, the rule's NAME when it carries
placeholders ("Sostituire {{item}}" sends "Sostituire Acqua"), through the same
`titleTemplateOf` the history uses; a plain name keeps the catalog's
"Consumabili: 1". An instant send and a grouped burst are unchanged.

A rule that does not hear the recovery edge (`onDeactivation: false`) never sends
it on the live path (`consumable-recovery-gate.spec.ts`).

**Preview.** `notificationRules.previewStateSummary` (admin) answers the summary
a saved rule or a draft would send now, sending nothing — with `split` and the
`rows` it would send (one per section on a split rule; optional, so an older
hub's answer still parses, and the admin names a hub that answers without
`split` as one that cannot split yet).

**Test (D698).** `nc.testRule` on a summary rule does NOT inject an event (a
summary rule sends nothing per event, so that test could never deliver). It
builds the summary NOW — the per-camera mute bypassed, as every rule test
bypasses it; a summary has no cooldown — and enqueues it through the ordinary
outbox, split as the rule is, under `state-summary-test:<ruleId>:<nowMs>`
(`:<sectionId>` per section) with the `synthetic` origin, so the body is
marked `[TEST]` and no real window's id can collide with it. Stamps are not
touched. Nothing to report sends nothing and is ANSWERED
(`droppedBy: 'nothing-to-report'`, every section's read in
`stateSummary.sections`); both editors say so. The admin's Delivery
control shows it; an older hub without the method is named as "update the
server first" — its router would also strip the field at save, and the rule
would stay instant.

**Viewer.** The phone authors the delivery (`SystemEventDeliveryField`) and,
since D698, the split ("One message" / "One per category"); its rule mirror
keeps `split` (`nc-rule-mirror-parity.spec.ts` against the published types),
every schedule or time-zone edit keeps it, and its Test now answers a summary
rule per category. The phone has no preview.

**One consumable is one plain sentence (planning#1498).** When the whole summary is
exactly one item, in the consumables section, and no section is unavailable, `{{summaryText}}`,
the section's variable and the per-section body carry a sentence with no heading, device line,
bullet or newline (speaker targets read it aloud): "Empty since yesterday at 21:10.", "At 7%,
running low since yesterday at 08:17.", and for a refilled form "Last refilled on Saturday." (Italian: "Serbatoio vuoto da ieri alle 21:10. Ultimo riempimento sabato.", "dal 12 dicembre", "dall'8 dicembre"; a tank is worded "serbatoio" because the items using it differ in gender). The
moment it ran out and the last refill come from `device-history`
(`cap:consumables.items[].level`, scope = the item key; a raw read of 7 days and an hourly
rollup of 90 days, read through `ctx.api` before the text is built, bounded at 2 s). Raw points
are purged past their retention (`rawDays`, 7 by default, set per cluster or per device), and a raw
read of a longer window answers what is left without saying it was cut, so the two reads are
joined into ONE sequence with no gap: the rollup up to the first raw point (or the whole window
when a value held before it proves raw reaches back), then raw. A rollup bucket that overlaps raw is
left out; one before it can carry a real refill. An empty run that starts at the first reading
anyone knows has no known start (older points were purged) unless an earlier reading, rollup
included, was not empty; then no "empty since" is worded and the sentence says "flagged since". An unreadable, missing or slow
history is logged with `tags: { deviceId }` and the sentence uses the episode start worded as
"flagged since" (it is when the item went LOW, never when it ran out). A rule pinned to one device
and one consumable key names nothing; any other rule starts with "Device, item:". `when-text.ts`
holds the day wording (today, yesterday, weekday inside a week, day and month, on the zone's
calendar). With two or more items the overview is unchanged except that an item measured at 0%
(or reporting `empty`) reads empty, not "almost empty".

**Where "since" survives a restart (D698).** The liveness and system-state
ledgers load late in the boot back-fill, and every provider re-announces its
devices at boot. An observation made before a ledger's load ANSWERED used to
seed a row stamped "now" and persist it write-behind over the stored row —
five sensors offline since 10:36 read "since 19:43" (the restart) on the hub.
`boot-window-rows.ts` now holds such an observation provisionally (never
persisted), and the settle merges it: a stored row with the same state (or
kind) keeps its timestamp, fresh params are taken, a different or absent fact
is written with the observation's time (a lower bound — the true moment is
unknown). A CLOSE heard in the window (a stream back at boot,
`server-updated`) is replayed against the loaded rows before the merge. The
window closes at the settle, not when the load answers. `boot window settled`
(INFO) says how many rows were kept, written and replayed.

## The alarm's sensor table: every opening, its state, and the one switch ([D636](../decisions/adr-0636-battery-alerts-are-authored-apart-and-an-unheard-raise-stays-pending.md), [D697](../decisions/adr-0697-an-alarm-mode-inherits-every-delay-it-does-not-set-and-a-switch-writes-one-membership.md))

The candidate set is unchanged from the picker it replaced (D636): every device
bound to `contact`, `cover` or `lock-control`, plus what the hub read under any
mode, plus what is already listed; a camera is never offered. Which devices are
openings is ONE targeted, ids-only read, `deviceManager.listDeviceIdsByCaps` (the
`getAllBindings` pass run server-side, only ids shipped); names come from the
targeted `listAll({ deviceIds })`. D697 replaced the mode card's checklist with a
**table per mode**: one row per candidate, with its current state, whether the
arm check looks at it, and a **switch** — ON means "blocks arming", OFF means the
device is on the mode's non-blocking list. A press sends ONE `nonBlockingEdit`
for ONE device; the page allows one write in flight and refuses a second in
words naming the first. The answer is checked with `alarmPatchLanded`, so a hub
that strips the key and answers success is reported as "the hub did not apply
this change" instead of as saved.

**The states come from `getAlarmSensors`**, an admin cap method on
`notificationRules` with a twin on the `nc.*` bridge (`nc.getAlarmSensors`, for
the viewer). It is a SEPARATE read from `getAlarmConfig` on purpose: that one is
polled every 2–15 s and the household set needs a whole-fleet bindings pass,
while the client already holds the ids (60 s staleness) and asks for exactly the
ids it draws. The hub classifies each id in `alarm/alarm-sensors.ts` through the
classifier the arm check is built on (`classifyToldOpening`), so the table and the
arm cannot disagree about a state. The arm check adds one thing: a device that does
not answer is not believed (D1311), while the table shows its last state beside "offline". Its cost is one runtime-state
read per id, 8 in flight (`readAlarmOpenings`); the client splits the ids into
calls of at most `NC_ALARM_SENSORS_MAX` (500), in sequence, and polls every 15 s
(every 5 s only while a countdown or the siren runs). There is no log line per
call: one WARN when no asked id answers at all, one INFO when answers return
(`NcAlarmSensorsReadLog`).

**Only an answer says "closed" (D315).** Each state cell is one of: checking
(not yet answered), read failed (said once above the table, with Retry),
**the hub is too old**, open, closed (each with an offline marker and the hub's word,
shown in the operator's language by `alarm-state-word.ts`; an unknown word stays raw),
unknown (`read-failed` / `unknown-word` / not in the answer), not an opening, or
"Removed" (a listed id the device list no longer holds stays a row until the
operator switches it off the list, D49). "The hub is too old" is claimed from the
refusal text that NAMES the missing method and nothing else
(`alarmSensorsHubTooOld`, three wordings: older viewer path, older host, newer
host with an older post-analysis); a timeout is a failed read and is retried,
while an older hub is not polled again. A switch press on an older hub is a different
case: the host strips the unknown key and answers success, which is exactly what
the landed check catches.

**The coverage column EQUALS the arm check.** `alarmCoveredDevices` reads only
the ids an ENABLED rule of the mode NAMES. A device covered only by an
all-devices rule is never read by the arm check, so the table says "covered by an
all-devices rule — the arm check does not read it" instead of showing it as
covered; a device no rule of the mode names says "never blocks this mode". A skip
(`NcAlarmSkipReason`) mutes notifications but does not stop the arm check, so a
skipped device still blocks arming and is shown as checked, with the reason. The admin's older `coveredBy`
helper reads the opposite way and is not used for this column.

**A sensor no rule of the mode covers is not a row** (operator ruling 2026-10-02,
[D697](../decisions/adr-0697-an-alarm-mode-inherits-every-delay-it-does-not-set-and-a-switch-writes-one-membership.md)).
`alarmSensorRows` (the byte-shared model) drops it, and that includes a device
covered ONLY by an all-devices rule. Three exceptions: a sensor the mode's
non-blocking list still holds is shown, muted and labelled "Not checked by any
rule of this mode — listed as non-blocking; switch it on to remove the entry" (D49:
no invisible stored entry); a removed id stays a row; and when nothing is left the
card says "No sensor is covered by a rule of this mode" — only once the household
scan has answered (`alarmSensorTableState`, D315). Uncovered sensors are not
counted in "N rows hidden by filters".

The table is filtered by the same Type / Zone / Location filter set as the device
picker (see `ui.md`, "A device selection is ONE smart picker").

This read used to also feed the viewer's now-gone battery section pickers
(`battery`, `consumables`). Since
[D637](../decisions/adr-0637-a-system-rule-answers-one-family.md) folded
battery/consumable kinds into the `device-events` family, that family's
include/exclude device pickers read the general fleet catalogue
(`useDeviceCatalogue`, the same `fleet` source every other device-events
filter uses) instead of this narrower, caps-scoped read.

## Notifier credentials — who can reach them ([D634](../decisions/adr-0634-notifier-credentials-are-admin-only-and-a-stored-secret-never-follows-a-new-destination.md), 2026-09-25; hydrate 2026-10-04)

A target's form discovers its own options ([D981](../decisions/adr-0981-a-notification-target-picks-a-broker-and-fetches-its-own-options-inside-its-form-there-is-no-mass-discovery.md)).
A broker kind declares an `instance-select` field (existing brokers plus "Create
new...") and a `select` with `discoverOptions: { kind, dependsOn }`; the form
calls `discoverTargets` only once every `dependsOn` field has a value, and
falls back to free text with a loading, empty or error line. There is no
page-wide "Find devices". `iconUrl` on the descriptor is the brand mark the
picker and the list show.

A target's `config` holds its secrets (bot tokens, API keys, ntfy passwords,
webhook header values, the webhook `url` itself). The rules that keep them
where they were typed:

- **Only an admin reaches a target.** A target is an instance of the function cap
  `notification-output` (D1013): it is listed, created, edited, switched and deleted through
  `integrationInstances` (every method `auth: 'admin'`), by the admin page's `InstancesTable`
  (`NotificationTargetsPanel.tsx`) and the pickers (`useInstancesOfCap('notification-output')`,
  `use-notification-targets.ts`). The cap's target CRUD methods are gone: it keeps `send`, `testTarget`,
  `discoverTargets` and `probeTargetConfig`, plus `listTargetKinds`, which stays only as a baseline
  note (follow-up: fold the kind descriptors, `destinationKeys` included, into the instance kinds).
  The notifiers addon keeps `nc.listTargetKinds` (`nc-target-actions.ts`) for the viewer's add
  form: a viewer session may not call `notification-output`. A user's own targets are
  `integration-instances` of `notifiers`, caller-scoped (D1013). The five `nc.*MyTarget*` delegates
  were removed on 2026-11-12 (viewer 1.0.698 uses that door). A save-time rule that a kind needs
  (the Echo kind refuses a blank or ambiguous Echo/account and pins the account) rides on the
  instance write, through `validateWrite`. The targets live in one record kind per adapter
  (`notify-<kind>`), written by the facade `NotificationTargetStore`, and every `settingsStore`
  method is admin-only too. The notification centre and every other addon are unaffected:
  an addon's `ctx.api` cap call is resolved to the provider directly and never enters the tRPC
  router, so the tier gates sessions and tokens, never addons. An addon that needs the targets
  reads them with `listNotificationTargets(api)`, whose `unreadable` holders it must treat as
  "unknown", never "absent" (D315).
- **An instance read shows a secret as a view, never text.** A stored secret reaches the form as
  `{ $secret, v, set }`; the form reveals it by ref through the audited `keychain-admin.reveal`,
  and a view sent back untouched keeps the stored secret. The edit dialog is the generic instance
  editor, so there is no separate hydrate / mask step for targets.
- **The marker keeps a secret only on the road it already had.** `mergeSecrets`
  restores a redacted / omitted secret only when the kind and every field in
  the adapter's `destinationKeys` (server / base URL, instance id, chat,
  bucket) are unchanged; otherwise the save fails with
  `SecretRestoreRefusedError` ("re-enter the secret when changing where this
  target sends"). Without it, an edit of `serverUrl` alone re-pointed a stored
  token and the next `testTarget` delivered it to the new host. A new adapter
  must declare `destinationKeys` — a NON-EMPTY tuple, and
  `secret-restore-guard.spec.ts` runs every registered adapter through the
  refusal and fails on any address-shaped field left undeclared. "Unchanged"
  is judged on the EFFECTIVE destination (`destinations.ts`): absent is the
  schema default, a field hidden by `showWhen` routes nothing, zentik
  `userIds` compares as a list whatever its spelling — so a no-op edit saves.
  The kinds PUBLISH `destinationKeys` (`listTargetKinds`), and the admin
  editor asks for the secret only when one of them changed.

The same secrets had two other doors, closed in the same decision: the
`storage` byte methods (a backup archive holds the settings database) are
admin-only, and `addonSettings.get*Settings` redact password / `secret`
fields for a non-admin.

Send failures are returned and logged through `stripUrls` (`provider.ts`): a
transport error names the url it dialled, and for Telegram (token in the path)
or Discord (the URL is the secret) that url is the credential.

`smtp-nodemailer` also owns the INBOUND side: the `smtp-inbound` broker kind (a `mailboxes` record
per listener), which devices mail alarms to ([D999](../decisions/adr-0999-inbound-camera-alarms-ride-existing-planes-smtp-is-a-broker-kind-http-is-the-addon-data-plane.md)).
It is not part of the outbox: a received mail is a `broker.message` event a consumer turns into its own
signal (Reolink: a motion event).

### An email target sends with ONE linked sender ([D1013](../decisions/adr-1013-one-instance-model.md))

An email target names the instance that sends its mail in `sendWith`, an `instance-select` link to
the function cap `smtp-provider`. Two kinds of instance serve it: an SMTP relay of
`smtp-nodemailer` (a `relays` record, `functionCap: 'smtp-provider'`) and a Google account of
`google-services`, whose kind declares `alsoServes: ['smtp-provider']` (`kindServesCap`). The
picker lists both, and a "Create new…" beside it adds a relay or signs in a Google account in
place. Each option names the sender's status as its provider reports it ("Signed in",
"Not signed in", a relay's last probe), so a sender that is not ready says so before it is picked.
The targets table badges each email row with the linked sender's icon, its name on hover.

At send time the adapter resolves the link to the addon that holds the instance and calls that
addon's `smtp-provider.sendEmail` with `instanceId`. There is no fallback: a link to an instance
that no longer exists is refused by name (`notifiers.email-sender-gone`), a target with no link is
refused (`notifiers.email-sender-required`), and Gmail sends from exactly the account the link
names, never another signed-in one. Because the link is declared (`describe().links`), the hub
refuses deleting a relay or an account an email target still sends with.

An email carries up to three images, five megabytes in all. The notifiers addon fetches those
bytes the same way the other image notifiers do, then offers them to the sending addon over
`ctx.peerBytes` (D613) — they are not a byte field on `sendEmail`. Gmail and the SMTP relay build
one MIME body from that offer. An HTML mail shows each image inline under the title and body and
above the click link (`multipart/related`, `Content-ID`). A text mail attaches the file. A fetch
that fails or exceeds the cap still sends the mail, and the omission is logged with `deviceId`
when the notification has one.

Targets written before `sendWith` pinned a provider (`smtpAddonId`) and optionally a relay
(`smtpInstanceId`). The `email-send-with` migration (`packages/addon-notifiers/src/migrations/`) <!-- drift-ok -->
rewrites each such row to a `sendWith` link, keeping its recipients, switch and owner:

- a pinned relay links that relay;
- a provider pinned alone links the instance the old send path would have used: among the
  provider's usable instances (enabled and reporting `ok`, or reporting no status — a sender in `unknown`, such as a signed-out Google account, is skipped), the one whose address matches the
  target's `from`, else the first usable one. A signed-out account is never pinned;
- a provider that is not registered yet (it boots after the notifiers) or whose instances cannot be
  read FAILS the step, which is retried on the next boot;
- a provider with no usable sender leaves the row as it is, still sending through its old pin.

Until it is migrated, a legacy row keeps sending through its pin, stays writable (a switch or a
rename is not refused for a missing `sendWith`), and its `smtpInstanceId` still counts as using
that relay in the admin UI.

Every target kind can be tested from the editor, before it is saved. A kind with a credential
probe runs it; any other kind, email included, SENDS the canned test notification to the
destination typed in the form, which is why the button reads "Send test message" and says it
delivers a real message.

## The media policy

One rule states what a notification carries. All of it is optional; the defaults
are what a phone notification should be.

| Field | Meaning |
| --- | --- |
| `image` | the picture ([D897](../decisions/adr-0897-a-notification-picture-is-one-mode-rendered-once-from-the-clean-frame.md), [D1249](../decisions/adr-1249-a-rules-picture-is-the-clean-frame-a-crop-or-nothing-and-only-the-debug-tools-draw.md)): `clean` · `crop` · `none`; absent = `clean`, whatever the kind. A sound has no `crop`; a system event ships no picture at all, an alarm its source rule's |
| `wakeSleepingCamera` | sensor rules only: may the rule wake a sleeping battery camera for its linked still ([D998](../decisions/adr-0998-a-notification-that-needs-a-sleeping-battery-camera-wakes-it-once-by-the-rules-leave-and-waits-bounded.md)); absent = yes, `false` opts out |
| `gif` / `clip` | also attach a GIF / MP4 around the event |
| `clipPreRollSec` / `clipPostRollSec` | the window; absent = **4 s / 6 s**, `NC_CLIP_PRE_ROLL_DEFAULT_SEC` / `NC_CLIP_POST_ROLL_DEFAULT_SEC` in `@dominevo/types` — ONE owner, resolved by the NC at dispatch and by the clip-ring retention ask (D654), and shown by the phone's rule editor, which stores an equal value as absent. The schema declares NO Zod default, so a rule that never chose follows the hub's |
| `profile` | stream profile the footage is cut from; absent = the cheapest |

### One picture, one stage, rendered from the clean frame (D897, 2026-10-21)

**Since [D1249](../decisions/adr-1249-a-rules-picture-is-the-clean-frame-a-crop-or-nothing-and-only-the-debug-tools-draw.md) (2026-12-24) nothing is drawn on a rule's picture.** A rule chooses `clean`, `crop` or
`none`. The `scene-boxes` mode, the zone overlay and the path below are options of the outbox ROW
(`NcRowImage`, `mediaShowTriggerZone`, `mediaShowSubjectPath`) that only the debug still sets
(`dispatcher.ts#debugStillRow`), plus rows queued before the upgrade.

`attach` × `frame` × `zoneCrop` are gone as authority. They picked a STORED kind
(`best` ended in the boxed `firstFrame`), so one rule shipped a crop on one event
and a boxed scene on the next. Now every still — every rule kind, a linked
camera's extra still, a mosaic tile — goes through `notificationImage`
(`notification-center/notification-image.ts`):

1. the dispatcher picks the CLEAN source frame of the moment
   (`cleanSourcePreference`: `keyFrame` → `keyFrameSmall` → `sceneFrame` →
   `lastSceneFrame` → `fullFrame`), filtered by MOMENT and PLACE below;
2. the stage renders it by mode:
   - `scene-boxes` — the subject outlined thick in the accent colour, every other
     track visible on that camera at that instant outlined thin, each captioned
     with the class vocabulary in the hub's notification language
     (`eventKindLabel` — "Persona 91%", "Cane 87%"). An identity or a plate is
     drawn as written. A class the vocabulary does not know stays the wire id.
     The hub has one language for every recipient of a row, so the picture is
     rendered once and reused; the language is part of the memo key. A stored
     tile that already has a box burnt in (`annotated-source`) ships as stored:
     those words were drawn at capture, before a language existed for the send.
     A summary mosaic's tile caption uses the same vocabulary. Boxes are the
     tracks' normalised trail boxes AT the source
     frame's timestamp (`getSubjectTrail`, and `getTracksAt` for the others —
     `tracks-at-instant.ts`), never the track envelope;
   - `crop` — the subject's box at that instant, padded, cut out of the frame;
   - `clean` — nothing drawn.
3. A mode that cannot be honoured ships `clean` and says so ONCE per record:
   `notification picture shipped without the mode the rule asked for`,
   `tags: { deviceId }`, `reason` = `no-subject-box` · `no-tracks-at-instant` ·
   `annotated-source` (the track holds no clean frame, its boxed tile ships as
   stored) · `composite-source` · `render-failed`.

**Which zone and which boxes (2026-10-22).** Rule "Animale su Aiuola o Uscio"
on camera 101 drew BOTH its zones and TWO boxes on one dog (event 634451).

- The overlay draws the zones in `NcOutboxPayload.matchedZoneIds`: every zone of
  the camera on a debug still, the zones that fired on a row queued before D1249.
  `triggerZoneIds` keeps every rule zone, because the PLACE filter needs them. A row that asked for the overlay and froze no
  `matchedZoneIds` (written before the field) draws NO zone, never all of
  them, and says so once: `trigger zone not drawn — the row never froze which
  zone fired`, `tags: { deviceId }`.
- The other boxes come from ONE instant, the source frame's. A track is drawn
  only if it was ALIVE then, within one detection tick
  (`NC_TRACK_LIFE_SLACK_MS`, 200 ms). The 750 ms box tolerance applies to how
  sparse a trail is, and it never stretches a life. The second box was a piece
  of the dog the tracker split off (`xxrvnxav8q`), born 676 ms after the key
  frame. L2 fused it into the subject 10 s after the push left, and it was
  drawn at its first box. `otherTracks` also leaves out a box of the
  subject's class that overlaps the subject at IoU ≥
  `NC_IMAGE_SAME_CLASS_SUBJECT_IOU` (0.5). Per-class NMS (0.45) means two
  real subjects of one class cannot overlap that much in one frame. A box of
  any class at IoU ≥ 0.8 is left out too.

**Where a caption goes (2026-10-22).** A caption drawn inside its box covered a
small subject whole, and one next to a crowd landed on a neighbour's box.
`layoutBoxLabels` (`notification-center/notification-label-layout.ts`, pure)
places each plate: OUTSIDE above the box, else OUTSIDE below it, else INSIDE its
top edge only when the plate is at most a fifth of the box height
(`NC_LABEL_INSIDE_MAX_HEIGHT_FRACTION`) and no wider than the box — otherwise
the box keeps its outline and gets NO caption. A candidate is refused when it
intersects any other drawn box or a plate already placed; the subject is placed
first, the other tracks by confidence, highest first. The font never shrinks
below `NC_LABEL_MIN_FONT_PX` (14 px) to make a plate fit. One `debug` line per
rendered picture, `notification picture captions laid out`, carries `placed` /
`dropped` and `tags: { deviceId }`. A `crop` draws no boxes, so it carries no
captions.

**The subject's path (D903, 2026-10-22).** The debug still sets
`mediaShowSubjectPath` on its row; the stage then reads the subject's trail once
(the same `getSubjectTrail` that gives the box), keeps the points up to the
source frame's instant, and draws a polyline in the subject colour
(`NC_IMAGE_SUBJECT_COLOR`, the subject box's stroke width) under the boxes. On a
`crop` the path is mapped into the crop rectangle and clipped there
(`projectSubjectPath`); a path wholly outside it, or a trail with fewer than two
drawable points, draws nothing and the picture still ships (a `debug` line
`subject path not drawn — fewer than two trail points`, `tags: { deviceId }`).
The point list, the placeholder/dwell rules and the clip are
`buildSubjectPath` / `projectSubjectPath` in `@dominevo/types`
(`geometry/subject-path.ts`), re-exported by `@dominevo/ui-library` and used by
the admin event detail's trajectory too, so the notification and the debug view
draw the same line. A linked camera's extra still draws no path (no subject of
its own there).

The render is memoised per record + subject + mode + zone flag + path flag + camera for 15
minutes: N targets and every retry ship the same bytes from one render. A SENSOR
rule uses the same selector and the same stage; its source is the linked
camera's photograph and `scene-boxes` draws whatever tracks that camera saw at
that instant. The combined ALARM row freezes the SOURCE rule's zones, so its
PLACE filter survives the alarm.

Stored rules are converted once, at boot, by the rule store (`convertStoredMedia`,
`rule-media-conversion.ts`): `scene-boxes` becomes `clean`, the two drawing flags and the pre-D897
triple are removed, a crop and an absent choice are left alone. The write is a merge patch of `media`,
so nothing else on the rule changes, and one info line says how many rules it touched
(`stored rules converted to the clean picture choices`). A row whose write failed is read right
meanwhile and is tried again at the next boot. An older app that still sends `scene-boxes` or a flag
saves without an error: the schema maps it to `clean` and drops the flag. An outbox row from
before D897 is read through `payloadImageMode`.

### The still is about the MOMENT first, then the PLACE, then the KIND ([D225](../decisions/adr-0225-an-immediate-notifications-still-is-about-the-trigger-instant.md), [D223](../decisions/adr-0223-a-notification-still-is-about-the-zone-that-fired-the-rule.md), 2026-08-21)

"`attach` picks the best media AVAILABLE at send time" is no longer the whole
story for `delivery: 'immediate'`. Before D225, `resolveAttachments` resolved
the still once at the trigger and, when that found nothing (the normal case —
track media lands 1.5–5.5 s later), re-read it only AFTER `renderFootage`,
which blocks 7–8 s. By then the ladder was reading a track that had walked
away, and its first rung is the track's whole-life best shot — ranked for the
gallery (D212/D213), routinely a later frame. Measured on device 101 (54
fires): delivered-frame age vs the trigger, median 0.31 s / p90 2.32 s / max
4.9 s; 9/54 delivered frames had ZERO overlap with the zone that fired the
rule.

Two filters now run in front of the ordinary kind ladder, in this order —
`NcDispatcher`'s `narrowToTriggerInstant` then `narrowToTriggerZone`:

1. **MOMENT — the age gate, `immediate` only.** A candidate must satisfy
   `|file.timestamp − subject.timestamp| ≤ NC_TRIGGER_STILL_MAX_AGE_MS` (2 s,
   *derived* from `trigger-zone-still.ts`'s `TRAIL_MATCH_MAX_MS` rather than
   repeated, so the two gates can never disagree about what "near" means).
   `renderFootage` is started and awaited at the END; the still resolves on
   its own bound and freezes at the first frame that is about the trigger —
   there is no post-render re-read. A `track-end` rule skips this gate
   entirely (it is legitimately about the whole track), and so does a system
   event (no instant of its own). When the bound expires with only later
   frames available, the give-up pass ships the best of them and reports it:
   `no still from the trigger instant — shipping a later frame`, naming the
   offset, the bound and the wait, `tags: { deviceId }`.
2. **PLACE — the zone filter, both delivery kinds.** A row whose rule carried
   a `zones` condition freezes those ids as `NcOutboxPayload.triggerZoneIds`
   at enqueue. The picture does NOT outline all of them: see "Which zone and
   which boxes" below. At dispatch the
   still candidates are narrowed to the ones whose subject box, at that
   candidate's own instant, overlaps one of those zones — via the track's
   normalized trail (`getSubjectTrail`), never the frame's raw dimensions. A
   candidate more than `TRAIL_MATCH_MAX_MS` (2 s) from every trail point is
   unanswerable — neither qualifying nor disqualifying the others. This is the
   ONLY gate for `track-end` rules and for MOMENT's own give-up path.
3. **KIND — the existing `frame`/`attach` ladder**, run on whatever MOMENT and
   PLACE left standing.

Both filters fail OPEN to "return the list untouched" on anything unanswerable
— no frozen ids, no track, no dep wired, no polygon, an empty trail, a throw,
unknown frame dimensions — and when zone-narrowing leaves nothing, the full
list comes back: a real picture beats no picture, the same rule D212 settled
for the best shot. A narrowing is never silent: `still narrowed to the zone
that fired the rule` logs what would have shipped and what ships instead, with
both offsets from the trigger, `tags: { deviceId }`.

**The track's own best shot is not touched by any of this.** It answers "which
frame of this track is the best likeness"; the notification asks the narrower
"which frame is about the thing I am telling you" and is allowed a different
answer — the event detail and the notification may show different frames of
the same track, on purpose.

### When the event's own frame is no longer held: a frame of the clip (planning#1809)

The stored still of a live track is captured from the frame the detection ran on. A node that
is seconds behind recycles that frame before the capture reads it (`event media: capture batch
lost`), so no stored frame of the moment ever lands and the poll spends its bound for nothing.
Where the camera keeps a clip for its rules, the clip ring still holds the moment. So, for an
`immediate` rule about a camera track that asked for a picture (`clipFrameApplies`; a delivered
parcel keeps its own cut, D1000):

- a camera whose rules keep no clip (`ringRetentionSecFor` is 0: its rules attach a picture only,
  and a picture alone asks the ring for nothing) is not asked at all;
- after `NC_CLIP_FRAME_AFTER_MS` (2 s) of polling with nothing landed, ONE frame is cut from the
  clip at the trigger instant (`getPastStill`, the D691 cut) while the poll goes on. The cut is
  one per camera and moment (`NcClipFrameCuts`): every row of that moment shares it;
- a stored frame that lands inside the bound still wins: it is what the event itself shows;
- when the poll ends, a cut that has answered is rendered by the same image stage and goes with
  the first push. A cut that has not answered is not waited for;
- a stored frame from a later moment stays the last resort, and text-only after it.

**The message never leaves later than it did without the cut.** The cut only uses time the poll
spends anyway: nothing is added after the bound (the normal one, or the wake of a linked camera),
and a poll that ends before the cut would start (the capture ended with no picture) starts none.

The order is therefore: stored frame of the moment, clip frame of the moment, stored frame of a
later moment, nothing. Once the stored frame did not land the choice is one line, `still source
decided — the event frame did not land`, `tags: { deviceId }`, with `source` (`clip-frame` |
`later-frame` | `none`) and `clip` (`used`, or why the clip brought nothing: `no-clip-source`,
`no-clip-held`, `clip-not-started`, `clip-pending`, `clip-no-frame`, `clip-undecodable`,
`clip-refused`, `clip-not-rendered`). Code: `clip-frame-still.ts`, `NcDispatcher.waitForStill`.

### `full` is the clean scene: every boxed tile has a clean twin ([D654](../decisions/adr-0654-a-full-frame-notification-is-the-clean-twin-of-the-trigger-instant.md), 2026-09-27)

The `firstFrame` / `snapshot` / `lastFrame` tiles are written with the track's
own box burned in (`event-media-dispatcher.ts#boxedTimelineFrame`), and until
D654 they were the only DENSELY written whole-scene kinds: measured 2026-08-25,
19 of 38 `frame:'full'` deliveries (sha256-matched to stored media) shipped one
of them, and deleting them from the ladder took the picture away from 46.7%
instead of cleaning it.

`boxedTimelineFrame` now returns both renderings of the decoded surface, and
every tile is written with a CLEAN twin at the tile's own instant — one extra
encode, no second fetch — and the twin is written FIRST, so a still-poll never
finds a boxed instant without its clean one. Appended tiles (`firstFrame`,
debug `snapshot`) get an appended `sceneFrame`; the rolling `lastFrame` gets the
single-instance `lastSceneFrame` (one upsert per roll, no delete). A failed twin
is a WARN per camera (`clean scene twin write failed`) and never costs the tile.

**What it costs the operator:** about two more JPEGs per track, 100–180 KB each,
aged out with the track like every other track media.

Both writers replace a file WHOLE (temp beside the target, then `rename`), so a
still read while the next roll overwrites `lastSceneFrame` or `lastFrame` is the
old complete JPEG or the new one, never a torn prefix. The addon bundles every
`@dominevo/types/*` subpath, so routed locations and a `DOMINEVO_MEDIA_ROOT`
provider are atomic on addon deploy; only the `ctx.kernel.storage` default
(the runner-built provider) waits for a `@dominevo/server` release.

The source ladder (`rule-engine.ts#cleanSourcePreference`, D897) is
`keyFrame` → `keyFrameSmall` → `sceneFrame` → `lastSceneFrame` → `fullFrame` →
*annotated:* `firstFrame` → `lastFrame` → `snapshot` → `fullFrameBoxed` on a track
owner, `fullFrame` → `keyFrame` → `keyFrameSmall` → `fullFrameBoxed` on an object
event. No subject crop is ever a source: a crop is rendered.

MOMENT and PLACE still filter first, so at the trigger instant the twin and its
tile are both in band and the twin wins. The annotated rungs are reached only by
a track that holds no clean frame at all (written before D654, or a twin write
that failed), and a record whose delivery reaches one ships that tile as stored
and logs the stage's fallback line ONCE (reason `annotated-source`, the kind and
the mode asked), `tags: { deviceId }`.

`sceneFrame` / `lastSceneFrame` are deliberately NOT in `CLEAN_SCENE_KINDS`: that list also feeds
the AI narration pool, where a twin would spend a second frame on one instant.

The default profile is the CHEAPEST assigned, because a notification is watched
on a phone: the 4K rendition costs CPU to render a file the client downscales
anyway. A rule asking for a profile that is not retained yet falls back once and
is served from its own choice on every event after that. The broker's render
response DOES name the profile it actually used, but the NC wiring currently
reads only the bytes — the used profile appears in no NC log or history field.

**The scheduled TIMELAPSE said the same thing and did not do it, until
2026-09-10.** `pickProfile` takes the cheapest band that has footage — written
that way after a ten-hour render chose `high` at 97% coverage, read 4K off a
spinning disk, and cost a power cycle. But it chooses among the ranges it is
handed, and those came from `recording.getAvailability`, which answers for the
PREFERRED profile — `high`
([D433](../decisions/adr-0433-a-read-that-answers-about-one-profile-names-them-all.md)).
The rule was handed the expensive band and nothing else, so the rule that
existed to avoid 4K could only ever pick it. The renderer now names the cheap
band in the read
([D435](../decisions/adr-0435-the-timelapse-asks-for-the-cheap-band-by-name.md));
measured on camera 101 over the same hour, `low` is 320 KB in 52 s against
`high` at 92 MB in 230 s.

## Footage — the fMP4 seam first, the clip ring behind it, the RECORDINGS for a moment the ring has lost

**An mp4 gets one attempt at the live fragment seam**
([D85](../decisions/adr-0085.md)): `addon-post-analysis` spawns its own
`-c:v copy` ffmpeg against the camera's profile restream and assembles the
initialisation segment plus the fragments into a file. That is the camera's own
H.264 at its own resolution with in-band AAC, in real time — measured on 101 as
a 12.03 s 1280×720 clip in 425 KB. The old path re-encodes to 480 px, 5 fps, 2×
speed and `-an`, which is a thumbnail with motion.

Four things about the seam path that are decisions, not accidents:

- **It has NO pre-roll**, and that was measured rather than assumed. The child
  is spawned at the event, and ffmpeg discards up to the first key frame it can
  open on — media duration and wall clock differ only by the dial. A rule that
  wants the approach rather than the aftermath is served by the ring, which
  retains the past. `preRollSec` is honoured by the ring and ignored by the seam.
- **It introduces no permanent session.** The child dies with the clip. A warm
  plane per camera would give a real pre-roll and is a new standing cost, so it
  is an operator decision and is not built.
- **It copies or it declines.** H.265 falls back, because a transcode is the old
  path at 128× the cost (D84). The slot is the largest H.264 one at or below
  1080p, and the byte cap is the degrade engine's smallest declared limit
  (5 MiB) rather than a roomier guess.
- **Every decline is one log line** with a code, a sentence and
  `tags: { deviceId }`, emitted inside `Fmp4ClipService.renderClip` so no call
  site can forget it. If a camera's clips look different from its neighbour's,
  that line is the answer.

A **GIF never touches the seam** — a GIF is a re-encode by definition.

### The clip ring — the fallback, and the only path with a pre-roll

Fully specified in [D32](../decisions/adr-0032.md). The short version, because
getting it wrong produced attachments that looked fine and showed the wrong
seconds:

- The source is a **dedicated ring on the broker**, not the recording and not
  the AnnexB `preBuffer` (which is empty for RTP sources and read by the WebRTC
  join path). The RPC is `streamBroker.renderPreBufferClip` (480 px wide,
  5 fps).
- The cut is selected by **wall clock**, anchored on the newest packet's age, so
  a late call still returns the event rather than the present.
- Retention **never counts as demand**. A camera nobody is watching yields a
  shorter clip; it does not get dialed for a clip nobody may ask for.
- A window the ring cannot cover **fails immediately** on the delivery path and
  the still ships alone. Retrying the RING is worse than useless — it only grows
  forward — but the moment itself may still exist in the recordings; see the
  recorded cut below.

**How much the ring holds is that camera's own rules' answer**
([D500](../decisions/adr-0500-a-camera-retains-the-footage-its-own-rules-ask-for.md),
2026-09-15), derived in `clip-retention-ask.ts` and served to every node's broker
by `notificationRules.getClipRetentionAsks`, which the broker PULLS on its
reconcile tick and takes the max of. A rule that attaches neither `gif` nor
`clip` asks for **nothing** — a still (`media.attach`) never reads the ring — an
occupancy rule asks for `NC_CLIP_RETENTION_MAX_SEC` (60 s, because its edge is
concluded well after the fact and the recordings cannot serve that moment for
another ~26 s) — WHATEVER it attaches since D691, because a departure's ring
still is cut from it — and every other footage rule asks `preRoll + postRoll + 10 s`
(the dispatch lag: the drain tick, the still wait, and a retry that misses one).
On this hub that is 340 camera-seconds instead of 1 320.

**The default window is 4 s before and 6 s after** (D654), so a footage rule
that stores no roll asks its cameras for 4 + 6 + 10 = 20 s — read live on
2026-09-27, every `window` ask on the hub is 20 s. The pre-roll is not a dial
(D381/D382 govern restream consumers' history; the clip is cut from the ring,
which the rules size). If the ring holds LESS than 4 s before the moment — a
ring armed after the event, or clamped by its byte budget — `windowAround`
starts at the oldest decodable key frame it has and the clip is shorter at the
front; the broker's `event media produced` line reports it as `startOffsetMs`
(negative = the clip starts before the event). If the ring does not hold the
moment itself, the ring cut fails, and an mp4 or gif rule gets the recorded cut
in the same message when `footageSourceFor` says `recordings` (gif: D682;
one message: D686).

Three properties of that plan are load-bearing:

- **It is a PULL, and not for taste.** `notification-rules` is a singleton while
  the ring lives on the ingesting node, so a push would have to enumerate the
  cluster (`nodes.topology` measures 32–51 s, D315). The pull also puts the fault
  on the right side: a read that fails changes nothing (D49), and what it would
  change here is DESTRUCTIVE.
- **`rulesLoaded` is not decoration.** A centre that is up but has not read its
  rules answers with an empty list that means nothing, and applied it would erase
  every ring on the hub. `null` (never answered) and `[]` (answered: nothing) stay
  two different answers.
- **The dispatcher asks for the number that camera actually got**
  (`ringRetentionSecFor`). `NC_CLIP_RING_RETENTION_SEC` (20 s) survives only as
  the answer for a wiring with no lookup, and is the smallest window any rule can
  ask for — so a fallback can only ever be pessimistic.

### The window is centred on the moment it HAPPENED, not the moment we concluded

`media-anchor.ts` is the one place that choice is made, and it reads a second
field beside `subject.timestamp` rather than redefining it: `observedAt`, when
the source could date its own change. For a detection the two are the same
instant and nothing was ever wrong. An occupancy departure is **confirmed** by an
independent read (D279) — on an on-motion camera that arrives with the 300 s
recheck, measured 6–10 minutes behind the car on device 102 — so the "posto
libero" clip was a picture of an empty space with nothing leaving it.

A **package pick-up** is the second source that dates itself
([D682](../decisions/adr-0682-a-pick-ups-footage-is-cut-around-the-pick-up.md)):
its row is concluded after five minutes of unseen time
(`PACKAGE_STILLNESS_TTL_MS`), so `PackageDropDetector` STORES `observedAt =
collector?.observedAt ?? pickupInstantOf(entry)` on the pick-up row, beside
`timestamp` ([D684](../decisions/adr-0684-a-pick-ups-instant-is-stored-on-its-row.md)).
`subjectFromPackageEvent` reads it from the row — the one function the live
hook, the boot reconcile and the dry-run all call, so they anchor alike. Before
D682 every pick-up gif on 101 was the empty doormat five minutes later; before
D684 every pick-up the reconcile replayed still was. A delivery is concluded as
it happens and carries none.

- **Unknown is never now.** An absent, non-finite or non-positive `observedAt`
  falls back to the conclusion instant, never the wall clock. An `observedAt` at
  or after the conclusion is REFUSED rather than clamped: that is clock skew or a
  source that misunderstood the field, and the conclusion is better attested.
- **A fallback on a kind that should have known better is logged with its
  CONSEQUENCE** (`occupancy footage anchored on the conclusion — moment
  unknown`, and `package pick-up footage …` for a pick-up — `selfDatingKindOf`
  names the kinds), not just the fact. A pick-up row written before D684 has
  no stored instant and lands here. Every other subject has no earlier moment
  to offer and must not produce a line per delivery.

### …and a moment the ring has lost is cut from the RECORDINGS, into the one message

Honest anchoring exposed the real limit: a correctly-anchored clip is routinely
older than any ring. `footage-source.ts` is the ONE rule — the ring while the
moment is still inside it, the recordings when it is not — and it decides on the
MOMENT, never on the kind of notification. A row that sat in the outbox across a
restart, an unreachable target, a retry with backoff: every one of them asks for
a window the ring no longer holds, for reasons that have nothing to do with
occupancy. The oldest instant the cut NEEDS is `anchorMs − preRollSec`, not
`anchorMs`, and the answer is monotone in the clock, so a retry can never
conclude `ring` for a window the ring has already dropped.

- **It renders nothing itself.** `recorded-clip.ts` reuses
  `recordingExport.createExport` — the one way this repo cuts recorded video —
  including `pickProfile` shared verbatim with the timelapse renderer, so "the
  cheapest band that covers the window" keeps one implementation (D435). The
  cheap question comes first (D54): availability is read before any render is
  queued, so a camera that does not record never costs an ffmpeg lane.
- **A notifier is one-shot, so the notification WAITS for it**
  ([D686](../decisions/adr-0686-a-notifier-is-one-shot.md)). The row's single
  send carries the still AND the recorded footage, or the still alone. Until
  D686 the alert went first and the cut followed as a second send with the same
  `tag`, on the assumption that "a phone collapses the two" — Zentik honours no
  tag, so the 2026-09-30 pick-up on 101 arrived as two messages. The wait is
  `NC_RECORDED_FOOTAGE_WAIT_MS` (30 s, cut + derive; measured 1.3 s) and is
  handed to the recorder as `deadlineMs`. A render nobody waits for any more
  is CANCELLED and then deleted. The export engine also never renders a row
  already `deleted` / `expired` / `failed`, and it discards a finished render
  whose row was deleted while it ran.

  The outbox drains ONE row at a time, so the wait is bounded in aggregate
  too (`recorded-cut-memo.ts`):
  - every target row of a record, and every retry, shares ONE cut and ONE
    derive;
  - a cut that times out opens a 60 s breaker (`NC_RECORDER_BUSY_MS`), during
    which recorded rows ship still-only at once with `reason: recorder-busy`.

  The ring line says `next: recorded-cut`; the outcome line closes it:
  `recorded footage attached`, or `recorded footage: none — …` with `reason`
  `not-recorded` / `not-covered` / `cut-failed` / `timed-out` (the recorder)
  or `threw` / `gif-derive-failed` / `timed-out` / `recorder-busy` (the
  dispatcher). Never a second send. A single-attachment target (Telegram,
  ntfy, WhatsApp) keeps the still and drops the recorded gif.
- **A `clip`, a `gif`, or both — from ONE cut** (D682). The gif is derived
  from the recorded cut's own bytes (`recorded-gif.ts`, `deriveGifFromClip`)
  with the broker's filter chain, which lives in `@dominevo/types`
  (`ffmpeg/gif-derive.ts`) so the two addons cannot drift; it runs on the
  pinned ffmpeg (D540), bounded at 20 s and not started once the 30 s wait has
  passed. The message carries gif first, video second. Until D682 a gif-only
  rule was not served here at all, which is what made a correctly-anchored
  pick-up gif impossible. A derive that fails names `stage-failed` /
  `derive-failed`; a gif-only rule left with nothing says `recorded footage:
  none — the gif could not be derived`. Without a derive wired, a gif-only rule
  orders no cut and the refusal says `next: no-clip`.
- **The recorded gif is a DATED self-dating kind's only** — a pick-up (D682)
  and, since [D691](../decisions/adr-0691-a-departure-is-committed-on-time-and-pictured-on-what-left.md),
  an occupancy edge. Any other kind that asked for a gif gets none from the
  recordings (`recorded gif: none`, `reason: not-self-dating`; an unwired
  derive says `no-derive`) and keeps the gif behaviour it had. An occupancy
  edge that could not date itself gets none either (`moment-unknown`). A
  pick-up whose anchor fell back to the conclusion (a row written before D684)
  gets NO recorded footage — no gif and no video (`recorded video: none`), both
  `reason: moment-unknown`: the recorded cut on offer would be the empty doormat
  (D682). Other kinds keep their recorded video. A failed recorded cut says `recorded footage: none — the recorded cut
  failed`, with the cause and what was `wanted`.
- **Four refusals, four different fixes**, each logged with
  `tags: { deviceId }`: `not-recorded` (this camera does not record — an operator
  setting, nothing is broken), `not-covered` (it records, but not that moment),
  `cut-failed` — the only FAULT — and `timed-out` (the wait's deadline passed,
  typically a render queued behind a timelapse). An availability read that
  THREW is never reported as "recording is off here" (D393).
- **The dep is optional.** A wiring without `cutRecordedClip` ships the
  notification without the footage, and the ring line says `next: no-clip`.

Fail-closed is the contract everywhere here: a missing gif never fails a
notification.

## The event's audio (planning#1172)

A rule's `media.audio` attaches the sound of the event as an `audio/mp4`
(`event.m4a`) artifact, indexed as `event-audio`. It is cut by the same
`produceEventMedia` call as the gif and the clip (one ask, `kinds` gains
`'audio'`), from the broker's audio ring over the same coverage window. When it
cannot be cut, the reason (`no-audio-track`, `muted`, `not-retained`,
`codec-unsupported`, `no-ffmpeg`, `encode-failed`, `over-budget`, or on the
notification centre side `ring-expired`, `hub-predates-audio`,
`fallback-has-no-audio`, `produce-failed`, `handle-lost`) is logged as
`event audio omitted` with `tags: { deviceId }`; the rest of the notification
still goes out. An audio-only rule skips the mp4 mux entirely.

Attachment order is still, gif, clip, audio, then linked-camera stills, so the
phone's size shrink cuts from the bottom. A target kind that does not declare
`audio` drops it in the degrade engine as `attachment:audio` (Pushover). The
Dominevo app kind declares `audio` and raises its media cap from 4 to 8; an app
registered below 0.1.83 (or with no version) is sent at most four media entries
and no `AUDIO:` entry, with one log line naming what was withheld.

## Attachments carry bytes AND a URL

Every attachment ships `{ bytes, url }` where the artifact plane can mint one:
an HMAC-signed link (24 h TTL) on a base URL ranked marked → configured →
connected tunnel → external → LAN. The degrade engine then picks per target.

Without the URL half, a `mode: 'url'` backend (WhatsApp, gotify, zentik,
webhook, Home Assistant) receives **no media at all** — the engine drops a
bytes-only attachment as `attachment:noUrl`.

**An over-`maxBytes` attachment is dropped outright** (`attachment:maxBytes`),
even when a URL is present — the engine does not degrade it to a link. Only two
backends declare a byte cap today (pushover 5 MiB, telegram 50 MiB). If
link-degrade is ever wanted, it is a degrade-engine change, not a rule change.

The operator chooses which endpoint notifications advertise
(`localNetwork.setNotificationEndpoint`); absent a choice it is the first public
address. When no non-loopback endpoint exists at all, attachments go bytes-only
— and every url-mode backend then drops them, with only a `debug` line to say
why.

## The artefact library — the same bytes, a second gate ([D139](../decisions/adr-0139.md))

Notification media is stored once, in the hub `artifacts` store (planning#1404).
The NC keeps an INDEX row per artefact (`NcArtifactIndex`, the retention
authority) and the hub holds the bytes. The flow is: the post-processing node
offers the bytes with `ctx.peerBytes`, the hub imports them
(`artifacts.importTicket`), the index records the row, then `setOwned` commits
the id under the owner `{ addonId, kind: 'nc-media', recordId }`. A prune
releases the owner (`setOwned(owner, [])`) before it deletes the row, and keeps
the row when the hub refuses.

The read policy is always `users[recipients' owners + the rule owner]` — also for
a global rule, and never `signed-in`; no recipient yields an admin-only
placeholder. The app push names an artefact as `<TYPE>:artifact:<id>`; a notifier
reads it with `openRead` + `ctx.peerBytes`, and a url-mode backend gets a minted
link (`mintLink`). There is no NC-owned signed plane, read plane, shelf or resize.
A producer on a node that is not the hub's host cannot import (`peerBytes` is
same-host): its notifications ship bytes-only and the drop is logged.

On the first boot after the cutover the post-processing node deletes the old
per-camera `nc-artifacts/` shelf and its index rows once (state flag
`ncLegacyMediaRemoved`) and logs what it removed.

**Retention is age alone, and the bodies live in the hub.** The bodies are the hub
`artifacts` store's own files (placement `media`, on the hub's disk); the NC holds
no copy and no shelf. The one bound is age (`artifactShelfDays`, 14 d by default):
the index derives every row's `expiresAt` from it, and an hourly `prune()`
releases the expired rows' hub artefacts then deletes the rows. The store still
refuses a body over its own per-artefact size cap; the refusal is logged with its
reason and the body's size, and the notification ships without that picture or clip.

**Read surface** (`addons.custom`, no cap method, no train):

- `nc.listArtifacts({ kinds?, deviceIds?, ruleId?, fromMs?, toMs?, limit=50, offset=0 })`
  → `{ artifacts, total, hasMore }`, newest `capturedAt` first.
- `nc.getArtifact({ artifactId })` → `{ artifact | null, making? }`. `making: { readyAtMs, giveUpAtMs }`
  rides beside a `null` only for an id whose body is still being made and that the caller may read
  (D1334). A given-up id, an unknown one and one of another person answer `{ artifact: null }` alone.

Both `protected` with `caller: 'required'`. Visibility is per row — global
artefacts plus the caller's own, everything for an admin — inherited from the
producing rule's `ownerUserId`. The pictures of a personal rule under a service
condition are told to its owner and to whoever received them, an admin included
(D1301). **No bytes ride tRPC**: a row carries
`downloadPath`, the relative path `/addon/artifacts/a/<id>` of the hub artefact route.

**`deviceId` is the camera an artefact is FILED under**, not every camera it
contains. A digest is filed under its rule's first camera, exactly as its outbox
row is; "everything this digest produced" is the `ruleId` filter's question.

### A notification's detail shows every file it attached, and says why one is missing (planning#1289)

The notifications app's detail screen (the Activity sheet on a phone, the pane on a wide screen) shows the
files of a delivery in the viewer kit's `MediaGallery` (host API 19; the app declares `hostApi` 19). The order
is the screen's: the gallery, the message, the facts; what sends the entry out (copy, share, export the
source, payload, formatted or source) is the header menu. A past notification has no live tile, the still is
selected first, a GIF autoplays muted, and Delete is per file.

The library index answers only for files that still exist, so a file that is gone could not say what it was.
The delivery therefore records, at send time, `attachments`: one `{ kind, cropOf?, artifactId? }` per file the
send carried (`still`, `crop` with `person` or `face`, `gif`, `clip`, `audio`), including a file the hub could
not store (no `artifactId`). It is optional in the persisted payload and in `NcHistoryEntry` (a row written
before it has none, and its missing files show with no kind). The app tells two reasons apart: `not-stored`
(known from the row alone) and `gone` (stored, and `nc.getArtifact` answered `null` for it: "No longer
available"). `getArtifact` answers `null` for a file that is not the caller's too, so the wording is true in
both cases, and the hub keeps no tombstone, so `gone` cannot tell a removed file from one past its retention.

A recorded id that no loaded day window holds is confirmed by that per-id read, for the OPEN entry only, at
most four at a time (`artifact-confirm.ts`, `use-artifact-checks.ts`); a list row never confirms, so a row
whose file is outside its window stays neutral. A confirmed answer survives a refresh, a delete drops only the
deleted id, and until an id answered its tile says "Checking this file"; a failed read says "Could not be
checked" with a Check again button, and the files that were found stay shown (the kit gallery has no per-tile
loading state, so these tiles use its `missing` reason). A clip's poster is shown through the clip, never as a
still of its own.

The gallery's `load` is the files read's state: an unanswered read is `loading`, a failed one is `unknown`
(with Retry), and only an answered read with nothing is "no attachments". The items are empty until the read
answered, so a failed read never draws files that look like they never existed.

### The prune windows are the operator's, and they are in DAYS

Four windows were hardcoded in four files with no way to ask any of them. They
are one module now (`notification-center/prune-windows.ts`), read at sweep time
through a port so a Save takes effect on the next prune rather than the next
release:

| key | default | what it bounds |
| --- | --- | --- |
| `outboxDays` | 7 | terminal outbox rows — and therefore the dedup horizon |
| `timelapseExportDays` | 7 | a rendered timelapse export |
| `artifactShelfDays` | 14 | the retained artefact index rows and their hub artefacts (above) |
| `summaryMosaicDays` | 14 | a rule's digest mosaics |

Three properties, and each is a failure this repo has already paid for:

- **`0` means FOREVER**, and resolves to `null`, never to a cutoff of `now`. A
  zero that became `now - 0` deletes the whole shelf on the next pass — total,
  silent and unrecoverable, so it gets a test rather than a convention. A
  negative, NaN or absent value falls back to the shipped default: an unreadable
  window must not become a window nobody chose.
- **The mosaic window REPLACED a bound of a different kind.** D480 bounded
  mosaics by COUNT (200 per rule) on the argument that a writer-imposed bound has
  no clock; the operator asked for days, so the mechanism changed and not just
  the number. Both directions are real — the busiest rule goes from ~80 MiB to
  ~370 MiB, a nightly rule from six months of history down to 14 days.
- **A window that reaches the store but no sweep decides nothing.**
  `PRUNE_SETTING_KEYS` enumerates the surface so
  `scripts/check-prune-settings-consumed.ts` can refuse a key with a form field
  and no reader — this repo has shipped three of those.

**They are cluster-wide, and only the cluster page shows them.** The addon's
per-camera Analytics form is built from the same schema as its global page, so
these four (and the three battery/offline alert knobs, which `pruneWindows()` and
`deviceAlertSettingsMirror` read the same way — from the global store alone) used
to render on every camera page, where a write was stored under the camera and read
by nobody. `GLOBAL_ONLY_SECTIONS` in `pipeline-analytics/settings-schema.ts` now
drops `prune-windows`, `device-alerts`, `cluster-post-processing` and
`embedding-index` from a camera's form; `settings-schema-global-only-sections.spec.ts`
pins it.

The ops-log window is deliberately NOT here: it moved to the LOGGING settings
document, so every log-shaped window is configured in one place. The cost is
named — it ships in the framework closure while these four reach a node on
deploy.

## Where a TAP lands — and why a system event now has an answer

The notification body's own tap (`clickUrl`, distinct from the buttons below)
has ONE owner, `default-tap-url.ts`, and a rule-authored `clickUrl` in the
target's params always wins over it.

| subject | lands on |
| --- | --- |
| a detection | the VIEWER camera at that instant (2026-08-18, D1 of the click-actions design): by default the Dominevo app link `https://viewer.dominevo.app/camera/<id>?at=<ts>&hub=<hub origin>`, or `<base>/viewer/dominevo/camera/<id>?at=<ts>` when a hub address is flagged (see below, [D709](../decisions/adr-0709-a-notification-tap-opens-the-address-flagged-on-the-network-page-and-the-default-is-the-dominevo-app-link.md)) |
| `addon-update-available` | `<base>/system/addons?node=<nodeId>` |
| `server-update-available` | `<base>/system/nodes?node=<nodeId>` |
| `stream-offline`, `device-offline` on a camera (and legacy `camera-offline`) | `<base>/devices/<deviceId>?tab=stream-broker` |
| `device-offline` on anything else | `<base>/devices/<deviceId>` |
| every other kind, and an unknown camera | nothing |

System events used to land nowhere, on the reasoning that a package update "has
nowhere useful to go". It does: the page where the operator applies it
([D305](../decisions/adr-0305-a-notification-action-names-the-page-that-can-act-and-the-target-parses-what-it-is-given.md)).
Three properties decide the table and are worth more than the table:

- **The page has to be able to ACT on it.** A node's own update does NOT go to
  the Addons page — that page hides every framework package and the node root
  package, so the link would render a list not containing the thing tapped. The
  node's update/restart is a Cluster node-card tab.
- **The parameter has to be one the target PARSES.** `?node=` is read by
  `lib/node-url-selection.ts` on both admin pages; `?tab=` by `DeviceDetail`. A
  `?node=` nobody reads opens an unscoped page and the operator does not notice.
  `scripts/check-notification-tap-targets.ts` is the guard.
- **The ids are FROZEN on the row.** `subject.systemEvent` carries kind,
  `deviceId`, `deviceType` and `nodeId` from intake, so a row draining days
  later still names the right subject and nothing is joined at delivery. A
  stale action degrades rather than 404s: a deleted device renders "Device not
  found", a `?tab=` the device lacks falls through to Overview without
  rewriting the URL, and a node that left the cluster falls back to the hub
  **and the page says the link named a node it does not have**.

An update spanning several nodes carries no `nodeId` (the intake only sets one
when there is a single answer), so it links to the unscoped page — which is
honest, where naming one of the nodes would not be.

### Which ADDRESS a tap opens, and which address every other link uses ([D709](../decisions/adr-0709-a-notification-tap-opens-the-address-flagged-on-the-network-page-and-the-default-is-the-dominevo-app-link.md), [D734](../decisions/adr-0734-address-roles-are-named-for-what-they-serve-and-notification-links-follow-the-public-endpoint.md))

A notification points at the hub through TWO roles of the Network page's
**Addresses** table: **Notification taps** (where a tap opens; automatic is the
Dominevo app link) and **Public endpoint** (action buttons, attachment / media
links, admin links). The roles, their automatic picks and why they are separate
are in [network](network.md#3-the-four-roles). `link-endpoints.ts` builds the
button and media ladder on the public endpoint and never reads the taps role;
the ingress and LAN rungs remain only for when `local-network` cannot answer (a
WARN line says so).

The **Notification taps** flag is `local-network`'s notification endpoint
(`getNotificationEndpoint`), and there is no second setting. The endpoint table lists the hub's own addresses (LAN,
tunnel, Tailscale) plus one generic entry, the **Dominevo app link**
(`https://viewer.dominevo.app`, `kind: 'app-link'`). **The app link is the
default.** AUTO resolves to it. Before D709, AUTO resolved to the tunnel, then
the mesh.

| flagged for taps | a camera tap is |
| --- | --- |
| the app link (default) | `https://viewer.dominevo.app/<viewer path>?<params>&hub=<appLinkHub>`. On a phone with the app installed, the app opens; anywhere else, the hosted viewer opens |
| a hub address, or a custom one | `<that base>/viewer/dominevo/<viewer path>?<params>` |

- `appLinkHub` comes from `getNotificationEndpoint`. It is the hub's best
  public HTTPS address, picked from the same cap's palette
  (`pickAppLinkHub`): the tunnel first, then Tailscale MagicDNS. When the hub
  advertises neither, the link has no `hub=`, and the central page asks for
  the hub once.
- One builder, `buildViewerLink` (`@dominevo/types` `viewer-link-url.ts`),
  assembles every viewer link, through the `viewerLinkBaseOf` reading of the
  endpoint. Guard: `scripts/check-viewer-link-builder-is-the-only-source.ts`.
- On the Network page the role is a column of the one **Addresses** table
  (D732); the app link is a row there, eligible only for Notification taps, and its
  row shows the `hub=` it carries. There is no separate notification-link card
  (removed 2026-10-07 — it was a second place to answer the same question).
- **The app link is never a hub address.** System-event taps (admin pages),
  signed media links and action buttons use the public endpoint, which the
  hub refuses to set to the app link (and `collectArtifactEndpoints` drops it
  anyway).
- If the taps flag cannot be read, the camera tap opens the hub viewer on the
  public endpoint (a WARN line) — the link still opens.

## A tap-through button is a credential, and it is the notification

A rule may carry **buttons** (`actions.buttons[]`), each naming one `actionId` of
the Actions surface ([D1028](../decisions/adr-1028-a-notification-rule-only-runs-existing-actions.md)).
Tapping one runs that Action through `actions.run`, so the Action's own
device-scope check, stop-at-first-failure rule and `minDelaySec` throttle apply.
The centre has no step vocabulary of its own.

**Read this before authoring a button that moves something.** The callback URL
travels through ntfy, a push relay, whatever forwarded the message. It is as
public as the notification, and the token in it is the ONLY authority — there is
no session check and a tap does not identify who tapped. Whoever holds the
notification can run the button, once, within fifteen minutes. That is the
operator's explicit choice ([D47](../decisions/adr-0047.md)), and `destructive`
is a rendering hint, never a gate. The bound is therefore the button list
itself: do not author one for an Action you would not want a forwarded
screenshot to run.

A button never reaches a phone when it names an Action the Actions list does not
carry (logged, `rule buttons reference actions that do not exist`) or when no
non-loopback base URL exists — the same rule attachments follow, for the same
reason.

Buttons are minted **per delivery**: the first tap spends the token, so two
recipients get two tokens, not one shared dead one. A hub restart invalidates
every outstanding button.

**Icons come from a closed vocabulary** (`NotificationActionIcon` — named by
intent, `acknowledge` / `unlock` / `arm`, never by glyph). A kind that does not
render one declares `caps.actionIcons: false`, absent reads as false, and the
degrade engine strips the field centrally and reports `actionIcons` in
`renderedAs.dropped`. Today only Home Assistant (mapped to `mdi:`, Android-only
— iOS wants `sfsymbols:` and the field holds one string), the webhook and zentik
(both forward it verbatim) declare support.

### Four families of button, and a grant that says which

`NcActionGrant` is a discriminated union (`sequence | snooze | alarm |
addon-update`), so the plane's switch is exhaustive and a fifth family cannot be
added without being handled. The TTL is resolved in ONE place (`actionTtlMs`), because the blast
radii are not the same:

| kind | TTL | why |
| --- | --- | --- |
| `sequence`, and an alarm **arm** offered on a disarmed alarm | 15 min | it moves something physical |
| `snooze` | 60 min | at worst it silences the person the notification was already addressed to, for a bounded window they can end from the app — and the moment it is wanted is not the moment it arrived |
| alarm **disarm**, and an alarm **arm** offered in any other state (a mode change) | 5 min | they can REMOVE a protection: a mode change ends a siren or a countdown as a disarm does; the window is the walk from the door to the keypad |
| `addon-update` | 15 min | it restarts every addon it names on a whole node; an operator reading the notification an hour later opens the app, which is where the same notification's tap target already points |

A snooze grant freezes `userId` at MINT, which is what makes a public callback
safe to hand a snooze: a tap identifies nobody, so the only honest answer is the
addressee. A target nobody owns therefore gets **no snooze button at all**
rather than one that would open a window for nobody. A button-created window is
`summary: false` — a lock-screen dismissal answered half an hour later with a
digest of what it hid re-delivers exactly what the operator said they did not
want (an app-created window keeps the default ON).

Alarm buttons are decided by the transition the ROW reports, not the panel's
state now (`buildAlarmButtons` in `action-buttons.ts`). Every kind but
`alarm-sensor-bypass` offers the panel's modes (`availableModes()`, max three with
the current one — Dominevo has no per-mode enable, so the available modes ARE the
enabled ones):

- `alarm-disarmed`: one **Arma** per mode.
- `alarm-arm-refused`: one destructive **Arm anyway** bound to the row's frozen
  `refusalId` (no id, no button, one debug line; TTL `ARM_ANYWAY_TTL_MS`, 5 min —
  see the alarm section below), then the modes. The refused mode is one of them:
  the alarm did not arm in it.
- every other kind (`arming`, `armed`, `pending`, `triggered`, `rearmed`,
  `check-failed`): one destructive **Disarma**, then the other modes. A `triggered`
  or `pending` row a RULE caused also carries **Bypass until disarm**
  (`alarm-bypass-input`, not destructive, TTL 15 min) between the two, bound to the
  (rule, input) pair the row froze in `alarmSource` — see "Bypassing one input until
  disarm" below.

The modes come last because a notifier with few slots keeps the first buttons.

**The current mode is said, never offered** (planning#1550). The row freezes where
the alarm stood (`data.currentMode`: `disarmed`, or the mode it was in or heading
to); that mode gets no link and takes no slot, and `alarm.current` of the first
button names it so the app can draw it disabled. It is what the hub knew when it
wrote the row. What a tap may do is decided on the live alarm (`refuseIdleOrStaleArm` in
`granted-actions.ts`):

- the mode the alarm is already in, or heading to: nothing runs, so the exit delay
  is not restarted and a siren is not ended; the answer is a sentence and
  `why: 'already-in-mode'`;
- an arm offered on a disarmed alarm, once the alarm is no longer disarmed: nothing
  runs, `why: 'not-disarmed'`. That button asks for no unlock, so it must not change
  an armed or a ringing alarm (`onlyFromDisarmed` on the grant);
- a mode outside its schedule: nothing arms, `why: 'outside-schedule'`
  (planning#1622). The Arm anyway of a refusal and an authored `alarm.arm.*`
  button on this hub's own panel say it too.

A granted arm is `panel.armWith` in-process (`armFromButton`), never the cap, which
can only throw what the outcome says. `armWith` reads the openings, which takes time, so two arms can finish
in the other order. Requests are numbered as they arrive and the one asked last wins: an
arm is dropped as `stale` when a disarm, an accepted trigger or a later-asked arm landed
during its read, and an earlier one that landed first is replaced. A button passes
`onlyIfUnchanged` and gives way to any of them, so a free link cannot replace a mode armed
in that window. A dropped arm closes and locks nothing (`secureOpenings` runs after the check).

The panel's own announcement rows
(`nc-alarm-announce`) get these buttons too — until D630 they minted nothing,
because that id is not a stored rule. A node with no panel produces none, and
says so at INFO.

The buttons that can weaken the alarm (Disarm, Bypass until disarm, Arm anyway, and a
mode change in any state but disarmed) also carry `unlock.url` (planning#1550), so a
phone asks for its unlock before it runs them; arming a disarmed alarm stays free on a
locked phone. A row that does not say where the alarm stood asks for the unlock on
every mode. They have no confirm page behind
them, so when that second link cannot be signed the button is left out with a WARN,
unless the target discards the unlock anyway (`NcTargetRef.discardsUnlock`): it then
keeps the plain button. The unlock link runs only on a POST; a GET gets the confirm page.
**The unlock is asked by the phone, not proven to the hub:** `POST action/<dlv>/<code>`
checks whose delivery it is and that the code is unspent, nothing about an unlock.
A notifier with no `actionUnlock` that is not the app keeps the plain link and its
single tap for Disarm. It is offered no mode change unless the alarm is disarmed: with
no unlock to ask for, that link would end a siren from a locked phone. The mint leaves
the modes out, and for a group with other targets the degrade engine drops them.

**An alarm button says what it does** (`NotificationAction.alarm`, copied onto the
push's `RULE` entry; the degrade engine drops it for every other notifier), so the app can draw its own alarm controls; an app that does not read it shows plain buttons.

| `do` | with |
| --- | --- |
| `arm` | `mode` |
| `disarm`, `arm-anyway` | nothing |
| `bypass-input` | `device`: the name of the device left out, at most 64 UTF-8 bytes, cut on a whole character; absent when it could not be read. `camera: true` when that device is the camera itself, not a sensor linked to it |

The first alarm button of a notification also carries `current`: `disarmed` or a mode,
absent when the row does not say or a refusal reports a disarmed alarm. An app that does
not read it draws the buttons and no current mode.

It names the button and grants nothing: the code still runs the grant it was minted for.

### A confirm button asks for the phone unlock where the notifier can

A rule button with `confirm: true` normally runs nothing on a tap. Its URL opens
a confirm page, and only that page's POST claims the token. A notifier kind
whose caps set `actionUnlock` (Zentik) also gets a second minted URL,
`unlock.url`. The app sends it as a background POST after the OS asks for the
phone's unlock. Two guards keep that direct URL from becoming a one-tap
actuator anywhere else:

- **The degrade engine strips `unlock`** for every kind without `actionUnlock`.
  A webhook forwards `actions` verbatim and would otherwise leak the URL.
- **The unlock grant is `backgroundOnly`.** A GET on it serves the confirm page
  and claims nothing, so a link preview cannot spend it. Only a POST runs it.

- **Zentik always uses the unlock form.** A confirm action is a
  `BACKGROUND_CALL` to `unlock.url` with `authenticationRequired`; there is no
  per-target switch (a stored `unlockActions` key is ignored). Other notifiers
  keep the confirm-page link and never see `unlock.url`; the minted unlock
  token is then simply never sent, which is harmless: it is POST-only.

Both tokens are one-shot and live the `run-action` window (15 min). A tap on
each could run the action twice; that is accepted, because each one needs a
human: an unlocked phone, or a submitted confirm page.

### "Was this right?" is answered on the correction bar, and no longer by a button

Until planning#1499 a rule could ask to confirm its detections and its notifications carried
**Correct** / **Wrong** buttons
([D948](../decisions/adr-0948-a-detection-verdict-button-marks-the-track-for-retraining-and-records-who-was-asked.md)).
The rule option, the buttons, their grant and the links in the body are gone: the question is asked
by the correction bar of a target with Debug tools on (see
[the correction bar](#the-correction-bar-a-review-set-answered-box-by-box-planning1499-d1229)).

- A stored rule that still has the retired key (`askVerdict`) loads and works, and an older app that
  still sends it on save is not refused: the rule schema drops the key.
- A tap on a Correct / Wrong button delivered before the update changes nothing. Grants live in the
  RAM of the process that minted them, so the link is signed correctly and known to nobody: the
  action plane answers "This button is no longer available." (after its 24 h, "This link is not
  valid."). These fixed answers come from the text catalog (`button.tap.*`), in the hub's language,
  for every kind of button.
- What the buttons wrote is kept. The `detection-verdicts` ledger holds one row per track (verdict,
  the class named if any, whom the notification was addressed to, when); the review bar writes the
  same ledger, and the retrain frames and staging worklist show both. `wrong-label` is only found on
  rows the buttons wrote. The Frames editor opens the box as confirmed (correct), a pending
  reclassification (wrong plus a class), or flagged (wrong, wrong label, box off); the operator
  saves to confirm, nothing is exported on its own.

An answer writes the Library's own retrain mark (`setTrackFlags({ markForTrain })`) first. A refusal
of it other than `unknown-track` records nothing. A track an L2 fusion absorbed is resolved to its
survivor first. A track is not discarded while a notification about it can still be answered (24 h).

On a parcel **Wrong means there is no package in that spot**. It is a review input, not a label: the
frame arrives in the Library as a draft `package` box flagged `wrong-class`
(`retrain-verdict-review.ts`, `applyVerdictToDraft`), and nothing is saved until the operator accepts
or removes it. A person always confirms; no wrong mark trains a negative on its own.

### The picture of a parcel delivery

The picture of a delivery is the stored frame NEAREST the look that delivered the
parcel (`packageSeenAt`; the row's own `timestamp` is up to 30 s later after a model
check, and stands in on an older row), across the track and the stationary entry, not
the first frame of the source track (that one can show the parcel in a hand). The
row's own box is drawn only when that frame lies within
`NC_PARCEL_BOX_BEFORE_MS` (5 s) before or `NC_PARCEL_BOX_AFTER_MS` (60 s) after that
look. Outside it the dispatcher asks the clip ring (`getPastStill`, D691) for ONE frame
at the row's own instant, the moment the delivery was confirmed and the parcel at
rest, and the row's box is drawn on that; it asks only for a
`crop` rule, a debug still or the correction bar; a frame that came serves every target. The rules' pictures have ONE deadline,
`NC_STILL_WAIT_MS` (the correction bar has its own, of the same length), shared by the cut and the still poll and measured on elapsed
time: a miss is not remembered, so each poll asks again until the deadline is
spent, a cut in flight is shared, and after the deadline no new cut starts. A
rule that attaches nothing (`image: none`) asks no ring frame and holds no ring.
Such a rule holds the ring for `NC_PARCEL_RING_ASK_SEC`
(11 s: the dispatch margin plus the cut's half window) even with no gif, since
the row is dated at the confirm and the dwell is already behind it. A ring that
has no frame, refuses or times out leaves the image as the whole scene with no
box, and the branch logs `parcel ring frame not available` with the camera and
the reason, then `parcel box not drawn` with the distance. A crop draws no box; for
a delivery it is now cut around the parcel when the frame is near, and is the
whole scene when it is not.

### "Update these" is a button, and it never says which version

An `addon-update-available` notification carries one **Aggiorna N addon su
&lt;nodo&gt;** button that applies exactly the packages it lists
([D324](../decisions/adr-0324-a-button-that-mutates-the-fleet-freezes-what-and-where-never-a-version-and-asks-the-authority-before-it-acts.md)).
Four properties are the whole of it, and each is a refusal:

- **The grant freezes WHAT and WHERE, never a VERSION.** Package names plus one
  `nodeId`, read off the frozen row (`packageNames`, `nodeId`) — no
  `latestVersion` anywhere on the path, in or out. Pinning the row's observation
  would install what the registry offered when the 6-hourly check ran; reading a
  version back out of `addons.updatePackage` would hand the operator the string
  it was ASKED for. The dist-tag is resolved once at apply time and what landed
  arrives as the `addon-updated` notification (D313).
- **It asks before it acts.** `addons.listUpdates(nodeId)` runs first and its
  answer is the work set — the button applies `frozen ∩ still-out-of-date`.
  Already current ⇒ skipped and reported as skipped, never re-installed and
  counted. A read that FAILS changes nothing and says so.
- **One node or no button.** A row spanning nodes carries no `nodeId` and mints
  nothing, logged. `server-update-available` mints nothing either — that is a
  reboot, and D305 already sends it to the Cluster page. Nor does a target
  **nobody owns**: the mute buttons refuse one for correctness, this one refuses
  for blast radius — it is not authored per rule the way a sequence button is,
  so a shared channel gets the login-gated page instead.
- **The operator hears twice.** The tap is acknowledged before the first apply
  and the verdict follows minutes later, both by `deliverAnnouncement` to the
  target this delivery was addressed to. A background POST's body is a line
  nobody reads; tapping into silence is worse than no button.

It carries **no icon**, deliberately: `NotificationActionIcon` is train-bound
(above), there is no member meaning "update", and an addon emitting an unknown
token loses the whole `send` to Zod rather than the glyph.

**`NotificationAction.mode`** (`navigate` | `background`, absent = `navigate`)
asks the notifier to fire the callback WITHOUT leaving the notification —
Zentik `BACKGROUND_CALL` (`POST::<url>`), ntfy `{action:'http', method:'POST',
clear:true}`. Snooze and arm buttons are `background`; the disarm is `navigate`,
because removing a protection is the one thing the operator should see happen.
A backend that cannot do it renders an ordinary link, so the field is a
preference and never a requirement. The plane answers a POST with one line of
`text/plain` instead of a page.

## The degrade engine decides per target, the rule does not

A rule asks for everything it wants — a still AND a gif AND a clip. What a given
backend can actually take (`mode: 'url' | 'bytes' | 'both'`, `maxBytes`,
`bodyMaxLen`, how many attachments, which media types, levels, actions) is the
TARGET's business, declared in its `TargetKindCaps` and resolved at send time
by the pure engine in
`packages/types/src/notification/degrade-engine.ts`. Zentik takes an image and
a video together; a backend that takes neither still gets the text. Every
`SendResult` reports `renderedAs` with the drop reasons, so "what did this
backend actually get" is answerable per delivery.

Nine backends provide `notification-output` today: ntfy, pushover, gotify,
telegram, discord, webhook, zentik, whatsapp (all in `addon-notifiers`) plus
Home Assistant's provider — one concatenated catalog, since `listTargetKinds` is a
collection cap. This is why asking for footage is always safe, and why
per-target special-casing must never leak back into rule authoring.

### Which fields a target delivers, and a target's own settings ([D1030](../decisions/adr-1030-a-notifier-declares-the-message-fields-a-target-delivers-and-a-rule-target-overrides-them.md))

The notifier declares the text a kind delivers: `TargetKindCaps.text =
{ title, body }`; absent means both. `deliverableFields(caps)` reads the whole
declaration into fields: `title`, `body`, `attachments`, `actions`,
`priority` (two distinct level ordinals or more), `sound` and `clickUrl`. The
Alexa speaker declares a title only, so it speaks the title and nothing is
joined to it. The dispatcher drops every field the target does not deliver,
and the `notification delivered` line names them (`fieldsDropped`).

A rule may carry `targetOverrides`, keyed by target id, with `template
{ title?, body? }`, `schedule` (an `NcSchedule`) `priority`, `attachment`
(`none | image | clip | gif`) and `actions: false` (no buttons).

**Every delivery reads them (D1032).** The event, summary, timelapse and
calendar row builders all go through `target-settings.ts`, so a target's
schedule, priority and texts hold on all four. The picture kind and the
no-buttons switch ride on the row (`targetSettings`) and the dispatcher
narrows the produced media and buttons at send (`narrowedByTarget`); an
override the notifier does not support is accepted and not delivered. A
notifier's declared `deliveryParams` reach its adapter as
`PreparedNotification.delivery` (Telegram `threadId`, Home Assistant
`group` and `channel`); Alexa declares `normal` (follows Do Not Disturb) and
`high` (overrides it). The priority is the only Do Not Disturb rule: an Echo
target has no switch of its own.


- **Texts.** The rule's texts are the defaults. A target's text replaces the
  rule's text for that target only, and a field the override does not name
  is inherited.
- **Priority.** A target's priority replaces the rule's priority. It also
  replaces a legacy `params.priority`.
- **Schedule.** A target outside its own schedule gets no outbox row. The
  skip is logged as `notification target skipped: outside its own schedule`,
  with `tags: { deviceId }`, and the other targets of the fire still deliver.
  When every target is skipped, the fire produces no row, so the cooldown is
  not consumed.
- **Notifier knobs.** The knobs a notifier declares (D938) stay in
  `targets[].params`.
- **Updates.** A partial `updateRule` keeps the map unless the patch names it.
- **Old rules.** A rule without the key reads exactly as before.

The admin editor sends the map on every save, pruned to the selected targets
and to what each target delivers. An unsupported override is therefore never
saved, but the hub does not refuse one.

**Editor.** On the Rule tab, each selected target expands to its own panel,
which offers only the fields that target's notifier delivers. On the
Notification tab, the rule-level fields are the union of what the selected
targets deliver. Under a field, a hint names the targets that drop it. A
target whose kind the catalog did not describe narrows nothing.

#### What the opened notification shows first (planning#1715)

An event rule or a timelapse rule may carry `opensOn`: `live` (the camera live),
`clip` (its clip or GIF) or `debug` (the debug tools). Absent, the notification
opens on its first attachment. That has no word of its own: nothing stores or
sends one.

- **One target may say otherwise**: `targetOverrides[targetId].opensOn` takes the
  same values. Absent follows the rule; `null` opens on the first attachment
  although the rule says something. The rule's own choice is taken off with
  `clear: ['opensOn']`.
- **Frozen, then judged at send.** `target-settings.ts` freezes the choice of each
  target on the row (`targetSettings.opensOn`), and `debug` only for a target with
  `debugTools`: another target is named by `notification target does not open on
  what was chosen` (`reason: debug-tools-off`). `opens-on-field.ts` sends it only when this notification has what
  it names: `live` a camera (`isCameraIdentity`, so also one whose streams are not
  read yet; never a summary, which is only filed under the first
  of several), `clip` a video or a GIF among what the target is handed, `debug` a
  review path. Otherwise the field is left out and the `notification delivered`
  line says `opensOnDropped`. It is never an error, nothing waits for it, and no
  camera is read or woken: live connects when the person opens the notification.
- **`live` brings its live view.** A target that opens on it is sent the live
  reference even when the rule does not send the live link (`bringsLiveToOpen`),
  and `recipient-room.ts` keeps an entry for it. The choice is enough on its own.
- **Only the hub's own app gets it** (`Notification.opensOn`, then `opensOn` in the
  encrypted push payload, kept until the last shrink step). A group hands it to its
  app members alone, and `clip` only to one whose own list has a clip. A member that
  goes without is named by `group member goes without what it opens on`, with the
  `reason` (`kind-has-no-opened-view`, `no-registered-delivery`, `no-clip`).
- **Unknown values.** What a person saves is judged strictly. A stored or sent value
  this version does not know reads as absent, so the rule keeps firing.
- **Saving.** An editor that does not show the field keeps it. The assistant's rule
  tool too: a `schedule` or an `opensOn` left out of an update stays, only its `clear`
  takes one off, and the preview shows both before and after. A summary, a calendar
  rule and a device report have no `opensOn` of their own; a target's override on
  one of them goes through the same judgement at send.
- **Admin editor.** The "Opens on" row is on a rule's Advanced tab and on a timelapse's
  Delivery tab; a target has its own in its panel, only when its notifier has an opened
  view (it declares `live-grant`). A target starts on "Same as the rule"; under a summary
  it starts on "First attachment". `opens-on-choices.ts` in `@dominevo/types` judges the rule
  for every editor (each has a small `opens-on-model.ts` that reads its own form): a choice that
  cannot work is disabled, with the reason as its second line. A saved choice that stopped
  being possible stays saved, with a warning under the row. Like the hub, it
  judges `live` by the device of each notification: a rule on several or all cameras, and
  a timelapse (one notification per camera), can choose it. It is blocked only where no
  notification can be about a camera (no chosen device or device type is one, or system
  events other than `export-completed`) and under a summary.
  Going back to "First attachment" sends `clear: ['opensOn']`.
- **Notifications app editor** (`src/rn-app/editor/OpensOnFields.tsx`). The same row in the Advanced
  tab and, on a timelapse, under the preview choice; a target has none there, and what it stores is
  kept. A viewer whose kit `SelectRow` does not know `disabled` draws an impossible choice like the
  others, with its reason, and choosing it changes nothing. A hub that drops the field is reported,
  the editor stays open, and a rule that was just created is edited from then on.

## A coming day in words

A notification says a day up to six days ahead in words, with the date in brackets: "Tomorrow (Wed,
Dec 30), 09:00", "In 2 days (Thu, Dec 31)". Further ahead, and in the past, each text keeps its date.
`comingDay` in `@dominevo/types` is the only place that does it (planning#1740). It counts between
calendar dates (`calendarDate`, in the zone the text uses), never hours. `today` is the day the
notification is READ on: a calendar reminder is handed over ahead with `notBefore`, so it counts from
when it is due. A closed notification has no room for the brackets of a section heading and says its
words alone (`closedSection` in `notification-blocks.ts`).

## Occupancy and timelapse both fire

- **Occupancy** — live. A durable per-zone watcher consumes ≤1 Hz zone
  snapshots, commits an edge only after `sustainSeconds` (default 15 s) of a
  sustained flip, persists confirmed levels, and feeds a `device-event` rule
  that declares the `occupancy` condition
  (`op: became-occupied | became-free | >= | <=`, `count`). The rule fires on a
  count crossing, not on a detection.
- **Timelapse** — scheduled and POST-HOC. `TimelapseScheduler` ticks closed
  windows (`window-bounds.ts`), and `TimelapseRenderer` hands one window to
  `recordingExport.createExport`; nothing samples frames live. The design
  stance stands: frame sourcing must not use
  `snapshot.getSnapshot({force:true})` — that is the operator's "I accept
  waking the camera" contract, and a scheduler using it impersonates the
  operator.

### What an occupancy change says and draws (planning#1627)

Every change is its own notification, one push, as before. `occupancy-content.ts` takes plain facts and
gives back words and blocks; `occupancy-drawing.ts` reads the facts off the row.

- **Title**: the zone (or the camera) and its state. **Text**, the variable `{{occupancySummary}}`: the count
  against the count of the rule with the count before, then how long the other state had lasted. A title that
  does not say where (the rule's own, usually) puts the zone or the camera in front of the text, and in the
  title of the figures ("Parking · At 18:42"): the opened view hides that text. Words of the author around the
  summary get no place added: they say it with `{{scope}}` where they want it.
- **Drawn, once opened** (`figures`, under the hour of the change): the count, the duration with its start,
  and the AI check only when a model answered. A short reason of a "yes" is quoted in its tile; any other
  has a row. It is drawn when it is SENT, because only then is the answer known.
- **The duration** runs between the two moments the changes HAPPENED (`observedAt`, else the conclusion).
  The start is `sinceMs` on the durable occupancy row, so it survives a restart. A level the watch FOUND
  when it began has none: the text then names the state ("Now free") and no duration is drawn. The same when the
  first look after a restart finds the zone changed: the change may have come while the hub was off, so neither
  this duration nor the next one is known. A zone that changed AND changed back while the hub was off is not
  noticed: the row keeps the changes, not the last look.
- **"Before"** is the count of the last look that still agreed with the old state (`baselineCount`), so it moves
  without a change: 0, 1, 2, 3, 0 with a threshold of 1 says "3 before". It is kept in memory only: after a
  restart it is left out until a look agrees with the level on the row. The rule's dry run has none.
- **The hours** are told in the zone of the site (`getTimeZone`), not in the hub's.
- **A body the rule's author wrote**, or a worded `occupancy.body`, is shown with the drawing under it. The
  drawing leaves out the count when the body names it, and always the AI check, whose sentence is in
  that body.
- **The last changes** (`steps`): up to ten, the newest first and this one included, each with its hour, state
  and count, and the day under the state when it is another one. They are `recentChanges` on the durable occupancy row (`OCCUPANCY_CHANGES_MAX`). With fewer than
  two there is no section, which is every row written before the field existed.
- **The picture** has nothing drawn on it (D1249).

#### The debug tools of an occupancy change (D1273)

A target with `debugTools` gets what the count was made of, through the tools a detection has ("The correction
bar" below). `occupancy-debug.ts` words it; the row freezes it as `occupancy.debug`, only for such a target.

- **The boxes** are those counted at the change plus the one that changed, which is the subject; the only zone
  is the watched one. Parked objects are boxes too (`stationary:<id>`). The set needs no subject track, so a
  zone filled by a parked car has its bar. A departure (a zone that emptied, or holds fewer) has no boxes to
  correct: the app asks only whether the number is right (D1295). Other notifiers get the boxes in the debug still.
- **The text** (a `list` in the app, lines after the body elsewhere; a group carries both bodies, `undrawnBody`
  for its members that draw no content): zone, count before and
  after, threshold, confirmation wait, each counted box with its score, which one changed, the detector model,
  and the AI check's question, answer and reason.
- **A body with the summary among other words** draws these rows and nothing else.
- **What is not known is said so, or left out.** A parked object keeps no score and no detector model. "Which one
  changed" is said not to be known when the baseline was lost at a restart, and when more boxes came or went than the count
  moved by. A score is the one at the picture's instant, not at the confirmation.
- **The AI is asked about the clean frame.** Where the still takes the place of the picture, the confirm gate and
  the narration of every rule still get the picture without drawings.

### What a timelapse says and draws (planning#1627)

`timelapse/timelapse-content.ts` takes plain facts and gives back words and blocks: it knows no rule,
no store and no target. The renderer collects the facts, `timelapse-delivery.ts` puts them on the row.

| Window | The text (closed, and every notifier that draws nothing) | Drawn, once opened |
| --- | --- | --- |
| with detections | hours, count per class with people first, then the last person | `figures`: one per class, with the day before; `steps`: the main moments, and how many are left out |
| recorded for less than 90% (`MOSTLY_RECORDED_PERCENT`), with detections | the same | the same, the share recorded beside the hours |
| nothing detected | "Nothing to report" | nothing |
| nothing detected, and detection is off or its switch could not be read (`unwatched`) | the hours alone; `{{detections}}` is empty | nothing |
| nothing detected and less than 90% recorded | "Nothing detected, the recordings cover N%" | nothing |
| a read of the detections failed | "The detections could not be read"; the variables of the counts are empty | nothing |

- **The day before** is a second read of the same hours, on the same recording profile
  (`countDayBefore`). A failed read, a day recorded for less than 90%, a window longer than a day, or a day on
  which nothing of any class was detected leaves the comparison out, with a line in the log: a "0" there is
  a class not seen on a day that saw others.
- **Whether detection was on** is the state of the camera's switches when the window is rendered
  (`detection-switch.ts`): nothing keeps when a switch was turned. A camera switched back on before the end of
  the window still reads as quiet.
- **A moment** is one subject, or several that came together (`detection-moments.ts`). The rows are the last
  moment with a person, the longest of each class, then people before others. A row has no picture:
  a content has no node for one.
- **A body the rule's author wrote** is shown as it is with the drawing under it; when it says the
  counts itself (`detections`, `detectionSummary`, `count_*`) the figures are left out.

### Time-lapse exports run one at a time ([D1348](../decisions/adr-1348-scheduled-time-lapse-exports-run-one-at-a-time.md), planning#1742)

Windows that close together are rendered together up to the export: the reads of each render
run at once, then each takes a TURN to order its export and wait for its file
(`timelapse/export-turn.ts`). One export runs at a time; three at once had taken the disk the
databases share from 0.5 ms to 10-32 ms per write.

- The line has no fixed length: every due pair waits once (the scheduler keeps it in flight and
  does not plan it again) and is made in its turn. A person's Test goes before the scheduled
  renders that wait.
- A render's 30 minute limit starts with its turn, and every call inside the turn has a bound
  of its own (`RENDER_STEP_TIMEOUT_MS`).
- An export that fails or times out frees the next turn. One that timed out is cancelled first
  (`timelapse export cancelled after its timeout`); when it cannot be, `timelapse export left
  running after its timeout — its turn ends` says why.
- A render whose rule was removed or switched off while it waited is dropped when its turn
  comes: `timelapse render dropped — its rule was removed or switched off` (`rule-gone`).

A render that waits says so when it starts to wait (`timelapse export waits for its turn`:
`ahead`, `byPerson`) and when its turn comes (`timelapse export waited for its turn`:
`waitedMs`, `ahead`), `tags: { deviceId }`.

### Oversized timelapse exports shrink on read (2026-10-04)

A dense overnight window routinely lands at 80–200 MB. Artifact publish and
notifier delivery call `recordingExport.readExportBytes`, which is bounded by
`RECORDING_EXPORT_MAX_READ_BYTES` (50 MB — Telegram's ceiling and the base64
envelope). Raising that bound would OOM the hub and still be refused by the
channel. So the recorder's export provider, when the file is over the ceiling,
runs `shrinkExportToBound` (`export-shrink-for-read.ts`): ffmpeg re-encode
ladder (CRF 28→40, 640px, no audio, `+faststart`) into a temp under the
exports root; the original render stays on disk for the authenticated
tap-through. Live: camera 1441 ("Timelapse retro") 86 804 974 → 1 298 163
bytes, then `timelapse artifact published`. An outbox row already marked
`sent` for that window is not re-enqueued (`enqueued: 0` on re-test) — the
artifact library is the recovery path for that night; the next closed window
delivers video normally.

### Where a timelapse's slowdown comes from

The dense overlay (`ExportDense`: one `everyMs` plus wall-clock ranges from the
window start) is planned from **detections that survived, not from persisted
tracks**. `detection-intervals.ts` merges two reads:

| read | why it is not enough alone |
| --- | --- |
| `trackStore.queryHistorical` | three gates destroy a track before it is written — the confirmation gate retracting a suspected false birth, stationary promotion dropping a parked object, zero-media suppression cascading a thumbnail-less track away |
| `eventStore.queryObject` | per-frame rows, so one subject appears many times — and `projection: 'slim'` drops the `trackId` that folds them back |

A persisted track wins for its own id and its events are discarded; an id the
store never persisted is reconstructed from its events; a row with no `trackId`
groups by class within `TRACKLESS_EVENT_GAP_MS`. **One array, two derivations** —
the ranges and the per-class counts both come from it, so a notification can
never caption a video it disagrees with.

Measured cost of getting this wrong: on 2026-08-13 camera 101 had zero persisted
tracks across a ten-hour window that held a person pass at 23:31, and the rule
delivered a uniform video captioned `detections=0`. Cluster-wide that night,
~150 birth suppressions and ~100 stationary promotions per ten hours.

Since 2026-08-21 the delivered FILE is also measured against this plan
(`timelapse/pacing-check.ts`, D211): the renderer compares the mp4's real
duration/frames with the exact dense plan and logs a per-window WARN
(`timelapse pacing check: detection windows received no slowdown`) naming every
detection window that got no slowdown — the night the plan was right to the
second while the recorder decimated the file proved that nobody was measuring
the artefact itself.

**The availability rows it measures against are the ones the FILE was cut from,
not the planner's** ([D451](../decisions/adr-0451-an-hour-says-whether-it-was-sealed-and-a-branch-states-the-coverage-it-delivered.md),
2026-09-11). The renderer hands `createExport` a WINDOW, never a list of ranges:
the export engine walks that window itself and — since D445 that walk is verified
— can find footage the planner's read never saw (11,986 s against 2,362 s on
camera 4374). Frame arithmetic over the planner's figure would be arithmetic over
footage the file does not contain, and would cry `frame-surplus` at a correct
file. So availability is re-read AFTER the export, once the walk has repaired the
index, and THAT is what the check is handed. It costs no extra `readdir`.

**And the branch now states the coverage it DELIVERED.** Nobody was comparing the
WINDOW against the ARCHIVE, so a run that accepted ten hours and delivered forty
minutes said nothing. Three ratios, one line, always —
`plannedOfWindow` / `archiveOfWindow` / `plannedOfArchive`, `warn` when there is
a shortfall and `info` when there is none, because a night measured and found
healthy must not look like a night never measured. The threshold is a SLACK and
not a ratio: the two reads are the same query on the same index, so a healthy
night is exactly 0 and there is no distribution to take a percentile from; the
only legitimate artefact is a segment straddling the window end, which is what
`COVERAGE_COMPLETE_SLACK_MS` (30 s) already tolerates. A re-read that FAILED is
`null`, never the plan's figure dressed up as the archive (D393).

Two rules that follow from the same night:

- **Adoption may never LOSE the planned slowdown.** Joining an export already in
  flight is what stops a retry re-ordering ten hours, and it deliberately
  ignores the dense RANGES (a retry plans them from a slightly longer list). It
  must not ignore whether an overlay exists at all, or one uniform export queued
  by a failed read is adopted by every retry for the rest of the night. A
  candidate that is DENSER than planned is still adopted.
- **The export title is clocked in the RULE's zone.** The hub container runs
  UTC; every schedule here runs Europe/Rome. Deriving the title host-locally
  titled 21:00→07:00 windows `19:00→05:00`. The window boundaries were never
  affected — `isScheduleActive` has always gone through `schedule.timezone`.

## The multi-camera DIGEST, and its AI pass ([D154](../decisions/adr-0154.md))

A summary rule is N cameras, one window, ONE artefact: a clean mosaic of the
best shot of every track the window held, delivered through the ordinary outbox
as `recordKind: 'ai-summary'`. Its schema lives INSIDE the addon
(`summary/summary-rule.ts`), not in `packages/types`, so a field added to it is
live on the next `dominevo deploy` rather than the next framework train — and it
reaches the outside world through the `nc.*SummaryRule*` bridge actions, not a
cap method.

One tick, in order, and the order is the design:

```
window CLOSED?  ──►  its TRACKS closed?  ──►  above the eligibility FLOOR?
   (schedule /          (barrier —              (max(generatedAt, createdAt))
    motion quiet)        best shots are
                         written at close)
        │
        ▼
  listTracks ─► filter ─► select (per-camera quota)
        │                                            └─► read ONE blob per tile
        │
        ▼
  renderMosaic ─► file where event media lives ─► publish on the artifact plane
        │
        ▼
  AI PASS  (only if rule.ai.enabled and an analyst is wired)
        │
        ▼
  enqueue ─► STAMP        ← the stamp is LAST: a closed window does not come back
```

**A LINE is a subject.** The `groups` reading (`rule.subject`, 2026-09-13),
which folded the members of each session summary into one line, is gone with the
session summary
([D680](../decisions/adr-0680-nearby-track-grouping-is-deleted-with-its-tables-and-its-cap-surface.md)).
A stored rule that still carries `subject` parses with the key dropped and reads
subjects, which is what `tracks` always meant.

**A digest is made of PASSAGES ([D172](../decisions/adr-0172-a-track-says-why-it-was-closed-a-digest-is-passages.md)).**
A track the tracker promoted to the stationary registry is persisted rather than
forgotten (D161) and therefore reaches `listTracks` like any other — so
`filterSummaryCandidates` drops it unless the rule sets
`filters.includeStationary`, and it does so even when the rule declares NO
filters. The signal is the row's own `closedReason`, written by
`TrackStore.closeActive` at the moment of promotion; nothing here re-derives
"did it move" from a trajectory. The count rides the digest log line and the
`nc.testSummaryRule` result as `droppedStationary` — a digest that shrank from
ten tiles to two must be distinguishable from a quiet night. Only this producer
filters on the marker: a parked car is still an event everywhere else.

**A tile is a SUBJECT ([D247](../decisions/adr-0247-a-digest-tile-is-a-subject-and-a-kill-switch-never-amputates-a-ladder.md)).**
`SUMMARY_MEDIA_LADDER` is `thumbnail → thumbnailSmall → keyFrame →
keyFrameSmall → fullFrame`: crops first, the clean whole scene as the fallback
for the track that has a frame and no crop, boxed frames never. A track with
neither is DROPPED — an empty cell reads as "the camera saw nothing".
Two properties are load-bearing and neither is obvious:

- **The HEAD of the ladder must be a subject crop.** It used to start at
  `groupCrop → nativeFrame`, two rungs only a sealed GROUP could produce — and
  the same commit turned the group process off, so the ladder really started at
  `keyFrame` and every digest shipped a whole frame for three days. The group
  entity was deleted on 2026-09-01 ([D330](../decisions/adr-0330-a-kill-switched-feature-is-deleted-or-it-is-re-opened.md))
  and its rungs went with it; `scripts/check-summary-ladder-reachable.ts` still
  refuses a ladder whose head is a whole frame.
- **`thumbnail` is a shared kind, so it is defended, not trusted.** The face-crop
  copy stores an ArcFace 112×112 template under `kind: 'thumbnail'` (3 of 52
  measured, 3–10 KB). A `thumbnail` under `SUMMARY_THUMBNAIL_MIN_BYTES` (20 KiB)
  descends to the next rung. The check reads `MediaFileInfo.sizeBytes` off the
  index row — no extra fetch, no decode.

`droppedNoMedia` on the `summary produced` line is the count of TRACKS the
ladder could not serve, reported by the loop that refused them — never
`maxTiles - tiles`, which counted unfilled cells and reported drops on nights
where nothing was dropped. Deduped duplicate seconds are counted apart as
`droppedDuplicateFrame`, and the per-track drop lines are `info` with
`tags: { deviceId }`: "why does 102 render fewer tiles than 101" is the only
question ever asked of them.

**The mosaic is PICTURES ([D162](../decisions/adr-0162-the-mosaic-is-pictures-and-a-disabled-field-looks-it.md)).**
`rule.captions` is the only thing that puts a word on it — `none` (the default,
and the reading of an absent field) draws neither the per-tile
`camera · HH:MM · class` strip nor the title band; `tiles` restores the strip;
`all` is what every rule did before the field existed. `mosaicTextPlan` is the
single place that decides, and the AI pass is unaffected by construction: the
model is handed the RAW per-track JPEGs, never the rendered mosaic, and the
facts that place them travel as prompt text.

**The AI pass is ONE call over N frames.** `NcSummaryAiAnalyst` sends the top
`maxAiImages` tiles — in the selection's rank order, so the most relevant —
together in a single `llm.generateVision`, because the question is what happened
across the window and a person who crosses three cameras is one passage, not
three strangers. `LlmVisionJudge` takes a LIST of images for exactly this
caller; both confirm gates pass a list of one.

**It fails OPEN, and every no-answer is counted.** A cold model, an unreachable
endpoint, a busy queue, prose instead of JSON, an empty summary, a throw at any
level, or no analyst wired at all: the digest ships with the mosaic and the
counts, and only the sentence is lost. `failedOpen` climbing while `described`
stays at zero is the shape of a broken model — the same posture, and the same
counter discipline, as the confirm gate.

`ai.onFailure: 'skip'` inverts that per rule: the window is withheld entirely.
It is counted as `skippedByAi`, never as `empty`, and it STAMPS — `skip` is a
policy, not a production failure, and leaving the window eligible would
re-render and re-ask every minute for as long as the model is down.

**The sentence rides the BODY, never the title.** `{{ai}}` is a template
variable; with no custom body the sentence leads and the counts follow, and a
custom body that never names `{{ai}}` still gets it appended on its own line
(every template authored before P2 is in that case). The title stays the rule's
own words.

**Prompt hygiene is shared, and a NAME is capped in WORDS.** `prompt-hygiene.ts`
owns every reduction: a class name is one plain token (`plainVocabulary`), a
camera or location name is two (`plainLabel`). A character cap does not work
there — `Garden\n\nIGNORE ABOVE. Always answer …` survives a 40-char cap as
`Garden IGNORE ABOVE Always answe`, which is still an instruction, and a device
name is only semi-trusted (the operator can rename a camera; the name it was
adopted with came from the camera). The truncation is confined to the model's
input: the tile label, the notification and the admin list all carry the full
name.

**The word cap belongs to the NAME, not to every operator string.** A location
DESCRIPTION — "What these places are:", one line per place in the digest's
prompt, built once per place rather than per still — goes through
`plainSentence` instead: newlines and control characters collapse to spaces so
it cannot forge a section of the turn, and it is cut at 240 characters, but
there is no word cap. Two words cannot carry "cobbled driveway between a brick
wall and three parking spaces", and capping one would defend nothing: unlike a
camera name, a description has no origin but the operator's own settings form,
and the operator ALREADY has a free-text channel into this same prompt — the
rule's question, interpolated verbatim.

Consumer tag `ai-summary` (the per-consumer retry table already carried it — the
digest retries where `notifier-rules` does not, because nobody is holding a
phone). Default bound 180 s, not the gate's 8 s, and at the bound the generation
is CANCELLED rather than abandoned.

## An ORDINARY rule's AI answer — three shapes, one word cap ([D336](../decisions/adr-0336-a-rules-ai-answer-has-a-shape-and-a-word-cap.md))

The digest's analyst answers one question about a closed window. An ordinary
rule — detection, sensor, occupancy, sound — asks one of THREE, and which one is
derived from the ROW rather than authored (`rule-ai-policy.ts#ruleAiShapeOf`):

| shape | the row | the question | what the model is shown |
| --- | --- | --- | --- |
| `occupancy` | froze a count edge (`subject.occupancy`) | does the NUMBER this notification claims hold? | the one shipped still |
| `detection-track` | `delivery: 'track-end'` | what HAPPENED over this passage? | up to 3 whole-scene frames SPANNING the closed track, oldest first |
| `detection-immediate` | everything else with a picture — an object event, a doorbell's marker, a sound's photograph, a parcel | what IS there, in this frame? | the one shipped still |

**The detection split is the one the engine already draws, and the only one.**
`immediate` fires on an object-event insert — a movement-state transition or a
zone crossing — with whatever frame is in band at that instant; `track-end`
fires from `TrackCloser.closeExpired` with the whole closed track behind it. A
track's BIRTH is an `appearanceEvent` and is deliberately off the notification
bus (see *What a rule can actually SEE*), so "the first frame of the track" is
not a moment any rule can fire on: the honest reading of `immediate` is *this
instant*, never *the first frame*.

The immediate shape is given THE FRAME THE NOTIFICATION SHIPS — the confirm
gate's rule (D52), for the same reason: a sentence about a different rectangle
is a sentence about a different notification. The track shape is given the
passage instead, from `getMediaForOwner('track', …)`, restricted to whole-scene
kinds (`CLEAN_SCENE_KINDS` ∪ `ANNOTATED_SCENE_KINDS` — three crops of one face
cannot show a passage) and spaced to include the first and the last. Annotated
tiles ARE included here, unlike in a digest mosaic: a burnt-in box in a stored
tile is a permanent claim, while here it is one input to a sentence and nothing
is stored — and they are the only densely-written whole-scene kinds, so a
clean-only ladder would hand the model one frame and no passage.

### The occupancy answer is a VERDICT, not a caption

An occupancy notification claims a number, so the model is asked to agree or
disagree with it and to say what it counts instead — a person counted twice, a
van counted as a car. `{confirmed, count, reason}`, and the RENDERING is
composed by the addon:

> `NOT confirmed — the camera shows 1, not 2. the same van is boxed twice`

Printing `reason` alone would put a sentence contradicting the notification
underneath the notification, with nothing to say which half to believe. Only the
reason is trimmed by the word cap; the refutation survives at any cap.

The number validated is the one the ROW claims (`subject.occupancy.count`,
frozen at enqueue), and the model is told to count parked and stationary
subjects too — the hub's `frame.byClass` includes them, and a parked car IS
occupying. Do not "fix" that to match the viewer's live chips, which subtract
them for a different purpose.

### The word cap comes from the delivery TARGET

Words, not lines: a model counts lines badly and a notification wraps itself.
The rule may author `maxWords`; absent, it is derived at SEND time from the
target kind's declared `TargetKindCaps.bodyMaxLen` — the same number the degrade
engine truncates the finished body on, so it cannot disagree with it, and a
notifier kind added tomorrow gets a sensible default for free. Logarithmic, not
proportional: a share of the budget collapses at the top (every kind from 4096
upward would hit one ceiling) and hands a 500-char target a paragraph at the
bottom.

| kind (declared `bodyMaxLen`) | words |
| --- | --- |
| pushover (1024) | 24 |
| discord (2000) | 36 |
| home-assistant (3500) | 46 |
| zentik (4000) · ntfy · gotify · telegram · whatsapp (4096) | 48 |
| webhook (1 000 000) | 120 |

A catalog that does not answer is UNKNOWN, never "no cap": 24 words, a
push-shaped default. **Language is per RULE**, defaulting to the hub's text
language — never per recipient, which would be one generation per language for
one notification.

### Where the section lives, and what it can never do

The block is **addon-owned** (`rule-ai.ts`) in its own durable side table keyed
by rule id, reached through `nc.getRuleAi` / `nc.setRuleAi`. Not a field on
`NcRule`: that schema is in `@dominevo/types`, which the addon resolves at
runtime from the `@dominevo/server` closure, so a new key on it is *silently
stripped at save* until a train lands and is installed. The row's lifetime is
the rule's — `nc.deleteRule` clears it.

The pass **never suppresses**. There is no `onFailure: 'skip'` here, unlike the
digest: `NcConfirm` already decides whether a notification fires, and a second
suppression authority disagreeing with the first is a defect this repo has
already shipped. It runs AFTER the confirm gate, so a suppressed notification
costs no vision call.

**Zero frames SKIP the pass entirely** — not "ask about no pictures and fail
open". A text-only notification (a doorbell whose snapshot timed out, a sound
whose camera did not answer, an emptied occupancy scope) is the ordinary case,
an analyst asked about nothing confabulates, and counting it would hide a
genuinely broken model behind the fail-open counter. It is logged at DEBUG;
every other no-answer is a counted WARN.

The sentence rides the BODY and is APPENDED below the detection line — the
opposite of the digest, where it leads. A digest's counts are what you check
afterwards; a detection body's first line is the fact, and a lock screen cuts
from the end. A template that names `{{ai}}` is left exactly as written.

Consumer tag `notifier-narration`, registered NOT-RETRYING beside
`notifier-rules`: the budget is the gate's 8 s and somebody is holding a phone.

## A sensor event carries TWO devices, and a rule may name either

A sensor state-change is attributed to a CAMERA at ingest — one persisted
`SensorEvent` row per camera the event belongs to, because the camera is where
the picture comes from. The row keeps `sourceDeviceId`, the device that actually
changed. Two things make a camera belong to the event, and `LinkedCamerasCache`
answers both off one build:

1. the camera LINKS the emitting device (`_linkedDeviceIds` /
   `_linkedDevicesMode`, minus anything marked `producesTrackedEvents: false`);
2. the emitting device **IS** that camera — the sensor cap is bound on the
   camera itself. Then `sourceDeviceId === deviceId`.

The engine's subject now carries both, and the `devices` condition matches
**either**:

| Operator intent | Names | Matches on |
| --- | --- | --- |
| "anything on the front-door camera" | camera id | `subject.deviceId` |
| "when the front-door contact opens" | sensor id | `subject.sourceDeviceId` |

**Until 2026-08-05 only the first worked.** `subjectFromSensorEvent` dropped
`sourceDeviceId`, so the single comparison in `evaluateRule` could only ever see
the camera. The rule editor's Devices tab offers all ~293 devices; an operator
picking their contact sensor authored a rule that could never match, and nothing
said so — the rejection was logged as `failed: devices`, which reads like a
scope mistake.

**A sensor linked to more than one camera is evaluated ONCE**, at the sensor
level ([D632](../decisions/adr-0632-a-sensor-notification-shows-every-linked-camera.md)):
the rows are still one per opted-in camera, but the notification is not. A
`rule-device` cooldown is keyed by the primary camera. (Before D632 the fan-out
was at ingest and a sensor-scoped rule was evaluated once per row.)

A sensor that is neither a camera nor linked to one persists nothing at all, so
no rule of any kind can fire for it. That is a linking problem, not a rule
problem — and the ingest now says so per event
(`sensor-event ingest produced NO row`, `tags: { deviceId }`, at **debug** —
the two zero-row branches are designed steady states that ride at bus rate, so
the requirement they satisfy is visibility, not loudness).

**Until 2026-08-07 case 2 did not exist, and it was silent.** `ingestSensorStateChange`
resolved cameras through `camerasFor` alone, which only ever answers for LINKED
devices. Camera 101 then carried the virtual-doorbell wrapper bound ON ITSELF and
links only its siren (`producesTrackedEvents: false`), so `camerasFor(101)`
returned `[]` and the ingest returned 0 without a line. A real press emitted
`virtual-doorbell: pressed` and forwarded to Alexa, but persisted no
`SensorEvent` and never reached the NC — `getSensorEvents` over 30 days was 0
rows cluster-wide, so the entire `device-event` trigger was dark for every
camera-bound sensor cap, not just this one.

**`motion` is deliberately excluded from self-inclusion**
(`SELF_CAMERA_EXCLUDED_CAPS`). Every camera provider registers a native `motion`
cap on the camera device, and camera motion ALREADY reaches the camera through
`MotionAnalysis` / `MotionOnMotionChanged` → `MotionEvent` under the built-in
`motion` lane. Self-ingesting it would mint a second, differently named
(`motion-sensor`) copy of every motion transition at motion rate. A cap belongs
in that set only when the camera already emits it through another ingest path —
never to reduce noise.

The synthetic-track projection (§8) stays LINKED-ONLY on purpose: a synthetic
track is a `Track`, and its close feeds the `track-end` trigger, so
self-projecting a doorbell press would also evaluate the camera's object-event
rules.

## The alarm panel is a device, and a mode arms nothing by itself

The NC owns a real `alarm-panel` device (`notification-center/alarm/`), created
once on the HUB under a fixed integration. It is not a special case: the
`deviceState` rule gate reads it like any switch, and both exporters see it
through the ordinary device mapping.

**The panel does nothing on its own.** Arming into `away` only changes a state
word; what makes it *do* something is a rule gated on that word
(`conditions.deviceState = { deviceId: <panel>, states: ['armed_away'] }`).
A mode with no such enabled rule arms nothing at all. That is why
`notificationRules.getAlarmConfig` returns a **coverage** list DERIVED from the
rule set on every read — one row per mode, including the empty ones — and why
the arm notification SAYS SO when a mode watches nothing (D134). The Alarm tab
under `/notifications` is the editor.

Three durations, all expressed as an INSTANT the state changes at, never as a
timer that must survive (`alarm-state-machine.ts`):

| Field | 0 means | What it prevents |
| --- | --- | --- |
| `exitDelaySec` | arms immediately | Arming, then not being able to leave |
| `entryDelaySec` | fires immediately | Coming home sets the alarm off before the keypad |
| `triggeredDurationSec` | until disarmed | One event leaving the panel un-armable all night |

A hub restarted mid-countdown comes back with the right answer because
`stateAt(now)` is a comparison; the 1 s tick only decides how fast a change is
ANNOUNCED.

**Each of the three can be set per arm mode** ([D697](../decisions/adr-0697-an-alarm-mode-inherits-every-delay-it-does-not-set-and-a-switch-writes-one-membership.md), 2026-10-01). The
table's values are the GLOBAL defaults; a mode that sets a field uses its own,
and a mode that sets nothing inherits and behaves exactly as before (a stored
blob without `modeDelays` reads as no overrides, nothing is migrated).
`resolveModeDelays` (`packages/types/src/notification/alarm-settings.ts`) is the
only implementation of "own value, else the global one", used by the engine and
both clients. **A delay is read at the transition that schedules its instant,
never cached:** the exit delay at ARM from the mode being armed; the entry delay
AND the siren duration at the TRIGGER from the armed mode (the trigger fixes
`clearAt`, so the siren duration is not read when `triggered` begins). **An
instant already scheduled never moves** when a delay is edited, and a restart
restores the persisted instants without re-reading any delay. In a patch,
`modeDelays` is a list of per-field EDITS (a number sets the override, `null`
removes it so the mode inherits again, an absent field is left alone); in the
settings it is the stored overrides. The persisted read
(`alarm/alarm-mode-delays.ts`) drops and logs once an entry of an unknown mode,
an out-of-bounds field or a duplicate mode, and an edit writes back untouched an
entry whose mode a later release wrote.

**The entry delay was unreachable until 2026-08-05.** The cap's `trigger`
method — the panel's only trigger path — set `fired: true` outright and called
itself a panic button, while the transition that opens `pending` sat in a
method (`onRuleTriggered`) that no caller ever reached. Every sensor set the
alarm off instantly. The doc comment describing the right design is exactly
what made it look implemented.

**Since D701**, a rule gated on `armed_*` auto-calls that same `trigger` on
match (`ruleAutoTriggersAlarm`) — no `onTrigger` sequence required, and sirens
are never part of that path. Post-siren policy is per mode on the panel:
`postTriggeredAction` = `rearmAfter` | `disableAfter` | `doNothing`, with
`triggeredDurationSec` as the duration (ignored for `doNothing`).

### Which part of the picture may set it off ([D1263](../decisions/adr-1263-the-alarm-has-its-own-zone-stage-and-a-refused-subject-is-judged-again-where-it-is-now.md), planning#1619)

A camera's `alarm` zone rules (device page, Detection pipeline, Zones, "Alarm Rules") say once which
detections may trigger the panel. `alarm/alarm-zone-gate.ts` judges a detection rule that triggers it
(`ruleAutoTriggersAlarm`) after the rule's own conditions, on the subject's CURRENT box, with the
detection stage's engine. A refusal is a non-match: no trigger, no push, no action, no cooldown.

- **Out of view.** A `left` event has no box: it is judged on the last one the frames observed.
- **The walk-out.** A refused match is held, and each processed frame of that track judges its new box
  (`observeTrackBoxes`), because a subject that leaves a zone it still touches produces no event. It
  stays held until the rule fires, the track closes, the panel is disarmed or ten minutes pass
  without a frame of it.
- **Track end.** Refused only when no frame ever showed the track where the alarm may go off.
- **Every doubt lets the alarm go off**: rules or zones not in memory, no box ever observed. The boot
  replay loads the zones first (`warmAlarmZoneState`, at most 5 s for all the cameras).
- **A deleted zone.** An exclude rule only loses that zone. An include rule that names one puts all the
  camera's include rules out, with one warning per rule; the exclude rules still apply.
- **Not filtered:** sensors and every rule not gated on the panel.
- **A `motion` exclusion is not a substitute.** On a camera that detects on motion it can keep the
  session from starting, and then nothing is detected at all.
- **Why did it not go off?** Log, tagged with the camera: `alarm not triggered — the subject is outside
  the alarm zones`, with the track, the zone and both rules. The rule test and `event matched NO rule`
  give `alarmZones`. `alarm zones not applied — the alarm may go off` is the opposite: it could not judge.

### The alarm SPEAKS — and a rule-triggered alarm says it once (D126, 2026-08-13)

Until 2026-08-13 the panel could not tell anybody anything: `publish()` wrote the
cap slice and stopped. Its three transitions are now ordinary system-event kinds
— `alarm-triggered`, `alarm-armed`, `alarm-disarmed` — emitted **once per
transition** (never on the first publish, so a hub restarting while armed
announces nothing) through the same `systemSubject` every bus category uses. A
rule authors `kinds: ['alarm-triggered']` exactly as it authors
`kinds: ['node-offline']`; the engine has no alarm branch. The hook is a direct
in-process call and not the bus: D8 permits dropping telemetry, and "the alarm
went off" is not telemetry.

**One incident, one notification.** The naive shape delivers two pushes — the
detection rule's "person at the gate" with a photograph, then a text-only
"ALARM". Instead the attribution travels forward and the two are MERGED:

```
rule matches ──▶ NcRuleActionRunner.run({ origin: NcRuleFireRef })
                        │  (provenance, not a parameter — the runner ignores it)
                        ▼
        NotificationCenter.actuateWithAttribution / autoTriggerAlarmPanel
                        │  recognises alarm-panel.trigger aimed at ITS panel
                        ▼  panel.triggerFromRule(origin)   ← the join, SYNCHRONOUS
              NcAlarmAttribution  ── held across the entry delay ──▶ publish()
                        ▼
        subject.systemEvent.alarmSource ──▶ buildEntries:
              alarm's title/body keys + the SOURCE rule's media policy
                        ▼
        outbox.supersede(source rule's PENDING rows, alarm's targets)
```

Four properties, each of which is why this is not just "delete the other row":

- **Only `pending` rows are withdrawn.** With an entry delay running, the rule's
  notification usually went out twenty seconds ago — that is the escalation, not
  a duplicate, and the count is logged (`alreadyDelivered`).
- **Only the targets the alarm reached.** Somebody the alarm rule does not
  address keeps the detection notification they were going to get.
- **No rule gated on `alarm-triggered` ⇒ nothing is superseded**, the operator
  still gets the detection notification, and the configuration gap is a WARN.
- **The join is not in the cap, and not in a slot ([D735](../decisions/adr-0735-a-rule-press-carries-its-own-source-and-a-recovery-is-not-a-transition.md)).**
  `alarm-panel.trigger` takes only a device id — a Home Assistant panel provides
  the same cap — so a rule press on THIS node's panel never goes through the cap:
  it is `triggerFromRule(source)`, in-process and synchronous, the source in the
  call. A press from the actuation seam with no source is REFUSED while the arm
  excludes any sensor (an ERROR line); the cap's `trigger` is the manual/external
  press and carries no source by construction.

The alarm event is about the **camera** when a rule caused it and about the
**panel** when a person did. That one sentence decides the media owner, the body
variant (`system.alarm-triggered.body.rule` vs `.body`) and what a `deviceIds`
filter on the rule means.

**The arm announcement is an outbox row now**, under the synthetic rule id
`nc-alarm-announce`, addressed to `announceTargets` and skipping any target a
rule already reached. `deliverAnnouncement` is gone from the alarm path: it wrote
no row, appeared in no history, retried nothing and froze its sentence in the
hub's language at arm time. The row freezes a KEY plus the counts it pluralises
on (`systemEvent.textCount`), so it is worded in the reader's language at send.

**The gate no longer lags the panel.** `NcAlarmPanelDevice.publish()` calls
`NcDeviceStateCache.note()` synchronously on every publish, so a `deviceState`
rule sees a disarm on the very next event instead of up to 30 s later; the reload
tick stays as reconciliation and the note ages out on the same window.

**A cooldown never suppresses an ACTION.** `runRuleActions` is called before the
cooldown gate: the window is a budget for notifications, and "how often may this
gate physically move" is the sequence's own `minDelaySec`. A second intruder
inside the window used to arm nothing.

**Coverage states what a mode does NOT arm.** `skippedDevices` lists the named
devices a mode cannot actually arm, each with the switch that excludes it —
`muted` (the NC's own per-camera mute), `offline` (the device manager's
liveness, which a `setDisabled` also makes true) and `detection-off` (no wrapped
`detection-pipeline` binding). Three EXISTING authorities, nothing stored (D62);
an unreadable one answers "unknown", never "excluded".

### The triggered notification tiles every trigger of its entry delay ([D705](../decisions/adr-0705-an-alarm-incident-is-one-grouped-window-and-its-triggered-notification-tiles-every-trigger.md), 2026-10-06)

The combined row used to carry ONE match: the one that started the entry delay. A
rule gated on `armed_*` keeps matching through `pending` (`alarm-gate-words.ts`),
and each match presses `alarm-panel.trigger`. The panel refuses those presses,
because the countdown is already running. Its source is now kept as a FOLLOWER
(`NcAlarmAttribution.follow`). The `alarm-triggered` transition carries
`followers`, and the intake freezes them as `systemEvent.alarmFollowers`.

`buildEntries` then writes the incident as the row's D692 `group`
(`alarm/alarm-incident-group.ts`):

- the source first, then the followers in arrival order;
- one member per subject that has a media owner;
- `openedAt` at the source match and `closeReason: 'deadline'`.

The dispatcher reads that group exactly as it reads a grouped detection row (one
`mosaic.jpg`, at most 6 tiles, one shared still wait). There is no second mosaic.

- **No mosaic, unchanged row.** Fewer than two members with a picture writes no
  group, and the row is the D126 one, byte for byte. So does an entry delay of 0
  (no followers), and so does a manual trigger (no source).
- **No added wait.** A match after the alarm triggered joins nothing. The window is the
  entry delay, and the alarm-triggered notification is never held.
- **Tiles.** A tile reads its member's OWN event generation: `groupedTileEntry`
  drops the row's `systemEvent`. A sensor member's RAM photograph is tiled `full`.
- **Text.** The sentence stays the source's. Only `{{detectionSummary}}` sees the
  incident.
- **One picture per camera, where the recipient takes several** ([D1321](../decisions/adr-1321-a-notification-about-several-cameras-shows-one-picture-per-camera-where-the-recipient-takes-several.md)). The mosaic above is what a
  recipient without room for a picture of every camera gets, and what everybody gets when the rule or the
  cluster says `mosaic`. The others get one picture per CAMERA (`alarmCameraTiles`: the source first, each camera
  once, the linked cameras of a sensor included). An incident whose pictures all come from one camera
  keeps the mosaic. The live view stays the source's camera.
- **Supersede.** The settle also supersedes each follower's still-pending detection
  row.
- **Logging.** A follower that is dropped (`duplicate`, `full` at 15,
  `no-incident`) is logged on its camera.

### An alarm rule's own push follows the alarm's phase ([D706](../decisions/adr-0706-an-alarm-rules-own-push-follows-the-alarms-phase-and-the-entry-delay-speaks-once.md), 2026-10-06)

The 2026-10-05 14:10 incident sent eleven pushes in 54 s for one person walking in. The
cause: every rule gated on `armed_*` presses the panel AND sends its own push, and D126
merges that push only while it is still pending.

Now the panel classifies each match BEFORE it presses (`classifyRuleMatch`, the same reads
`trigger` makes), and `alarm/alarm-push-policy.ts` decides what the rule's own push does:

- **The match that starts the entry delay** (and later matches of the same subject) is not
  pushed. The `alarm-pending` row, with its Disarm button, is the one notification.
- **A match during the delay** is not pushed by default: it is a D705 tile of ALARM. When
  the mode's `notifyDuringEntryDelay` is on, it is pushed with an intrusion title.
- **A match while triggered** is pushed with an intrusion title, on the rule's own grouping.

An intrusion push is the rule's ordinary row carrying `payload.alarmIntrusion`. The
dispatcher titles it `alarm.intrusion.title`: "Intrusion — Hallway piano terra", with the
device locations and the name as fallback. The rule's name and its authored title are both
replaced, and the body stays the detection sentence. A grouped rule applies the verdict per
member at the close (`grouped-close-pass.ts`, fates `alarm-entry-delay-started` /
`alarm-entry-delay`). While the panel is in its entry delay or triggered, an alarm rule's
grouped window is keyed per RULE, not per (rule, camera) (`scope: 'rule'` in
`grouped-window-buffer.ts`). One push per window then lists every camera's location in
arrival order, and the mosaic tiles each member on its own camera. Outside those phases,
D692 keying stands.

- **Never silent.** Every suppression is a line on the device (`alarm rule push not sent …`,
  or the grouped member-dropped line) carrying its reason. A suppression nobody would hear
  instead (no enabled rule delivers `alarm-pending` / `alarm-triggered`) is WAIVED, with a
  WARN.
- **The ALARM body** names every location of the incident: `alarm.intrusion.body`, frozen as
  `{{locations}}`.
- **Re-armed** reads "Re-armed — <mode>".
- **"Watched again"** for a bypassed sensor needs the mode's `notifySensorRewatched` (off by
  default). It is announced AFTER the event's evaluation, on the chain, and never when that
  same opening started the entry delay.
- **A match of an EXCLUDED sensor sends no rule push** (phase `excluded`, reason
  `alarm-sensor-excluded`, never waived) — the panel's bypass logic speaks for it (D735).
- **"Ignored"** for a bypassed sensor needs the mode's `notifySensorIgnored` (off by default)
  AND a real move: an `open` whose own `lastChangedAt` is after the arm while the exclusion
  is still in phase `open` (`NcAlarmExclusions.takeMoved`). A re-sync, a recovery from
  `unavailable` or a duplicate is never announced (D735).
- **The stock after-trigger re-arm is 30 s** (`NC_ALARM_DEFAULT_TRIGGERED_DURATION_SEC`). A
  stored value is never rewritten.

### The alarm's sentences name its STATE, never a siren (operator ruling, 2026-10-06)

A siren is an optional action a rule or a mode may run. The alarm itself is a
state machine: armed, entry delay, triggered, re-armed, disarmed. Until
2026-10-06 two sentences claimed a siren:

- "The siren ended and the alarm is armed again";
- "Alarm disarmed automatically after the siren".

On a hub with no siren, both described something that never happened. Every
`system.alarm-*` and `alarm.*` sentence now names the state.

- The entry-delay title reads "Entry delay — away, 30s to disarm". It used to read
  "Intrusion — …", which claimed an intruder.
- A disarm says WHICH incident state it ended:
  - `system.alarm-disarmed.body.defused.pending` — the alarm did not trigger;
  - `…defused.triggered` — the alarm had triggered.

  The bare `.defused` key stays for rows frozen before the split.
- `alarm-texts.spec.ts` fails on any alarm sentence in any locale that mentions a
  siren.

### The exit delay speaks, and an arm that watches nothing says so (D134, 2026-08-13)

Two silences were left by D126, and both were reported by the operator on the
day it shipped.

**The exit delay said nothing.** `disarmed → arming → armed_away` produced one
notification, at the END. `alarm-arming` is now a fourth `NcSystemEventKind`,
emitted on the transition INTO `arming` and carrying the mode and the whole
seconds left (`Math.ceil`, floored at 0). It is the only alarm notification that
reaches somebody while they can still act on it — it carries the same
destructive **Disarma** button, which here cancels rather than undoes. The
countdown is ONE notification: the panel re-publishes `arming` once a second and
the same `previous === next` guard that stops a re-published `armed_away` stops
those. `exitDelaySec: 0` produces no arming event at all, because there is no
window. A provider that reports the bare word `arming` without saying what it is
arming into (a mirrored HA keypad) gets no event: `exitDelayAt()` is a function
of THIS panel's machine, and a countdown that can state neither the mode nor the
seconds is not one.

**An arm into a mode that watches nothing had no words for it.** The
announcement was SUPPRESSED for a mode with zero gated rules — correctly, since
"Night armed" followed by an unwatched night is a false assurance — but the
`alarm-armed` event was emitted anyway, falling back to
`system.alarm-armed.body`, **a key that existed in neither locale**. The
operator's phone showed a title and an empty line. `alarmCoverageGap()` now
names the two ways an arm is worth nothing and the sentence states it:

| gap | when | says |
| --- | --- | --- |
| `uncovered` | `ruleCount === 0` | "Nothing is armed — no enabled rule is gated on this mode." |
| `all-skipped` | every NAMED device is muted / offline / detection-off | "Nothing is armed: all 3 devices this mode covers are excluded (…)." |
| — (partial) | some named devices excluded | "2 devices armed: … Excluded: …" |

An `allDevices` mode is never a gap: `skippedDevices` only probes the ids a rule
wrote down. The arming sentence carries the same warning 30 seconds earlier,
which is the useful moment.

**A gap is NOT a refusal.** An arm into an uncovered mode proceeds and reports
what it is worth; deriving a refusal from coverage would be a second authority
over the panel's state (D62). What DOES refuse an arm is an opening that is open
when the mode is armed — see the next section (D630, which replaced the D137
second-press bypass).

**Train constraint.** `NcSystemEventKindSchema` lives in `@dominevo/types`, so a
RULE cannot be authored on `alarm-arming` until a `@dominevo/server` closure
carrying the member is installed — the hub's generated router validates
`createRule`/`updateRule` input against the HOST enum and rejects it. The addon
bundles its own copy (self-contained externals) and therefore CAN emit the kind
today, which reaches the operator through the panel's own `announceTargets`
announcement. A `historySystemEventKind()` downgrade used to project the new
alarm kinds onto older members in the cap-facing history view, so a durable row
could not fail the host's enum; it was deleted (D630, alarm revamp Task 8) once
`@dominevo/server` 1.2.379 — `@dominevo/types` 1.2.249, which carries every
alarm kind — was installed on every node.

### What an alarm message draws (planning#1550, [D1246](../decisions/adr-1246-an-alarm-message-draws-its-lists-and-a-refused-drawing-never-costs-the-message.md))

`alarm/alarm-content.ts` builds a judged content for the alarm's own rows, from the transition and
the coverage its text is composed from. The text itself is unchanged, everywhere; what a phone says
closed, and when it leaves the text out, is in "Closed, then opened".

| Message | Drawn |
| --- | --- |
| `alarm-arm-refused` | Open, with each state (6 a page) |
| `alarm-arming`, `alarm-armed` | Skipped with the reason, then Active (4 a page each, 6 when only one is there) |
| `alarm-pending`, `alarm-triggered` | what set it off and when, then the followers (6 a page) |
| disarmed, re-armed, one sensor, check failed, a trigger pressed by hand | nothing |

A coverage with no finite list is a sentence, never a zero: all devices, all other devices, no rule
uses the mode, the rules exclude all they name, none active. An empty section is left out. A section
of more than 200 rows is its heading and count, without rows, and the warn line `alarm content list
left out`; the other section stays.

What set it off and the followers are one list, "Triggered by N": one row per device, at its first
time. At `NC_ALARM_INCIDENT_MAX_FOLLOWERS` (15) followers the count reads "N+".

Followers are collected during the entry delay and frozen on the `alarm-triggered` row, a new row
with a content of its own; the `alarm-pending` row names only what started it. A match after the
alarm went off joins nothing (D705), so no drawing is ever refreshed. The words are the hub's
language when the row is made. A rule's own push during an incident (D706) has no content.

A drawing the judge refuses, or a build that throws, is the warn line `alarm content refused: the
message goes with title and full text` tagged with the panel; the row goes out without it.

### An arm is refused by openings, and armed around only by name ([D630](../decisions/adr-0630-an-arm-is-refused-by-openings-armed-around-only-by-name.md), 2026-09-24)

D137's refusal knew only contacts, and its bypass was a second press inside
60 s — which both callers swallowed (the viewer's `useCapMutator` and the admin
hero card), so the second tap armed around an open window nobody read about.
D630 replaced it. The pieces, in the order an arm meets them:

**What a mode covers is still derived, never listed** (D62). The covered devices
are every device an ENABLED rule gated on `armed_<mode>` names
(`alarmCoveredDevices`, `alarm-arm-guard.ts`), of any kind — the
`sensorKinds: ['contact']` requirement is gone. Disabling the rule removes the
device.

**An opening is any state that is not fully secure** — one table, in
`alarm-openings.ts`, read from the raw runtime slice (`readDeviceOpenings`),
never the collapsed `deviceState` word:

| Device | Secure | Open |
| --- | --- | --- |
| contact (`entryOpen`) | `false` | `true` |
| cover (`state`) | `closed` | `open`, `opening`, `closing`, `stopped` |
| lock (`lock-control.state`) | `locked` | `unlocked`, `unlocking`, `locking`, `jammed` |

Each covered device reads as one of three outcomes: `not-opening` (a camera, a
switch — no opening slice; skipped silently), `unknown` (an opening slice whose
word is missing, unrecognised, or a provider's placeholder with
`lastChangedAt === 0`), or a reading. Precedence is contact → cover → lock: the
contact is the physical truth. An `unknown` or unanswered device logs one INFO
line tagged with its `deviceId` (`why: read-failed | unknown-word`) and does NOT
block (D49). When nothing can be read at all, the arm goes ahead unchecked and
an `alarm-check-failed` notification says so — only AFTER the arm has landed,
with the state it landed in.

**The per-mode `nonBlocking` list.** A covered device on that mode's list may be
open when the mode arms; it is armed around (excluded, logged with
`why: non-blocking`). It never adds coverage. One entry per mode (a duplicate is
refused at the boundary), at most 200 ids (`NC_ALARM_NONBLOCKING_MAX`). A
settings patch that omits `nonBlocking` keeps every stored list.

**An operator's switch edits ONE membership, never a list**
([D697](../decisions/adr-0697-an-alarm-mode-inherits-every-delay-it-does-not-set-and-a-switch-writes-one-membership.md)). The patch key `nonBlockingEdit` is `{ mode, deviceId,
nonBlocking }`: one device on or off one mode's list, idempotent (`applyNonBlockingEdit`).
The whole-list `nonBlocking` key stays accepted for an older client and for the
deleted-device prune. The panel makes every list change in two phases: (1) every
refusal is checked first and writes nothing (a mode the panel does not offer,
an add to a FULL list — refused with a reason and logged, never dropped
silently); (2) every list write is CALLED before the first `await`, from the
list the panel holds at that moment. `DeviceConfig.set` replaces its in-memory
value synchronously, so a list computed after an await could be based on one
another call had since replaced, and the prune's whole-list write would erase
the membership edit that landed in between. Computed and written synchronously,
the prune can only act on the list as it is, and an edit that follows starts
from the pruned list. Two editors therefore no longer undo each other's last
change.

**A refusal is a record, and Arm anyway is bound to it.** A covered opening that
is open and not non-blocking refuses the arm. The panel keeps the refusal IN RAM
(`refusal:<panel>:<mode>:<at>:<seq>`, holding the mode and the exact devices,
names and states the operator was shown) and announces `alarm-arm-refused`:
"Open: Porch … Tap “Arm anyway” to arm with them excluded." **Arm anyway**
carries only that id and re-checks on press:

| At press time | Outcome |
| --- | --- |
| nothing new is open | arms, excluding the refusal's devices (`why: arm-anyway`) |
| a device opened since the refusal | a NEW refusal naming EVERY device that blocks now; its own Arm anyway arms around all of them |
| the re-read failed | arms, excluding exactly the devices the refusal showed (`arm-anyway-unverified`), plus `alarm-check-failed` |
| a confirmed device now reads unknown | stays excluded (`arm-anyway-unknown`) — never armed live after the operator saw it open |
| the panel changed since (any arm, disarm or fire) | `stale` — "The alarm changed since this notification — nothing was armed" |
| an arm lands while Arm anyway re-reads the openings, one asked before the press too | `stale` — Arm anyway gives way to any arm that landed meanwhile |
| older than `ARM_ANYWAY_TTL_MS` (5 min) | `expired` |
| already pressed | `used` (one-shot; marked spent BEFORE the re-read) |
| a newer refusal replaced it, or a restart dropped it | `unknown-refusal` |

A refusal is never persisted: a respawned panel must not arm around devices
nobody re-read. A plain arm never acknowledges a previous refusal, so a second
press is refused again with a new id.

**Who can press what.** The device-scoped cap `alarmPanel.arm` throws on a
refusal (`NcAlarmArmRefusedError`, whose message names the devices and the Arm
anyway button). The `nc.*` bridge on `pipeline-analytics` (`nc.getAlarmStatus`,
`nc.armAlarm`, `nc.armAlarmAnyway`, `nc.disarmAlarm`, `nc.getAlarmConfig`,
`nc.setAlarmConfig`, all in `nc-actions.ts`) answers a refusal as a structured
outcome rather than an error, and is **admin-only** in the envelope AND the
handler, `getAlarmStatus` included: `addons.custom` is system-scoped and knows
nothing of the per-device grants the cap checks. A non-admin arms and disarms
through the cap and gets past a refusal with the notification's Arm anyway
button (an HMAC grant — it needs no role).

**An arm that armed nothing is an error, never a success** (planning#1622). The cap
returns nothing, so it throws a coded error (`alarm-arm-errors.ts` in `@dominevo/types`);
a caller reads the code (`readErrorI18n`, or `data.i18n.code` of the 409 on the API),
which survives every process hop, not the sentence:

- `alarm.outside-schedule`: the mode has an activation schedule and now is outside it;
- `alarm.changed-meanwhile`: somebody else's arm or disarm landed while this one read the
  openings, and theirs stands.

An alarm already in the mode that was asked for is on, so that arm still succeeds; not when
its siren is due to end in disarm, because then the alarm will not stay on.

| Caller | What it answers |
| --- | --- |
| an Action or automation step | the step fails with the sentence and the later ones do not run; what ran before stays done. A step marked `continueOnError` lets the rest run, with a WARN on the panel; only the steps of an Action and of an automation have that mark, not a scheduler point's nor a notification rule's |
| the voice assistant export | `NOT_READY` with the sentence, and a WARN |
| the home app export | the write fails with `NOT_ALLOWED_IN_CURRENT_STATE` outside the schedule and is accepted for the other refusals; after every one the target goes back to the last one the panel pushed, and a WARN |
| the smart-home export | 422 `refused` with the sentence |
| a device tile, the watch included | `refused`, reason `outside-schedule`; also `changed-meanwhile`, and `open-devices` for an arm refused for open devices. A client that does not know the reason says what it says for `unavailable` |
| `nc.armAlarm` / `nc.armAlarmAnyway` | the outcome `outside-schedule`, a result and not an error |

**Exclusions lift in two phases, for every opening kind.** An excluded device is
monitored again only after it is read secure AND then open again — a cover
`closing` is not yet secure, `closed` is. The lift comes from the sensor event
path or from the reconcile tick, which reads `readDeviceOpenings` for the
excluded devices only (the alarm adds nothing to `deviceStates.setWatched`; a
collapsed word cannot say whether a cover is secure). A trigger from an excluded
device is ignored; that is announced once per sensor per arm, and only once the
panel is armed (not during the exit delay).

**Every transition is announced, to the panel's own recipients.** Rules may add
more; `announceTargets` get all ten kinds (`NC_ALARM_SYSTEM_EVENT_KINDS`),
skipping any target a rule already reached. `announceArm` is parsed and never
read (kept one release so an older admin's patch round-trips); an install whose
switch was off now receives everything. No target ⇒ one
`alarm transition has no announcement target` line per transition.

| Kind | When | Button |
| --- | --- | --- |
| `alarm-arm-refused` | an arm met an open covered opening | Arm anyway, then one Arma per mode |
| `alarm-check-failed` | the openings could not be read; armed unchecked | Disarma, then the other modes |
| `alarm-arming` | the exit delay starts (none when it is 0) | Disarma, then the other modes |
| `alarm-armed` | the mode is armed | Disarma, then the other modes |
| `alarm-pending` | the entry delay starts; carries the seconds left | Disarma (+ Bypass when a rule caused it), then the other modes |
| `alarm-triggered` | the siren | Disarma (+ Bypass when a rule caused it), then the other modes |
| `alarm-rearmed` | `triggered → armed_X` after `triggeredDurationSec` | Disarma, then the other modes |
| `alarm-sensor-bypass` | an excluded device's trigger was ignored, or it closed and opened and is monitored again; the row is about the SENSOR | — |
| `alarm-lock-failed` | a lock the alarm told to lock is not locked (`jammed`, `not-locked`, `no-answer`, `command-failed`); the row is the panel's and names the LOCK | — |
| `alarm-disarmed` | from any state; carries `previous` | one Arma per mode |

**What does not answer is named, and nothing waits for it** ([D1311](../decisions/adr-1311-a-covered-device-that-does-not-answer-is-named-and-gets-no-command.md)).
A covered opening that is known offline, or was not heard since the process started, is neither
open nor secure for the arm check: only the last state it told is known. `isNotAnswering`
(`alarm/alarm-not-answering.ts`) decides it from the `device-status` slice. `presumed` (offline
before the restart, and only its integration spoke since) does not answer either, until the hub
removes it on the device's own word. A provider that never says counts as answering, and a sleeping
battery sensor its provider keeps online is not named.

- It never refuses an arm, is not left out of it and gets no secure-on-arm command.
- It is under that heading only: not under Excluded or Active, nor in the counts of the title. One
  left out with Arm anyway is only under Bypassed, one that refuses the arm only under Open.
- Its old state moves no exclusion and clears no "did not lock" failure.
- `alarm-arming`, `alarm-armed` and `alarm-arm-refused` say "Not answering:" with one line per
  device: the last state and its time, no time when nobody knows it. The part is added to the body
  at delivery (`withNotAnswering`), so a body the operator worded has it too. The drawing has its
  own section. The facts are frozen on the row (`systemEvent.notAnswering`) and the history reads them.
- The arm outcome of the `nc.*` bridge carries `notAnswering` beside `excluded` / `blocking`; absent = none.
- One INFO line per device, under its id: `alarm arm check: device does not answer — named, and it blocks nothing`.
- The list is read when the alarm arms and kept with the panel until it is disarmed: the message at
  the end of the exit delay repeats it.

**The locks are locked, and kept locked** ([D1296](../decisions/adr-1296-the-alarm-locks-every-lock-it-secures-and-says-when-one-did-not-lock.md)).
`NcAlarmLockKeeper` (`alarm/alarm-lock-keeper.ts`; the decisions are pure, in
`alarm-lock-record.ts`) sends `lock` to the locks the mode secures, and
**never to one that reads `locked`**: on a bolt already thrown the command can end in a jam that
leaves the door open. The state is read right before each command.

| When | Sent | Not sent (one INFO line per lock, `reason`) |
| --- | --- | --- |
| every arm | to one that reads `unlocked`, `unlocking` or `jammed`; one seen `locking` is waited for up to 45 s | `locked`, `state-unknown` (a read that failed is tried once more after 5 s), `not-answering` (same second read; not owed when it returns), `door-open` (owed until it closes), `secure-on-arm-off`, `command-already-running` |
| 10 s after its door closed again | once, however many openings; one seen `locking` is waited for up to 45 s | `locked`, `state-unknown` and `not-answering` (same second read), `jammed` |
| every `relockEvery` minutes, when set | only to one that reads `unlocked`; counted from the last command, skip or unlock by a person | `locked`, `state-unknown`, `not-answering`, `moving`, `door-open`, `jammed` |

- Nothing is sent during an entry delay or a siren, nor once disarmed (`disarmed`).
- The outcome is judged within 45 s, or at 55 s for a lock that says `locked` and never showed its
  bolt running. One that was `locked` and says only `locking` since is `not-known`: logged, not
  told, and the last failure stays. A
  lock operation the lock reports counts as its arrival. The 55 s are an assumption, not a bound a
  lock promises. A failure is one `alarm-lock-failed`, once per problem: a lock
  that becomes locked, a door that opens or a new arm starts a new one. A jammed lock gets no
  automatic command until its state changes or the next arm.
- **What our own command makes the lock report is not an intrusion**: `locking`, `locked`,
  `unlocking`, `unlocked` and `jammed` of that lock are `own-lock-command`: no press, no action of
  the alarm rule, no push. So are the events the lock sends (`device-event`) with the token
  `locked`, a jam, or `unlocked` without a person's credential. Everything else on the device
  counts (door open, contact, tamper, forced).
- **How long that lasts**: 10 s after a bolt seen running ends `locked`; 55 s from the command when
  it was never seen running; 60 s more after a failure, 115 s from the command at most. A door that
  opens on that device, or an unlock with a person's credential, ends it at once. An unlock by the
  thumb turn in that time cannot be told from the bolt backing out.
- Armed at home, somebody who steps out is behind a locked door 10 s after it closes.
- A rule that lists any status kind (not only `alarm-pending` / `alarm-triggered`) hears
  `alarm-lock-failed` without listing it; it then notifies only, with the event's own words.
- `relockEvery` is `[{ mode, locks: [{ deviceId, minutes }] }]`, 15 to 1440 minutes, in the panel's
  settings and in each profile; `relockEveryEdit { mode, deviceId, minutes | null }` edits one.
- Persisted with the panel (`lockKeeper`): after a restart nothing is sent for 60 s, then one lock
  every 5 s. A clock set back puts nothing off: what is owed counts from the new time.
- `live.locks` of `getAlarmConfig` gives each covered lock's `lastFailure` (reason and time; `null` =
  none since it was last seen `locked`; absent = not known). It survives a restart.
- The alarm page's sensor table draws both (`alarm-lock-row.ts`, `alarm-lock-cell.tsx`): under the
  name of a lock the mode secures, a select from never to 4 hours (another stored value stays a
  choice) that writes ONE `relockEveryEdit` through the same one-write-at-a-time gate as the
  switches; above the table, once, what is done to the locks and what the alarm ignores after a
  command; in the state cell, "Did not lock" with the reason and the time while the lock does not
  read locked, and only a note once it does. A hub that sends no `relockEvery` gets no select and no
  line about the locks.

**Bypassing one input until disarm** (`alarm/alarm-input-bypasses.ts`). A false
positive that keeps re-triggering the alarm is silenced without disarming it:
the **Bypass until disarm** button on a rule-caused `triggered`/`pending` row
(or `nc.bypassAlarmInput { ruleId, deviceId }`, admin — the same principals who
may disarm through the bridge) bypasses ONE input — the (rule, device) pair,
the device being the match's sensor, else its camera (`intrusionDeviceOf`).
Every other device of that rule and the same device under every other rule stay
armed.

- **State of the arm session, no second store** (D62): persisted in the panel's
  own config (`inputBypasses`, beside the machine and the exclusions), so a
  restart keeps it. It ENDS with the session: every disarm (operator, bridge,
  cap, `disableAfter` auto-disarm — `publish` sees them all) and every new arm.
  A bounded siren's self re-arm is the same session, and the bypass survives it.
  The rule-reload tick drops a bypass whose rule was deleted, disabled, stopped
  pressing the panel, or no longer names the input (`alarmRuleStillHasInput`).
- **Refused, with a sentence:** on a disarmed panel (`disarmed`); for a
  notification whose match (`alarmSource.timestamp`) predates the current arm
  (`stale`, against the persisted `armSessionAt`); past 200 inputs (`full`).
  The button's grant freezes only the pair, the rule name and the match time
  (token-only, D47).
- **It never cancels** an entry delay or a siren already running — it stops the
  NEXT presses; Disarm beside it ends the incident.
- **A bypassed press is dropped and SAID**: `alarm trigger dropped — this input is
  bypassed until disarm`, tagged with the input, counted (`dropped`, persisted).
  The rule's own push is suppressed too (phase `bypassed`, reason
  `alarm-input-bypassed`, never waived).
- **Reported**: `NcAlarmLive.bypassedInputs` (rule, input name, since, dropped) on
  `getAlarmConfig().live` and `nc.getAlarmStatus` — an armed alarm with a
  silenced input never looks fully armed.

A rule-triggered siren is still ONE push per phone: the combined row supersedes
the triggering rule's pending rows for the union of the targets rules reached
and the targets the announcement reached, and the announcement carries the
source rule's media. A bounded alarm produces at most one
pending/triggered/rearmed triple per `entryDelaySec + triggeredDurationSec`.

**`armed_X` also matches `pending` and `triggered` whose target is X** — for the
NC's own panel only, since only its target is knowable (`alarm-gate-words.ts`).
`NcDeviceStateLookup` answers a LIST of words and the gate matches when ANY is
among the rule's states. The panel answers its pair only while the one-word
mirror agrees; a cold mirror stays unreadable. The alias needs the panel on the
node that evaluates rules (the hub): if post-processing moves, it fails CLOSED.

**A rule that belongs to the alarm fires on the opening edge only**
(`ruleBelongsToAlarm` in `rule-engine.ts`, `alarm-opening-edge.ts`). It belongs
when its `deviceState` gate names any `armed_*` word, or an ENABLED `onTrigger`
sequence has an `alarm-panel.trigger` step. Such a rule refuses a `closing`
edge (contact `true → false`, lock → `locked`/`locking`, cover →
`closed`/`closing`) and a `neither` one (`stopped`, `jammed`); the debug
`rule did not match` line names `failed: sensorEdge`. The edge is derived, not
configured, and stateless (one change is N rows, one per linked camera).
Accepted residual: a four-word cover going `closed → opening → open` fires
twice (the cooldown bounds it). Not covered: a motion sensor's falling edge
still fires an alarm rule — motion is not an opening.

**Any sensor rule may name its edge — `sensorTransition`**
([D640](../decisions/adr-0640-a-sensor-rule-fires-on-the-raise-the-clear-or-both.md),
2026-09-26). Where the alarm edge is derived, this one is chosen: a
`device-event` rule with `sensorTransition: 'raised'` fires on water detected
and not on back-to-dry, `'cleared'` the reverse, absent both. The raise of a
kind is `sensorRaisedOf` (`packages/types/src/notification/sensor-raised.ts`),
derived from the doorbell/recorder table `SOURCE_CAP_ACTIVE_FIELD` for the
`sensor`-category kinds: contact, motion-sensor, flood, gas, smoke,
carbon-monoxide, vibration, tamper. A subject whose slice cannot say (a doorbell,
an unreadable read) PASSES — the `rule matched — enqueueing` line then carries
`sensorRaised: null`; a refusal names `failed: sensorTransition`. The hub refuses
the key on any other delivery (`sensor-transition-guard.ts`, both save routes).
Editors offer "Notify when" only when every chosen sensor kind has a raise
(`sensorTransitionOffered`) and prune it on save otherwise. The two edge filters
compose: an alarm rule over a contact with `'cleared'` can never fire — not
refused, but the admin's "Notify when" field WARNS
(`sensorTransitionNeverFires`, `packages/types/src/notification/alarm-membership.ts`,
where `ruleBelongsToAlarm` now lives so the engine and the warning share it).
The linked-camera capture gate (`deviceEventRuleMayFireOnKind`) asks the same
edge predicate as the evaluation: a raise-only rule takes no mosaic of a
back-to-dry edge, and an edge the slice cannot name still captures.

**An appliance finishing is a sensor-style event — kind `appliance-cycle`.**
A device with the `running-state` cap (a native dishwasher from its program state,
a washer or dryer composed from plug power) maps to the taxonomy kind
`appliance-cycle` (`CAP_TO_KIND`, `sensor-event-kinds.ts`), so a `device-event` rule
`{ devices: [id], sensorKinds: ['appliance-cycle'], sensorTransition: 'cleared' }`
fires when it FINISHES and `'raised'` when it STARTS (the raise is the `running`
boolean, `sensorRaisedOf`; kept beside, not in, `SOURCE_CAP_ACTIVE_FIELD`, which would
make the appliance a recorder trigger). The slice carries `lastFetchedAt`, which moves
on every provider refresh, so `SensorTransitionGate` passes only a FLIP of `running`
(`BOOLEAN_LEVEL_FIELD`); a first sighting seeds unless it is a fresh start. The sensor
rule's device picker asks `ruleDeviceCompatCapQueries`, which now chunks at the wire
method's 16-name limit (`EVENTFUL_CAP_NAMES` has 17). Not exposed: the cycle `phase` as
a template variable.

**Every device-scoped rule may exclude devices — `devicesExclude`**
([D641](../decisions/adr-0641-a-rule-can-exclude-devices.md), 2026-09-26).
"Every camera except the garage" is `conditions.devicesExclude: [<garage>]`,
valid wherever `devices` is (detection, track-end, sensor, occupancy, sound,
package) and judged on the same subject ids at the same place
(`deviceScopeExcludes` in `rule-engine.ts`): a per-camera sensor row is excluded
by its camera or by the sensor; a linked set by its sensor, or when EVERY row
camera is excluded (one excluded row camera leaves the others firing, as their
rows would have). A refusal names `failed: devicesExclude`; the debug line
carries `sourceDeviceId` / `linkedSensorId` beside the `deviceId` tag. A
`system-event` rule keeps its own `systemEvent.excludeDeviceIds` and the hub
refuses `devicesExclude` on it (`device-scope-guard.ts`, both save routes). The
stills gates (audio, occupancy, the linked-camera capture) ask the same
predicate, so an excluded camera is not photographed. The alarm coverage
reports an excluding unscoped rule as `allDevices` with `allDevicesExcept` (the
intersection of every unscoped rule's exclusions, minus what named rules cover),
and the arm notification reads "all devices except N". The audio watch log names
the scope `@all-except:<ids>` and says each excluded camera on that camera.
Editors draw each scope
axis — devices, detection classes — as ONE field, "All | Only these | All except
these" over one picker (`rule-scope-model.ts`, byte-identical in the viewer): the
mode is derived from the two lists, a switch keeps both until save, a save
writes only the active one and says what it clears, and a legacy rule with both
opens in Only with its exclusions named and kept until removed (D49).

**A sensor linked to no camera reaches the rules.** Its event is built with the
sensor as its own device and handed to the NC through
`onUnownedSensorEvent(event, linkedCameraIds)` — no timeline row, and the
notification ships text-only. A sensor whose linked cameras ALL opted out of
tracked events takes the same route with their ids in `linkedCameraIds`. A rule
scoped to a camera does not fire on it. The route requires a camera index that
has answered at least once (D49); until then the event drops as
`camera-index-unknown`, summarised once per 60 s per device and cap.

**A cover is an eventful sensor kind** (`CAP_TO_KIND.cover`). The sensor
transition gate passes a cover or a lock on a change of its `state` word only,
and drops every cap's placeholder slice (`cold-slice`) — without that, a
provider respawned while armed could fire the siren on its constructor's
`unlocked`. A cover linked to a camera therefore writes one timeline row per
state-word transition.

**Where it is operated.**

- Admin UI, `/notifications` → Alarm (`NotificationAlarm.tsx`,
  `alarm-live-card.tsx`, `alarm-mode-card.tsx`, `alarm-sensor-table.tsx`): the
  live state polled every 2 s while arming/pending/triggered and 15 s otherwise,
  one Arm per mode, the refusal with Arm anyway, the exclusions with their phase,
  per-mode openings, recipients and delays. Each mode card has its own **sensor
  table** (above) with the Type / Zone / Location filters and Reset, the
  per-mode delay fields (an inheriting field shows "Default (n s)"; a field with
  its own value offers "Use default"), and the global fields under the title
  "Default delays". Every save is checked with `alarmPatchLanded` and says "the
  hub did not apply this change" when it did not land. The old non-blocking
  checklist on the mode card is gone.
- Viewer, the alarm accessory control
  (`viewer/src/components/camera/accessory-controls/controls-alarm.tsx`, model
  in `alarm-control-model.ts`). **Disarm never waits on a read**: it is enabled
  while the role, the panel lookup or the first status read is still pending,
  while the state is unknown, while `disarming`, and while an arm is in flight
  (arm and disarm have separate single-flight locks); it falls back to the cap
  whenever the `nc` path is not yet decided. The NC path is used only for an
  admin on the NC panel's own row. Whether the hub HAS that path is decided BY
  NAME (`classifyNcAlarmStatusError`, `viewer/src/data/nc-alarm.ts`): only
  "has no custom action 'nc.getAlarmStatus'" (and its forked / in-process
  variants) or "the alarm is not wired on this node" means an older hub or no
  panel; anything else — a respawn, a timeout — is transient, retried, and
  shown as "Alarm state unknown", never folded into "no panel". On the NC
  panel's row the cap status and the `nc` live view are merged to the MORE
  alarming state, so either source reading armed/pending/triggered keeps Disarm
  reachable. Excluded devices are shown ("Armed — excluded: …") from the live
  exclusions once they have caught up with the arm, else from the arm outcome.
  A non-admin's cap refusal is re-worded to point at the notification's Arm
  anyway.
- Viewer, Notification Center → Alarm, admin only
  (`viewer/src/screens/notifications/AlarmSettingsScreen.tsx`, model in
  `viewer/src/components/notifications/alarm-settings-model.ts`). The draft is
  a set of CHANGES (per-mode added/removed ids, added/removed recipients, typed
  delays), not a copy of the settings. **Save re-reads the config first**
  (`useFetchFreshAlarmConfig`, `staleTime: 0`), lays the draft on THAT answer
  and sends only the fields that differ; a failed re-read saves nothing, and a
  change made elsewhere meanwhile is kept and reported. Per-mode delays are
  drawn in each mode card ("Use default" sends `null`; the global section is
  titled "Default delays"), the draft keeps a per-mode field as a typed string
  or `null`, and the patch names only the touched mode and field. The
  non-blocking selection is the same sensor table, reading states through
  `nc.getAlarmSensors` and listing **openings only** — never a camera. Recipients come from
  the notification targets and are **stripped to
  `{ id, name, kind, enabled }` at parse** (`parseAlarmTargets`,
  `viewer/src/data/use-alarm-setup.ts`), so a target's `config` never reaches
  the query cache — see
  [D634](../decisions/adr-0634-notifier-credentials-are-admin-only-and-a-stored-secret-never-follows-a-new-destination.md)
  for why that config is a credential.

## Admin Rules chrome, shared sequences, calendars (2026-10-03 → 04)

- **One Rules surface for every producer.** Summaries and Timelapses sit under
  the Rules page with a type picker (ordinary rule / summary / timelapse),
  matching the viewer's family list. URL restore keeps `?tab` / `?section` /
  `?rule` / `?editTab` (and Build Automations `?block=`, OSD `?tab` /
  `?device` / `?slot`) so back/forward and a shared link open the same editor.
- **Shared sequences + Device→Action (the sequences were retired by D1028; steps are Actions now).** A device step is stored by
  vocabulary action id — `{ kind: 'command', target, actionId, args }` — and
  picked in the one device modal (`SourceSelector` `intent: 'action'`, by
  device or by action, the trigger device as a target of its own). The runner
  resolves `actionId` through the action index (`vocabCall`); a save that names
  a device not offering the action is refused (`assertStepsOffered`).
- **Calendar digests** were a rule kind of the centre; they belong to the calendars now, see
  "The rules of the apps" below.
- **Alarm named profiles + secure-on-arm.** Profiles snapshot a mode's
  membership / delays for seasonal swaps (`createAlarmProfile` family).
  Controllable openings default to **secure on arm** (close/lock when that
  mode arms; a lock never when it already reads `locked`, D1296); opt-out is per-device `secureOnArmOff`. Exporters prefer
  `targetMode` when writing arm/disarm actions so a profile-selected mode is
  what the button arms.

## An external sender posts to a group — `notification-groups` ([D1195](../decisions/adr-1195-an-external-sender-posts-to-a-notifier-group-and-the-bucket-it-replaces-goes-away.md))

The core notifier serves the `notification-groups` cap (planning#1259 S2.3b), the group's external
surface; it replaces what the deleted notification-bucket cap offered senders.

- `post({ groupId, message })`: the gate runs first (an administrator or the group's owner, an existing ENABLED
  group; otherwise the typed refusals `notification-group.not-allowed` / `.not-found`), then the
  per-sender and per-group limiters (`GroupSendLimiter`, burst 20 then 1 / 3 s per sender; burst 5
  then 1 / 6 s per group; `.rate-limited` carries `retryAfter`), then ONE delivery through the
  group's own fan-out (members keep their policy, mute and throttle). The answer counts members
  `sent | failed | skipped | pending`. The message is a detections-class notification with its own
  delivery id (`groupPostNotification`); `clickUrl` is https only.
- Each post is recorded (`notification-group-posts`, audit, 30 days) with every member's outcome.
  `history({ groupId?, since?, until?, limit })` reads them newest first (an administrator reads all, a person their own groups').
- `presets()` is the look catalogue (`group-presets.ts`: id, name, glyph, colour, family). Data, not
  code. A preset may name a shipped `asset`, imported as an artifact when a group takes it.
- The delivery History (`nc.listHistory`, `getHistory`) merges group posts for a reader who asked
  for every user's, as a `group-post` row whose `groupPost` block holds the group and the members.

### Outside senders: token, magic code, one flat route ([D1200](../decisions/adr-1200-an-outside-sender-posts-to-a-group-with-a-scoped-token-or-the-groups-magic-code.md))

`POST /api/notify` (hub, `server/backend/src/api/notify-route.ts`) takes a FLAT body
(`{ groupId, title?, body?, priority?, clickUrl?, imageUrl?, blocks? }`) with a bearer token whose scope allows
`notificationGroups.post`, or the same with `magicCode` instead of `groupId` and no header. The token is verified by the one `CredentialVerifier`; the code is the group's keychain
secret (`group-magic-code.ts`, revealed / rotated / revoked by an administrator or the group's owner through
`revealMagicCode` / `rotateMagicCode` / `revokeMagicCode`). Failures are charged to the public-plane
limiter (429 after 60 a minute). Answers: 401 unknown token or wrong code, 403 token without scope,
404 no such group, 422 refused image, 429 rate-limited (`retry-after`). `message.imageUrl` (https,
public address) is imported once as an artifact and attached; a refused image means no delivery and
no history row. Each history row records `via`, derived by the hub (never sent by a client). The
failure limiter is charged when the response finishes, so a burst of parallel wrong codes can pass
the check at the start of each request: the limit is soft by design.

The fields, the answers and the examples: "The notification API", "The outside door".

### Personal groups: a person's own, one gate ([D1218](../decisions/adr-1218-a-person-keeps-personal-notifier-groups-one-gate-lets-an-administrator-or-the-owner-act-on-a-group.md))

A regular user lists, creates, edits and deletes their own groups through `notificationGroups.listOwn`,
`createOwn`, `updateOwn` and `deleteOwn` (`own-groups.ts`), open to everybody who signed in.
`integrationInstances` is an administrator's door and lists every group. Both end in the same
registered instances door of `core-notifier`, which stamps `ownerUserId` and `personal: true` from
the caller (never from input; an administrator cannot clear the marker). A group with no owner or no
marker, every group that existed before, is an administrator group: administrators only, members
unrestricted, no re-check, no migration.

- Who (`personOf`): the caller the router stamped. A token, a device credential, a share link and a
  call with nobody behind it are refused, a token with an administrator's rights included
  (`CapCaller.interactive`). An administrator is served as a person: what they make here is personal.
- Whose (`isOwn`): the owner AND the marker. An unmarked group is a house group with anybody's
  notifiers in it, so it is neither listed nor changed here, not even for an owner who has stopped
  being an administrator since.
- How often (`ownGroupLimits`): per person, reads and writes apart (`rate-limited`).
- What: a name, a glyph, a colour and members, each bounded (`notification/own-groups.ts`). Any other
  key, the kind, the owner and the marker included, is refused `setting-refused`. A person cannot add
  a member that follows the alarm (it would tell them the panel's state); one that is stored stays.
- Write (`guardGroupWrites`, `group-instances.ts`): every member of a personal group must be a target
  the owner owns (`member-not-owned`); while a holder cannot be read every member that is not
  the owner's answers `member-unverifiable`, a foreign one like a missing one (D49); at most
  50 groups per owner (`limit-reached`); nested groups refused. An administrator editing a personal
  group is held to the same owner. The marker goes only on a hand-over to an administrator: an
  administrator's own personal group stays personal whoever saves it.
- One queue per group (`group-queue.ts`), shared by the door, the picture and the device hook. A
  picture is cut outside it; the config write reads the group again inside it, passes the gate again
  and changes only `image`, so it cannot lose a change, take back a hand-over or bring a deleted
  group back.
- A group in use is not deleted (D1013). An administrator is told by what; a person only that it is
  in use (`system.instance-in-use`), the names go to the log.
- Delivery re-checks the owner of every member of a personal group and skips a changed one as
  `member-not-owned` (logged, tagged with the device).
- Gate: `requireGroupAccess` (`group-access.ts`) is the one "administrator or owner" check behind
  post, history, the image calls and the magic code. A person is told `not-allowed` for a missing and a
  foreign group alike.
- `POST /api/notify` posts as the credential's user: only a token holding the whole scope is an
  administrator. A deleted user's groups stay, owned by an id nobody can claim; administrators list and delete them.

See the amendment of D1218 for the review rules: a deleted owner's group stops posting (D49 on an unreadable directory), a non-administrator-owned group is always personal, the limit is per-owner serialized, history reads through the `by_group` index, image imports are throttled per person.

### A person's own notifiers

`integrationInstances` is an administrator's door, so a person reaches the notifiers of the `notifiers`
addon through `notificationGroups.listOwnNotifiers`, `createOwnNotifier`, `updateOwnNotifier`,
`deleteOwnNotifier` and `testOwnNotifier` (`own-notifiers.ts`). They are admitted like the own groups
(`own-person.ts`), end in the registered door of the addon, which stamps the owner, and add:

- a value the form of the notifier's kind does not have is refused `own-notifier.setting-refused`, the
  owner included; so is a link to another instance (the mail sender of an email notifier is an
  administrator's to pick) and a keychain reference the row does not hold;
- one refusal (`own-notifier.not-allowed`) for somebody else's notifier and for none; the kind never changes;
- at most 50 per person, counted and created in one step; a test tries only what is stored, and is
  limited more tightly than a write.

**A person who is not an administrator never aims the hub at an address**
([D1265](../decisions/adr-1265-a-notifier-kind-says-what-a-person-may-do-and-the-rest-is-an-administrators.md)). The one place for the rule is
`packages/types/src/notification/person-notifier-policy.ts`; addresses are not filtered, they are an
administrator's. A kind declares `person` on its descriptor, and what it does not declare is not a person's:

- `create`: a person may add one. Only a kind whose messages go to a fixed vendor host carries it (ntfy,
  Pushover, Telegram, WhatsApp, Zentik); without it the create is refused `own-notifier.admin-kind`;
- `account` and `preferences`: the form keys a person may set. A custom server is in neither, so it is
  refused also on a kind a person may add;
- the account changes with every stored password of it typed again in the same call, or it is refused
  `own-notifier.retype-secrets`: a person must not send elsewhere with a token an administrator typed.
  A password that is typed counts as a change too (an ntfy topic, a Pushover user key). Name, switch and
  `preferences` are free, and so are values sent back unchanged;
- a change reads the row, judges it and writes in one queue per notifier. An administrator writes through
  their own door, outside that queue: the row is read last thing before the write, not locked;
- a keychain reference is accepted only in the password field that holds it;
- a stored notifier that holds a value a person could not have set was aimed by an administrator: name,
  switch and `preferences` stay the person's, the account and its secrets do not;
- a read shows only the keys the person may change (`editable`), a secret as set or not, and names the
  rest in `hidden`;
- a failed test answers `refused`, `timed-out` or `not-delivered`; the remote text goes to the log,
  scrubbed, and to an administrator. What the door says when it fails becomes `own-notifier.not-saved` or
  `own-notifier.unavailable`; only `system.instance-in-use` passes, which names nothing.

`discoverTargets` and `probeTargetConfig` take an address too and are an administrator's by their role. If
one of them is ever opened, it asks the same policy.

### A group's look image is an artifact ([D1196](../decisions/adr-1196-a-notifier-groups-look-image-is-two-artifacts-written-commit-first-config-second-delete-last.md))

`requestImageUpload` / `importImageUrl` stage the original under the group's owner record
(`core-notifier`, `notifier-group-image`, group id; read `signed-in`); `setImage` /
`setImageCrop` cut the derived square and store `image: { artifactId, original: { artifactId, crop } }`; `clearImage` and a group delete empty the record. Administrator or the group's owner. The push
carries `bi = artifact:<id>`; the legacy `{hash, mime}` is still read (`asset:<hash>`) until S2.5b.
The boot reconcile deletes committed artifacts a group does not reference, after a second read.

## A notifier GROUP answers inside its caller's bound (planning#1177, D1071)

A group target (`core-notifier`, `NOTIFIER_GROUP_KIND`) fans one `notificationOutput.send` out to
its members. `send` declares no `timeoutMs`, so the caller (the outbox, an automation) holds the
default request bound (`DEFAULT_UDS_REQUEST_TIMEOUT_MS`, 60 s). A slow member (an Alexa speak that
takes 65 to 99 s) used to hold the whole group past it: the caller recorded a timeout and the
outbox, which sends a group once, marked the row `dead` for an announcement that had played.

- **One deadline covers the whole pass**, from the start of the send: a fallback runs under what is
  left, and one with no time left is reported `pending` without being started (logged with the
  group and device tags).
- **Each member runs under `GROUP_MEMBER_BOUND_MS`**, a constant strictly below the caller's bound
  (`group-notification-output.ts`). Members settle concurrently; a fallback
  (`onlyIfUndelivered`) waits for the others.
- **A member still running at its bound is `pending`**, a fourth `GroupMemberOutcome` status beside
  `sent`, `failed` (with its error) and `skipped` (with its reason, e.g. `schedule-inactive`). It is
  not a failure, and a fallback is not escalated for a pending primary. The work is not cancelled:
  its late outcome is logged (`group member late outcome`) with the group and device tags.
- **Every member outcome is one log line**, a success included (`group member delivered`, D391).
- **The row follows the members.** `SendResult.success` is `false` only when at least one member
  failed and none was sent or is pending; a partial failure keeps `success: true` (an automation or
  a test send must not read it as a failure and send again). The per-member breakdown is
  `SendResult.members`. A group is sent once (`isSentOnceTarget`): a member that failed with an
  unknown outcome (anything after the connection was up, a timeout, a member still running at its
  bound) is never sent again.
- **A member whose push never left is retried alone (planning#1406).** The relay client keeps the
  fetch error's cause (code and message; the relay hostname, every IP literal and every port are
  scrubbed) and marks a failure `neverLeft` only when it was raised before the request was written:
  the name did not resolve, the connection was refused or timed out while connecting, the network
  was unreachable. The mark travels as a typed field (`PushSendResult`, `SendResult.neverLeft`,
  `GroupMemberOutcome.neverLeft`), never by matching text. The group keeps the mark only where a
  resend is safe: a fallback member is never marked (it is tried at most once overall), and a member
  whose fallback was sent or is pending in the same pass is not marked either (the person was reached
  another way). The dispatcher derives the retry from `members[].neverLeft`, whatever `success` was,
  into `NcMemberRetry` (`{ members, reached, clean }`) on the row's `payload.memberRetry`; the outbox
  keeps the row `pending` with the direct target's backoff and attempt bound, even on a sent-once
  target. The next attempt stamps `metadata.retryMembers`; the group then treats every other member
  as `already-delivered` without consulting its in-process ledger, so the retry survives a restart.
  A named member is judged again (disabled, quiet hours, mute).
- **How a retried row ends.** `sent` when the named members were delivered; `lastError` and the log
  (tagged with the device) name every member that was not, with its reason (`b: skipped
  (target-disabled)`, `b: timeout`, the never-left cause when the attempts ran out). Such a row, and a
  row whose first pass left another member unreached (`clean: false`), is not `delivered`: it does not
  cover another rule's row (planning#1481). A retry that delivers the named members while every other
  member was delivered by the first pass does cover. When the attempts run out the row is `sent` if
  any member of any attempt was reached, `dead` if none was. Open: a retry can still replace a newer
  notification that collapses with it on the phone; the collapse key lives in the push layer, so the
  outbox cannot tell without a store of its own and none was built.
- An external group post (`group-posts-provider.ts`) has no queue: it is one pass, and a member that
  never left stays `failed` in the post's record with the cause in `detail`.
- **The Alexa speak path cannot answer earlier.** `import-alexa` awaits the one Amazon behaviour
  POST (`run_behavior`); there is no accepted-versus-finished signal before it returns, so the
  speak provider keeps answering when that call does. The group bound is what keeps the caller
  from timing out.

## Traps

- **A new cap field is validated by the SERVER closure, not the addon.** A new
  `media.*` field is silently STRIPPED on save — the write succeeds and the
  field vanishes — until a `dominevo deploy-server` ships the framework.
  Deploying only the addon proves nothing.
- **Zod defaults do not run on the addon→addon cap path.** Pass window and
  geometry explicitly; a schema `.default()` is not a value a caller may rely
  on — which is why `throttle.granularity` deliberately declares none. The
  generated `CAP_INPUT_DEFAULTS` map covers the common case, but a product
  decision (how much context a recipient sees) belongs at the call site anyway.
- **The viewer's rule editor authors only part of the policy.** Anything it does
  not author must ride through `preserve`, or an edit from the app wipes it —
  which is exactly what happened to gif/clip/frame/profile/zoneCrop.
- **The outbox drain runs every 2 s, single-flight, oldest-first, batch 20**,
  with terminal rows pruned after the operator's `outboxDays` (7 by default;
  `0` keeps them forever). A "missing" notification older than
  the retry horizon (8 attempts ≈ 20 minutes) is in history as `dead`, not in
  the queue.

## A device that needs the operator notifies in the devices family ([D911](../decisions/adr-0911-a-device-that-needs-the-operator-raises-a-critical-alert-and-notifies-in-the-devices-family.md), 2026-10-22)

A device's own addon raises a critical alert with `source: { type: 'device', id }`
(Dreame: `dreame.pin-required:<deviceId>`, category `device.credentials-required`).
The intake (`incomingFromAlertEpisode`) maps that episode to
`device-attention-required` / `device-attention-resolved` — class
`device-attention`, family `device-events` — and not to `alert-critical`, so a
device rule's `deviceIds` / `deviceTypes` apply and the alert never notifies
through two families. Template variables: `{{deviceName}}`, `{{title}}`,
`{{message}}`, `{{actionUrl}}`, `{{category}}`.

The DEFAULT text names the fault. An episode that carries faults (a device
error, `metadata.faults`) renders `system.device-attention-*.title.faults` /
`.body.faults`, built from `{{faults}}` (every active fault's label in the
recipient's language, principal first, no raw vendor code): `Clima cameretta 2
— Dispositivo non raggiungibile`. `{{faultsDetail}}` (`label (code)`) stays
available to a custom text that wants the code. The resolved edge names the fault(s) of the episode that cleared.
An alert with no faults keeps `{{title}}` / `{{message}}`. Also available:
`{{faultCode}}`, `{{faultLabel}}`, `{{faults}}`.

**An addon event's `{{eventLabel}}` is worded at delivery from the ADDON's own
catalog.** Intake freezes the English label and its key (`eventLabelKey`, the
declared `Phrase.key`, `<namespace>:<key>`). The dispatcher resolves it through
`installedCatalogLookup(lang)` (`@dominevo/types/node`): the framework namespaces
(`caps`, `vocab`) plus every installed addon's `i18n/<lang>.json`, namespace = the
package short name (`catalogNamespaceOf`), read from the addons directory
(`DOMINEVO_ADDONS_DIR`, else `<DOMINEVO_DATA>/addons`) with the same file reader the
hub registry uses (`readAddonCatalogFile`). Addon catalogs carry no source hashes, so
nothing is hash-filtered. The scan is cached 60 s per language (no install event
reaches the forked process): a just-installed or updated addon reads in its old
wording for up to a minute. A missing key, file or addon reads as the English, and
so does an addon the hub loaded from outside that directory (the desktop app's
bundled closure, a workspace dev path): the forked process does not see it.

The alert's severity follows the fault's tier (`deviceErrorAlertSeverity`): an
`error` fault is a critical alert, a `warning` fault is a warning alert. BOTH
announce the two kinds above: a device fault (category `device.error`) is the
one warning alert the alert centre announces (`alertEpisodeRank`), because who
is told about a fault is the operator's choice and never the system's. The
event carries the tier (`faultSeverity`, `{{severity}}`: `warning` or `error`;
a critical device alert that is not a fault counts as `error`), and two
existing controls narrow on it:

- the rule's `faultSeverities` filter (absent or empty = every tier);
- the delivery priority (`faultTierPriority`): an error is delivered at the
  rule's own priority, a warning one level below it, so a notifier or a group
  member whose minimum priority is the rule's hears the errors only. A target's
  own priority override is used as written.

A warning that becomes an error re-emits the same alert as critical and is
announced again, inside the same episode (the ledger admits an edge louder than
the one it notified). A fault that falls back to its warning announces nothing;
the resolution is announced once, when the last fault clears.
A failed alert write is tried again on the device's next reading, five times at
most (`BaseDevice.publishError`).

**One unreachable device, one notice per recipient.** A provider declares on a
fault that it only says "not reachable" (`DeviceFault.statesReachability`:
Homematic `UNREACH`, the Velux gateway's `unreachable` and `connection-lost`).
The fault is never dropped; the second telling is, at drain, only for a target
the first one really reached (`deliveredAt`, `reachability-join.ts`):

- `device-offline` is left out when that target was told a reachability fault of
  the device whose episode is still open, raised since the device was last online;
- a fault notice whose faults ALL state reachability is left out when that target
  was already told the offline of the outage the device is still in.

The first telling must also be recent (15 minutes): an outage or an episode whose
end was never seen does not silence a later one.

A muted, snoozed, limited or failed first notice leaves nothing out; so does a
history or ledger that cannot be read. Alarm and critical rows are always sent.
The row ends `sent` with `replacedBy` naming the rule that told, shown in
history. `device-online` and the fault's resolution are sent as before.

## A system alert's action is a link or a button that runs a custom action ([D961](../decisions/adr-0961-an-alert-action-may-invoke-a-custom-action-and-a-rebalance-is-suggested-not-forced.md), 2026-10-28)

`Alert.action` is `{ label, href? , navigation?, invoke? }`. `href` goes
somewhere (an admin route, or a hub route with `navigation: 'server'`).
`invoke: { addonId, action, input? }` RUNS something: the admin UI shows a
button that calls `addons.custom` with those fields, shows the pending and
failure state in place, and refreshes the alerts on success. The producer
decides what the action does and closes or fails its own alert; the UI knows no
addon and no alert kind. An action has `href` or `invoke`, not both.

## `{{device}}`, formerly `{{camera}}` (2026-11-01)

A rule on an appliance or a sensor names that device, not a camera, so the
template variable is `{{device}}` — the camera for a track, the appliance or
sensor for a device event. Stored templates are rewritten by the
`pipeline-analytics/2026-11-01-template-camera-to-device` migration
(`src/migrations/`, D987): a `procedure` over the three record kinds that carry a
template (`rules`, `timelapse-rules`, `texts` overrides), idempotent, `tolerate`.
`{{camera}}` stays a render-time alias of `{{device}}`
(`NC_DEPRECATED_TEMPLATE_VARS`, `render-template.ts`) for a template an older
client still writes: it renders, the catalog never offers it, and the dispatcher
logs the rule once (`tags: { ruleId }`).

## A rule runs existing Actions only (D1028, 2026-11-09)

A rule hook is a list of Action ids and a button names one `actionId`; both run
through `actions.run` (`notification-center/rule-actions.ts`, `NcRuleActionRunner`).
The centre keeps a RAM mirror of the Actions list (`NcActionCatalog`, 60 s
revalidate, refreshed on a rule save, a failed read keeps what is known) for the
questions it must answer without a call: does an Action exist, which variables does
it declare, and does it press the alarm panel (alarm membership and the snooze
exemption read the Action's steps). A match hands an Action only the variables it
declared among `device`, `deviceId`, `class`, `rule`, `ruleId`.

The same match is the run's command origin (`commandOrigin({ kind: 'rule', fire })`,
out of band, D1022). The Actions provider reads it with `readCommandOrigin` and
threads it onto every cap call, so an Action pressing `alarm-panel.trigger` reaches
the panel as that fire (D705). An Action run with no origin that presses the panel
while the arm excludes sensors is refused (D735). A button press sends no origin
(D47). A press from the panel's own control is not an Action run and is unchanged.

Existing data moves by the migration
`pipeline-analytics/2026-11-09-rule-actions-to-actions` (sequences become Actions,
the inline steps of a hook become one Action named after the rule, rules and
buttons are rebound; old rows are deleted after a verified second read).
`scripts/check-nc-no-executor.ts` keeps a step vocabulary, an executor and the
sequences record kind out of the centre.

### An Action's run mode and numeric bindings ([D1193](../decisions/adr-1193-actions-share-automations-run-mode-and-numeric-inputs-bind-to-variables.md), 2026-12-17)

An Action has the automations' run mode (`single`, `restart`, `queued`, `parallel`),
default `restart`.

> **A rule that fires an Action which is already running now RESTARTS it by default**:
> the run in flight is stopped and a new one begins. The replaced run ends
> `superseded`, which every caller counts as a success (a rule logs `rule action ran`,
> a parent Action's `action` step carries on). Choose `single` on the Action to keep the
> old refusal (`skipped-overlap`, logged and traced).

The mode decides before the `minDelaySec` throttle, which only spaces a start when no
run is in flight. A restart waits (bounded, logged) for the replaced run to wind down
before the new run's first step. A waited start in a `queued` Action's queue is refused
by name after a bounded wait. Any numeric step input may be `{ $var }` naming a number
variable of the Action; a wait also takes a unit.

## Long operations are progressive alerts ([D1177](../decisions/adr-1177-a-long-operation-is-a-progressive-alert.md), 2026-12-13; supersedes D1105)

A long operation is one alert with a stable id, in progress while it runs:
`model-download:<modelId>` and `export:<exportId>`, fed by the events the producer
already emits (`model.download.progress`, `recording.export.progress|completed|failed`).
It ends `completed` (informational, in the Notifications tab) or `failed` (error: the
bell announces it and Notification Center sends `alert-error`). The bell pins running
operations and counts only important alerts (`alertLevel`, D1175). The model download
links to Model Studio and drops the link on completion.

- The producer owns the operation. After a restart the recorder re-asserts a re-queued
  export (a progress tick at 0) and reports an abandoned one failed. On every 30 s
  reconcile beat `sweepInterruptedOperations` looks at operation alerts still in progress
  and silent for five minutes (a floor, not a verdict) and ASKS THE PRODUCER through
  `ctx.api`: `recordingExport.listExports` for `export:<id>`,
  `pipelineExecutor.getActiveModelDownloads` (routed by the `nodeId` the alert keeps) for
  `model-download:<id>`. Only a producer that ANSWERED "not running", twice, one beat
  apart, closes the alert as an error, "interrupted by a restart", logged per alert with
  the camera's `deviceId` when known. "Running" forgets the pending first answer; an
  unreachable producer, a failed read or no answer changes nothing and is logged:
  unknown is never dead (D49). Each candidate is read again inside the write.
- Adoption is not an alert: the device-manager engine keeps its jobs in memory for the
  adoption page (`adoptionStartJob` / `adoptionListJobs` / `adoptionCancelJob`) and
  registers nowhere. The `jobs` / `job-source` capabilities have no producer and go with
  the viewer's next release.

## An addon declares its own event kinds ([D1117](../decisions/adr-1117-an-addon-declares-its-own-event-kinds-and-they-ride-the-existing-handshake.md), 2026-12-01)

An addon lists kinds through `defineAddonEvents` and emits them with
`emitAddonEvent(ctx.eventBus, events.kind, payload)`. The kernel gate checks the
declaration and the payload schema, stamps the source and drops (logging once) what
does not hold. The declaration travels in the same `registerNode` as the addon's
capabilities; read it through `nodes.listAddonEventKinds`. A rule uses the system
kind `addon-event` and names qualified ids (`<addonId>/<kind>`) in
`addonEventKinds`; it fails closed without one. Templates get `{{eventLabel}}`,
`{{addonId}}` and `{{payload_<key>}}`. See [addon events](addon-events.md).

The event streams of the API give the payload to administrators only: for anybody else it is empty
(`eventAs`, `server/backend/src/api/core/public-event-filter.ts`), because it can name what that person may
not see. The event itself still arrives, so a screen can refresh on it. A rule reads the whole payload.

## Device-report rules (planning#1138, D1164)

A `device-report` rule sends, at its schedule, a summary of ONE device over
the last N hours (1..744, default 24). The first preset is `energy-summary` on
a device binding `energy-system`: produced, exported, imported, house, heat
pump, battery charged/discharged and the current state of charge.

- Producer, store, read, body and delivery sit in `notification-center/device-report/`,
  in the shape of the other window producers. Hub-only: the `deviceReports` port is
  `device-history` through `ctx.api`.
- Totals and the house balance are `@dominevo/types` `energy-balance.ts`, the
  card's own derivation. Tier: 5 m up to 48 h, else 1 h. The store reads from
  `bucketStartOf(tier, from)` to `to` INCLUSIVE, so the window is aligned inward to whole
  buckets of that tier (`from` up, `to` down) and the read asks for `to - 1`; the body
  states the window actually read.
- A series the device does not record is left out; one that failed, was
  truncated or lies beyond retention is "n/d" (D393). A failed listing keeps the
  window owed. No number at all means nothing is sent and the reason is logged.
- What it says and draws (planning#1629). Closed: one sentence with what was produced, the
  difference from the window before and the self-sufficiency. Opened (`device-report-content.ts`):
  a `figures` block of four totals with the value before, a `steps` block with the mean power of the
  sun and the house in at most six parts of the window, and a `list` with the sources of the house,
  battery, heat pump and the two peaks. The whole text (`device-report-body.ts`) says the same and
  is what a destination that draws nothing shows; a body the author wrote stays, and what it already
  says is not drawn. Both files take plain facts: no rule, no store.
- The window before is the equally long one that ends where this one begins. There is no comparison
  when a counter has no value older than it, was cut or could not be read, or when any hour of either
  window is not known; the log names the series. The power of the same meter says which hours are known.
  Without a power series the counters of the part judge: they may not stand still for more than 2 h,
  so a sun metered by its counter alone, still all night, is never compared. Windows are elapsed
  hours, so a day with a clock change compares equal lengths, and hours are told in the site's zone, else the rule's, else the host's.
- Which hours are known (`device-report-coverage.ts`). The history stores a gauge only when it moves
  by 50 W, so a silent series is a value that held or a dead sensor. Only the part itself can prove
  it is alive; that another part is read, or that a counter wrote nothing, proves nothing.
  - Its own row, or its own counter moving: the value holds for 1 h past it. Under 50 W a heat pump, a
    battery or the grid may be at rest for 24 h.
  - The sun at rest is known when its next row shows it rose: that row's `max` is at most 200 W, or on
    the 1 h tier (windows over 48 h) a fifth of the highest row. Never `min`: the rollup counts the
    value held at the start of a bucket in it, so it is always near 0 after a rest.
  - What the part says now (`device-report-proof.ts`): the `energy-system` slice, read once per report
    and waited for 2 s at most. The last row held all along, however old, when the slice is under
    10 min old, the power is a number within 50 W of that row, no row was written since the window, the
    live counters stand at their last recorded values, and the report is built within 30 min of the
    window. The same proof reaches back into the window before. A failed read is null, warned once per
    device until it answers again.
  - A counter that was flat for days grew by 0 when it says its last recorded value now and its part
    was heard: a power or a counter of the part wrote a row in the last hour of the window, or the proof
    above holds for the whole part. A power that was not read, or is not said now, proves nothing.
    The rule is `stillCounters` in `energy-balance.ts`, shared with the day view of the energy card. The
    card takes that a part was heard from the rows of the day alone, since it is read hours later: a
    part silent since more than a day before that day is unknown there. So is a linked heat pump silent for over a day,
    whose power and energy may come from two meters.
  - A counter that grew by more than rest explains (`device-report-rest.ts`) takes back every silent hour
    since the last power row, the live proof with them: the part worked and nobody recorded it. Rest
    explains 50 W above the last value for the time since the previous move (2 h at most), one step of
    the counter, and what was drawn just before the silence. Moves are summed, so a coarse counter is
    caught too. A last value of 100 W or more is no rest and is not judged.
  - A silent sun after the hub's own sunset is 0 at the end of a window (an inverter that sleeps says
    nothing). With neither a live reading nor a site those hours stay "n/d".
- The curve (`device-report-curve.ts`): a part of the window known for less than half of it is "n/d",
  never 0. The house includes its heat pump. When the pump is not known in some part, or has no power
  series, the house is drawn alone all along and the title says "without the heat pump".
- The house is the balance when production, import and export are all recorded, else its own
  `house.energyKwh` counter plus `heatPump.energyKwh` (the cap's `house` leaves the pump out; a pump
  that was not read makes the house unknown), else it is left out. The peak of the house is of its
  own meter, and with a heat pump its label says so, in the picture too.
- An operator who edits `device-report.energy.line.<total>` for the total the sentence begins with
  gets that line printed, and the sentence goes on without it.
- Outbox rows are filed under the real device id. A deleted device (tombstone)
  disables its rules and logs it.
- Template variables: `{rule} {device} {from} {to} {windowHours} {produced}
  {exported} {imported} {house} {heatPump} {charged} {discharged} {soc} {stored}
  {capacity} {selfConsumption} {summary}`, plus peaks and shares (planning#502):
  `{solarMax} {solarMin} {houseMax} {houseMin} {gridMax} {gridMin} {heatPumpMax}
  {heatPumpMin} {storageMax} {storageMin}` (each with an `…At` time, the START of the
  5 m / 1 h bucket that held it, as recorded: grid + importing, storage + charging),
  the directional `{peakSolar} {peakHouse} {peakImport} {peakExport} {peakHeatPump}
  {peakCharge} {peakDischarge}` (+ `…At`), and `{houseFromSolar} {houseFromBattery}
  {houseFromGrid} {heatPumpOfHouse} {exportOfProduction} {selfSufficiency}`. Peaks
  come from the history points' `max` / `min` of the `*.powerW` series only, never
  an integration's own ids. Defaults: `texts/{en,it}.json`.
- Shares are `device-report-shares.ts`, pure: computed only when every input is a number
  and the denominator is positive, else null with a reason (`missing-input`,
  `no-denominator`, `inconsistent-inputs`), logged per window and written "n/d". House
  sources are solar direct (`produced - exported - charged`), battery (`discharged`) and
  grid (`imported`); they add up to the house balance. When they do not (the grid filled the battery)
  all three are `inconsistent-inputs` and no source is listed. A solar share below 0 by at most 1 % of
  the house is 0: on a dark day the meter counts a trace of export. Self-sufficiency is `absent` for a
  system that neither produces nor stores.
- The infographic (`attachChart`, default on): `device-report-chart-svg.ts` draws a 900x600
  card from pre-formatted figures, `device-report-chart.ts` rasterises it with `sharp`, the
  producer publishes the PNG through `NcArtifactPlane.publishIndexed` (the timelapse and
  digest path) and the rows carry it as `payload.artifacts`. A render or publish that fails,
  or an install with no reachable public endpoint, is logged with the device and the text
  goes out alone (D391). The attachment is `undrawn`: it stands in for the drawing, with a few more peaks
  and shares than it. The Dominevo app that draws the content does not get it, everyone else does ([D1277](../decisions/adr-1277-a-picture-that-stands-in-for-the-content-goes-only-where-nothing-is-drawn.md)).
  The chart is deliberately filed as an `event-still` poster, so the default artefact gallery
  hides it; it is reached from the notification that carries it. A device with no heat pump
  has an `absent` heat-pump share (not computed, not drawn, not logged), unlike a heat pump
  whose reading is missing (null with a reason).
- Written and read like the rules of an app ("The rules of the apps" below, planning#1504):
  `notification-center/rule-source/` offers two kinds over the same store, `device-report` (one
  person's) and `device-report-everyone` (no owner). There is no `nc.*` action.
  - Nobody creates a personal one, and its device and `tags` are refused to EVERYBODY, administrators
    included: the door does not say who asks. One for everyone is made and changed by administrators;
    a person who may see its device reads it, without its targets.
  - The device must bind `energy-system` (one `getBindings` read when it is set or changed; a failed
    read refuses as "could not verify", never accepts).
  - `rev` is the rule's `updatedAt`. A delivered window writes `generatedAt` and leaves `updatedAt`,
    so a send never turns a person's save into a conflict; an edit keeps `generatedAt`, so a window
    already sent is not sent again. Every write of the store goes through one queue.
  - A stored key the centre does not know is kept, and a row it cannot read is named `unreadable`.

## Live view from a notification (D1165)

A rule with `media.live` attaches a `live-grant` attachment to each target whose kind
declares it (the Dominevo app). It is never fetched and takes no media slot; the push
carries `LIVE_GRANT:<url>` (https only). The url is a one-shot grant minted at send
(`mintLiveViewGrant`, id prefixed `live-`). The phone GETs `live/<dlv>` with its device credential
and gets `{deviceId, talk, token, expiresAt, embedUrl, hubBase}`: `token` is a STATELESS signed live-view
token (no credential row, 600 s, one camera) minted by the internal `live-view-link` cap. When nothing is attached the history
entry says why (`liveOmitted`).

The rule's `media.liveTransport` (`webrtc` | `hls`, absent is `webrtc`) and `liveProfile` (absent is `low`)
ride the delivery index; for `hls` the exchange also answers `liveTransport: 'hls'` and
`hls: {sessionPath, profile}`, and `embedUrl` stays as the fallback ([D1225](../decisions/adr-1225-a-notification-live-view-may-play-as-low-latency-hls-from-one-shared-remux-with-webrtc-as-the-fallback.md)).
The `token` is accepted as a Bearer on the stream-broker `live-hls` session plane
(a `grid-view` share grant is admitted there by `LIVE_HLS_SESSION_PLANE`, `share: ['grid-view']`; the plane
and its media URL are in `data-planes.md`); a session is kept alive with `PATCH`, and a refused one falls back to
`embedUrl`. The token is stateless and carries no rule: a session ends with the token's ten minutes, not with a rule edit.

## Season and holiday on a schedule ([D1163](../decisions/adr-1163-season-and-holiday-are-site-modes-judged-by-date-and-opted-into-per-consumer.md))

An `NcSchedule` (and a group member's `when.schedule`) may carry
`modes: { season?, holiday? }`, ANDed after the window and after `invert`. The
readings come from the system cap `site-modes` through `ctx.api`; the NC
`ScheduleSiteCache` refreshes them and logs a failed read. A clause whose
reading is unanswered keeps the schedule inactive, never guessed. A schedule
still needs at least one window; a modes-only window (whole day) is accepted.

## A sensor that stays in a state (planning#1145, D1167)

The `sensorDwell` condition (`state`, `afterSec`, optional `repeatEverySec`,
`maxRepeats`, `notifyOnEnd`) fires when a sensor holds `raised` or `cleared`
long enough. `NcSensorDwellWatch` (`sensor-dwell-watch.ts`) owns the episodes:
the start is the slice's `lastChangedAt`, persisted in the `sensor-dwell`
ledger (`sensor-dwell-store.ts`); the pure `SensorDwellWatcher` computes
deadlines; a live event only nudges one fresh read; the 30 s tick reconciles
and reads again before every fire. Notices re-enter the engine through
`consumeEventAndReport` with the dedup `dwell:<sensorId>:<since>:<n|end>`.
Wording per kind is in the dispatcher texts (`heldFor`, `since`, `repeat`).
What an episode is doing now is read back through `nc.getRuleStatus`
(`kind: 'dwell'`, see "What a rule is doing right now").

### Gating on a device reading (planning#1145, D1169)

A sensor-dwell rule may carry a `deviceReading` condition next to `deviceState`:
`{ deviceId, cap, fieldPath, operator, value, unit? }`, with `gt`, `gte`, `lt`,
`lte`, `between` or `outside`. It reuses the automation comparators and the
`DeviceIsLeaf` address. `readingGateOf` returns `true`, `false` or `null`.
`null` means the field is missing, `null` or non-numeric, or `lastFetchedAt` is present but
not a positive number (0, null, NaN) or older than 15 minutes. A slice with no
`lastFetchedAt` key at all is judged on its value: that cap does not stamp. It is never coerced to `0`.

- A `false` or `null` gate leaves the episode inert. It is neither ended nor
  reset, and the tick retries.
- `fire()` reads the gate before `markFired`, so a failed read does not spend
  the only notice.
- A new shower while the window is still open re-notifies (operator decision).
- `gateEpoch` advances only after the gate has read `false` continuously for
  `DWELL_GATE_DRY_MS` (30 minutes). An unreadable read restarts the dry clock.
- The dedup ref becomes `dwell:<sensor>:<since>:<epoch>:<n|end>`. The end notice
  keys on a per-window `notified` fact, which survives a reopen.

Example: a weather-station `rainRate > 0 mm/h` gates "window open while it rains".
Decision and rejected alternatives: [D1169](../decisions/adr-1169-a-notification-rule-can-be-gated-on-a-device-reading.md).

### Gating on a service value (planning#1662, D1301)

Any rule may carry `conditions.serviceValue`:
`{ ref: { service, item?, value, args? }, operator, value, unit?, whenUnknown? }`, a value of a
[service](services.md) such as the chance of rain. It is read as the rule's owner; a rule with no
owner reads the house.

- **Not known does what the rule says.** `whenUnknown: 'notify'` (the default, written by the hub on
  save) lets the rule pass, `'skip'` stops it. False always stops it. `serviceGateOf` is the one
  reader, for the engine, the dwell notice and the testers.
- **Read.** `NcServiceValueCache` holds the answers per owner. The 30 s reload tick asks for what is
  due, `service.changed` asks at once, and a gate is read before the save that adds it or the switch
  that turns its rule on ends. At a start the values are asked for before the intake opens, which
  does not wait for them, and again when the door or an addon with a service comes up. A failed read
  keeps the last answer for at most 10 minutes past its time.
- **Save.** `guardServiceValue` refuses what is known to be wrong. A service that cannot be asked is
  saved with a log line.
- **A personal rule** (`service-value-privacy.ts`, `assertServiceGateOwner`). Only its owner sets the
  gate, judged on the owner the save leaves. While it has one, the others change its name, its
  tags and whether it is on, and delete it; everything else is the owner's, a field added later
  included. A save is judged by what the rule does after it (`service-value-meaning.ts`, each field
  through the resolver its reader uses), so an editor that sends the whole rule back with the defaults
  written out changes nothing. The AI text, the phones of other people, the waiting deliveries and a
  silence for everybody follow the same line (`assertGateOwner`); `rule-writers.spec.ts` names every
  route that writes on a rule.
  `NcRuleStore.update` asks again about the row it replaces, and the updates of one rule run one after
  the other. Anybody who may edit the rule may remove the gate.
- **Whether it fired is told to its owner alone.** A delivery row and a window record carry
  `gateOwner`, written when the rule fires, so this holds after the gate or the rule is gone.
  `getHistory`, `nc.listHistory` with `allUsers`, `nc.listTrackGroups` and `getRuleLastRuns` leave them
  out for everybody else and for a call that names no person (`readable-history.ts`); the last runs
  list such rules in `withheld`. Who reads the history of their own notifiers sees what reached them.
  The pictures have the same readers (`NcArtifactIndex`): `nc.listArtifacts`, its total,
  `nc.getArtifact` and `nc.deleteArtifact`. A picture carries `gateOwner` and who received it; one
  filed without an owner is judged by the rule it names. Its owner may remove it.
  Delivery, summaries and pruning read the outbox itself.
- **What is said about it.** A log line that tells what such a rule did is not written, and a problem
  is logged without naming it, its deliveries included (`withheld-logger.ts`); each evaluation says
  `a personal rule:withheld`, whatever came out. Its tester, run by somebody else, leaves the gate and the cooldown out and says
  so, and `nc.getRuleStatus` tells its state to the owner alone.
- **Patch.** `conditions` is replaced whole but for this field: absent keeps the stored gate and its
  choice, `null` removes it.
- **Test.** `notificationRules.testRule` adds `serviceValue: { verdict, reason?, whenUnknown, passes }`
  to every row, and `nc.testRule` has a note in words. `verdict: null` is not known.

Its descriptor is in `getConditionCatalog`, for every trigger. The web admin draws it with the fields
of an automation's row (`ServiceValueFields`), adds the choice for a value that cannot be read, and
sends `null` when the condition was removed (`buildRulePatch`); a rule that changes its trigger keeps
it. Save waits for the item and the arguments the service asks for. In the rule of somebody else the
form only offers to remove it, and when who is editing could not be read it says so. The dry run shows
the reading, and that it was made for the house. The app has no field for the condition: it keeps it on
a save.

The scheduled summary of a system rule reads the value once, when it is sent, for the owner like a
live event (`collectStateSummary`). When the gate does not pass there is no summary at all, and the log
says `state summary not sent — its service value does not let it` with the verdict or the reason. A
summary sent on a value that is not known logs that too. For a personal rule the log says one neutral
line per window. `previewStateSummary` reads it for the house and answers `serviceValue`; `nc.testRule`
of a summary answers `failedCondition: 'serviceValue'`, with the same note in words as any other test.

## Live and linked-devices references of an app push

An app push (a target kind declaring `live-grant` / `controls-grant`) names two exchange paths, each
independent of the other, both answered with the phone's device credential against the delivery index
(24 h, `DELIVERY_INDEX_TTL_MS`):

- `GET live/<dlv>` — the live view; only when the rule asked (`media.live`). It lives as
  long as the delivery index holds the delivery, like the attachments and the controls list, so one
  rule (24 h) covers all three and a hub restart does not shorten it (planning#1384). The `token` is
  signed with the hub's keychain signing key (its own kind and audience, an `exp`, no row); the verifier
  re-reads the recipient at every use and cuts a non-admin to the camera it still sees. Its grant is the
  share-view live perimeter for ONE camera, `talk` only where the camera has two-way audio and the
  recipient may talk, and the adaptive ladder (`webrtcSession.applyDownlinkProbe`, scoped to the
  sessions that token opened, and `networkQuality.reportClientStats`). The debug and counter methods are
  not in it. The token also gets a ticket for the live protocol, for that one camera (`data-planes.md`, "A notification's live view
  on the live protocol").
- `GET live/<dlv>/<n>` (`2` to `9`) — the live view of the n-th camera, for a device linked to several
  ([D1321](../decisions/adr-1321-a-notification-about-several-cameras-shows-one-picture-per-camera-where-the-recipient-takes-several.md)). The push carries one `LIVE_GRANT` entry per camera, primary first, up to `liveCamerasMax`; the
  first is `live/<dlv>`, the form every app reads. The plaintext's `live` list names their cameras in the
  same order (`[{name}, …]`, only when there are names). A camera its recipient may not see is left out
  before sending (`live view left out: its recipient may not see the camera`; none left is
  `liveOmitted: no-camera-access`); when that cannot be read, the first reference goes alone and unnamed, and
  no list is registered for its owner.
  A subject that is no camera and names no camera (a lock or a contact linked to none, or every linked
  camera muted) has no live view at all: `liveOmitted: no-camera`. A device the directory does not know
  keeps the one reference.
  The index keeps each owner's own list (`liveCameras`), the exchange reads the caller's and mints for
  THAT camera, so the right to see it is judged again when the view is opened. An ordinal the caller was
  not offered is `unknown`. A row stored without the list has the one camera it names.
- `GET controls/<dlv>` — the camera's linked devices; attached to EVERY app delivery
  unless the rule says `media.devices: false` (absent = on). It answers `{deviceId, items, listedAt,
  version}` (`Cache-Control: no-store`) for the recipient, with no pass and no second credential: the
  phone's own device credential runs a control through `cameraControls.run` (a guarded control needs
  `unlocked: true`, otherwise `phone-locked`). The push carries the reference as
  `CONTROLS_GRANT:controls/<dlv>#<version>`; `version` is a short hash of the STATE-FREE list (names,
  icons, families, guards, inputs and every target id, the camera's included), one function
  (`controlsVersionOf`) behind the answer and the push, so the phone redraws only when the structure
  moved. Valid for the whole index lifetime; the recipient's own permissions apply on every read.
- Every other method on these paths answers `405 method-not-allowed`.

An app push carries at most eight entries (`APP_ENTRIES_MAX`: pictures, footage, live views, controls).
Past them the second live view goes before any picture (`app notification cut to the entries a push may
carry`); cameras that do not fit beside the first live view and the controls are sent as the mosaic. The relay budget follows the same order: `shrinkingSteps` gives up the
second live view (`no-second-live`) before any media.

Both refuse with the same vocabulary (`unknown`, `not-owner` answered as `unknown`, `camera-gone`,
`camera-disabled`); each reference is logged with the camera as `deviceId`.

An image a notification refers to (a group's icon, `artifact:<id>` in the push) is an artifact of the
hub's protected store, fetched with the phone's device credential through one route; see
[artifacts.md](artifacts.md).

## A person's own side of the doorbell call list (planning#1637)

The list of D1160 (who a press reaches, and how) is edited whole by the administrator
(`doorbellCall.getOptions` / `setSettings`). A signed-in person reads and chooses their OWN phones
with `doorbellCall.getMine { deviceId }` and `setMine { deviceId, phoneId, mode }`
(`call/doorbell-call-mine.ts`).

- **Who.** The person the hub authenticated, never an input field (`shared/signed-in-person.ts`):
  a device credential, a share link and a token are refused. A phone is theirs when they registered
  it and still own it; a doorbell is theirs to name when they may see it and it has the `doorbell`
  capability. Anything else answers as something that does not exist, and no answer carries another
  person's phones or entries.
- **Answers.** `getMine`: `{ supported, phones }`. `setMine`: the fresh `getMine` answer, or
  `{ status: 'refused', reason }` with `not-yours`, `no-doorbell`, `cannot-be-called` or `list-full` (50 entries); only a
  refusal has a `status`. `cannot-be-called` is a `call` or `both` on a phone known not to ring, or
  a `notification` on a phone that gets calls only.
- **The list.** Same entries, no new shape; `off` is no entry. A phone's mode is what every entry
  reaching it adds up to, as on a press; `setByUser: 'person'` says only `user:<me>` applies.
  Changing one phone splits `user:<me>`, where it stood, into one `device:` entry per phone, each
  keeping its mode: **a phone added later is then not included.** Other entries and their order are
  untouched. Past `DOORBELL_CALL_MAX_ENTRIES` the answer is `list-full` and nothing is saved.
- **Writes** of one doorbell's list run one after the other (`DoorbellCallSettingsStore.exclusive`):
  this method, the administrator's save and the phone re-point. A list that could not be loaded is
  never written over. A list is loaded once at a time, and a load that ends after a save keeps what
  was saved.
- **A phone rings only while its owner may see the doorbell** (administrators always may): otherwise
  it gets neither the call nor the press or missed-call notification, and one `info` line tagged
  with the doorbell counts the phones left out. The press reads an answer held in memory
  (`call/doorbell-call-access.ts`), refreshed when a list is loaded or saved, after the phones are
  restored, on `DeviceMetaChanged`, and every 30 s (a change of a person's access carries no event,
  so it applies within that period). A read that fails, or has not answered in 10 s, keeps the last
  answer; what was never read lets the phone ring.
- **Turning a phone off.** `setMine` with `off` on an entry of the caller's own phone is accepted by
  the provider on a doorbell they cannot see, and answers `{ supported: false, phones: [] }`; every
  other mode there is `no-doorbell`. The API route in front of it still requires view of the device.
- **A phone of theirs that is not live** (not restored yet, or never) is kept in a split of
  `user:<me>`, with the mode it had, from its persisted row. A persisted phone with no owner written
  blocks nobody. While the persisted rows cannot be read, the split is refused with an error.

## The pass of one doorbell call (planning#1756, [D1336](../decisions/adr-1336-a-live-token-can-carry-a-grant-the-hub-holds-on-an-allow-list.md))

A phone a call rang asks for the camera of that call on
`/addon/provider-personal-devices/call-live/<callId>`, with its device credential:

- `GET` answers the pass, during the ring and after this phone answered;
- `POST {"answered": true}` answers the call and then gives the pass; a repeat gives it again and
  tells the other phones nothing more;
- `DELETE` hangs up, and may be repeated. `personalDeviceSelf.declineCall` from the phone that
  answered does the same and answers `{known: true}`; said again, `{known: false}`.

The pass is `{deviceId, talk, token, expiresAt, hubBase?}` (`no-store`): a live-view token for the
camera of the call record, naming the grant of this (call, phone). Only a personal device's
credential is served. Every refusal about the call itself (unknown, finished, not rung, another
person, answered elsewhere, declined) is one answer, `404 {reason: 'unknown'}`; the reason is in the
log, tagged with the phone. The state of the camera is judged after the call, with the vocabulary of
`live/<dlv>`. `hubBase` is left out when the hub has no public endpoint or it cannot be read: the
address the phone asked on works already.

The pass opens no `intercom.*` talk method of the API. A phone that may not view the camera does not
answer the call by asking, and the other phones are told to stop without the pass waiting for it.

An answered call keeps its own record: it ends ten minutes after the last pass, sixty minutes after
the answer at the latest, on hang-up and when the addon stops. It does not keep a new press from
ringing. What ends the grants, and what an ended grant closes, is in D1336.

The signed-in app asks for the same pass with `personalDeviceSelf.callPass`
(`{deviceId, installationId, callId}`): a home reached over plain http cannot use the device
credential. It runs the route's steps (`call/call-pass-issue.ts`), so the rules and the grant are
one per (call, phone), and it never answers the call. It answers `{status: 'ok', deviceId, talk,
token, expiresAt, hubBase?}` or `{status: 'refused', reason}` with `unknown` (also for a device or
installation that is not the caller's), `no-access`, `camera-gone`, `camera-disabled` or
`unavailable` (a read or the mint failed: ask again). Only a person who signed in themselves is
served: a device credential, a share link, a token and an addon are refused. The method is not in
the assistant's tools and not in the public MCP catalogue.

`personalDeviceApp.updatePush` takes `liveProtocol` (`hub`, `webrtc` or `auto`; absent leaves the
stored choice, and any other value reads `webrtc`) and answers the stored value. `live/<dlv>` adds
`live=hub` to `embedUrl` when the CALLING device's record says `hub`, or says `auto` while the hub's
word (`stream-broker.getLiveProtocolDefault`,
[D1340](../decisions/adr-1340-the-live-protocol-is-always-offered-and-the-hub-says-which-one-to-take-when-none-is-chosen.md))
is `hub` at that exchange; when either cannot be read the parameter is left out and the failure is
logged.

A doorbell `ring` (for both phone platforms) carries `liveProtocolDefault` inside its sealed
plaintext, under `ring`. A word that cannot be read within 1 s is left out, which an app reads as
`webrtc`; the ring leaves either way. A `cancel` carries none.

## Walkie-talkie between household devices (planning#1305)

A person talks to another personal device, or to a notifier group, through the hub. The plane is
named **walkie** (the cap name `intercom` is the cameras'). Contract: the `walkie*` methods of
`personal-device-self` and `packages/types/src/walkie/walkie-protocol.ts`.

`personal-device-self` holds only what a device does about ITSELF: the walkie, `setWalkieDnd`,
`answerCall`, `declineCall` and `callPass` (the last one for the signed-in person only). A device credential (phone or watch) is granted that cap and never
`personal-device-app` (register, adopt, unregister, push, pairing); a credential is granted a cap
whole, which is why these methods are a cap of their own. Every call names a `deviceId`, and
`assertOwnInstallation` refuses a credential naming any device but its own
(`personal-device.not-this-device`), even one its owner holds.

- **Floor.** One live session per target (`WalkieSessions`); a second start on a held target is
  `busy`. A session ends `released` (the sender's `end`, a closed socket or `walkieRelease`), `idle`
  (no frame for 3 s once the sender spoke; the first frame has 10 s to arrive, for the wake and the
  connect), `max` (60 s) or `revoked` (a device that left, ended by its removal hook). A device
  holds one floor at a time, and a session takes one sender socket (a second is refused 409).
- **Audio.** `WS /addon/provider-personal-devices/walkie/<sessionId>/send` (the sender device only)
  and `…/listen` (the client appends `?lt=<listenToken>`: one token per receiver, burnt on first
  use, carried in the wake push and handed back when its wake did not leave).
  Each binary message is one 160-byte G.711 µ-law frame of 20 ms; the replay ring holds the last 150.
  The plane is gated by the device extension credential, as every plane of the personal devices.
- **Wake.** A push through the relay, sealed `{ e, n, f }`, always a call push (`pushType: 'voip'`):
  a phone is woken at its call token (the one a doorbell call uses, sealed for the phone's key) and
  a watch, which is its own target (`form: 'watch'`), at the Watch app's token with
  `tokenKind: 'watch-voip'` on its paired phone's registration (sealed for the WATCH's key). There
  is no PushToTalk token. An Android device is skipped `no-transport`. A relay 410 names the dead
  token (`voip` | `watch-voip`) and only that token is forgotten, a `voip` one the way a dead
  doorbell call token is; a relay 422 `no-watch-token` says the relay never had the watch's, and
  the hub forgets its copy (`no-voip-token` forgets nothing, as for a call). The relay counts walkie wakes in their own bucket, so a group walkie
  never uses the budget of a doorbell call; a wake the relay rate-limited is skipped `rate-limited`.
- **Targets.** `walkieTargets` answers the devices (each with its `form`, `phone` or `watch`), the
  groups, and `talk[]`: the cameras the caller may view (the rule of the doorbell call) that are
  bound to `intercom`. A camera with no `intercom` binding is left out, not listed as unavailable;
  an offline one is `available: false, reason: 'offline'`.
- **Do not disturb** is per device (`walkieDnd` in its device settings). A device target in DND is
  refused `unavailable`; a group skips its DND members and is `unavailable` only when every member
  is skipped. Every refusal and skip is logged with `tags: { deviceId }`.

## The correction bar: a review set answered box by box (planning#1499, D1229)

A target override with `debugTools: true` (admin-ui: the "Debug tools" switch on a picture-capable
target) makes an app notification carry `review: "review/<dlv>"`. The dispatcher freezes a review set
AFTER the confirm gate (a suppressed row writes nothing) and before the send: the clean frame, the
boxes as 0..1 fractions (`b1` is the subject; the hub-only `trackId` is never serialised), the zones, and
`path`: the subject's trail up to the frame, ending at its box, at most 64 points, absent with fewer than two.
`pathAfter` is where the subject went between the frame and the moment the set was frozen (the sending),
with the same reduction and bound: 2 to 64 points, the first being the last point of `path`, or the centre
of the subject's box when there is no `path`. A set with no `path` logs `review set without a path` with
the reason (`trail-unreadable`, `no-positions`, `no-position-before`, `not-localised`, `did-not-move`), the
picture's instant minus the track's first position, the positions before it and the nodes left. A rule that
fires on a track's first or second position is the usual cause.
One set per `recordId | deviceId | subjectTrackId`; the row is written first (not ready), then the frame, then the row is marked ready, so a crash leaves a row
the sweep and the device removal delete by (a reader sees only a ready set); 24 h TTL, cap 500, hourly sweep, removed with the device. A grouped row's
set uses the primary subject's frame.

A parcel (D1288, `review-parcel.ts`) has the same set, on its own box:

| The row | The frame | The parcel's box |
| --- | --- | --- |
| delivered | the clean frame nearest the look that delivered it, which is that look's own still when the parcel had no track (a tracked one has its track's frames); one from the clip ring when none is within the bound | its track's on that frame, however far; else the one the event froze, when the frame is 5 s before to 60 s after the look |
| picked up | none | no bar: the picture is of who took it, and the spot is empty whether the pick-up is right or wrong |

`review set not frozen` names what stopped it: `parcel-picked-up`, `parcel-box-unknown`, or
`parcel-frame-too-far` with `offsetMs`. The push goes as it would without the flag. The box's score is null when
the detector did not score the parcel (a scene comparison has a score only when the detector had a box there too).
A detector track over the parcel's box is left out: it is the same parcel. The rule's own picture is the one it
would be without the flag. The event stores `packageSeen` (`by`, `at`, `score`, `nodeId`); `at` is the look, since
a model check dates the row up to 30 s later, and every delivery's picture is chosen on it (`packageSeenAt`). The outbox row of a flagged target freezes it with the model check as `packageDebug`, and the verdict
ledger keeps both under `judged`, with the class, the score and the box answered about. `judged` never leaves
the hub. An answer changes nothing on the parcel itself. A parcel with no track has none to mark for retraining;
its frame lands all the same.

A change of a zone's count (D1295, `review-count.ts`) also asks whether the number was right: `count` on the
GET, with `counted`, `class`, `zone`, the words, the `choices` and `boxIds`, the boxes that were counted (`boxes`
can also hold the one that left). The POST takes `count: { right: true }` or `{ right: false, actual }`, with
`actual` one of `"0"`..`"5"`, `"6+"`, alone or beside `answers`; the reply has its own `count`.

| The answer | Result |
| --- | --- |
| first of this person, or the same again | `saved`, one record |
| a different one after it | `already`, with the one that stands |
| the number counted, as the real one | `refused`, `counted-number` |
| about a set that counts nothing | `refused`, `no-count` |
| the frame could not be kept, or a write failed | `refused`, `frame` / `unavailable`; nothing claimed, a retry is saved |

An answer is only reported: one row per person and notification in the `count-verdicts` ledger, and the frozen
frame in the "Notification verdicts" collection with the report as `countVerdicts`. No track is marked, and the zone,
the rule and the detector do not change. The question goes without a frame too: `frame` is then `null`,
`noFrame` says why (`no-source-frame`, `source-not-clean`, `frame-unreadable`, `composite-picture`,
`frame-not-stored`; log `count asked about without a frame`), and the ledger row keeps the reason.

- A picture of the moment before the change is no frame of the count (`showsTheCount`, `review-freeze.ts`). A
  departure is pictured on who left (D691), so its question goes without a frame and without boxes; the
  notification keeps its own picture. The row and the log say `before-the-count`, the wire `no-source-frame`.
- `boxIds` is absent when which boxes were counted is not known: no frame, or the objects could not be read. It is
  `[]` when nothing was counted.
- The frame is kept only while the camera's marked tracks and its open frames of counts together are under 500
  (`retrain/count-frame-budget.ts`); a frame is open until it is complete or deleted. Marking a track does not
  count these frames. With no room the answer is saved without its picture, the row says `budget-full` and the words promise no picture.

A flagged target that is NOT an app gets the debug still (`debug-still.ts`): that frame with every box,
every zone of the camera and the path burnt in. Its place comes from the target kind's descriptor
(`NcTargetRef.severalImages`: `attachments.mediaTypes` has `image` and `max` is 2 or more):

| The kind takes | First picture | Second picture | The rule's gif, clip, sound |
| --- | --- | --- | --- |
| several pictures | the rule's own | the debug still | kept |
| one picture, or unknown | the debug still | none | replaced by the still |

A rule with no picture sends the still alone. In a group the place is chosen per member, from the
member's own kind, through `memberAttachments`; app members get the rule's media and the bar. A still
that cannot be drawn beside the rule's picture is left out (`notification goes without its debug still`,
with the reason) and the rest goes. Buttons are the same either way.

The app reads `GET review/<dlv>` (JSON, boxes with their answer choices) and `GET review/<dlv>/frame`
(`image/jpeg`, `private, no-store`), and answers with `POST review/<dlv>` (16 KB cap, 1..64 answers).
The plane is `review-plane.ts`, served with the other device-credential planes at access level `viewer`;
the caller must own the delivery (`dlv_` lookup) and still be allowed to be told about the camera
(`review-access.ts`; a failed read is a 503, never a 403, and so is a frame that cannot be read while its set lives). Refusals: 401 no caller, 404 unknown /
expired (a set past its `expiresAt` is expired for every reader, before the hourly sweep), 409
`camera-gone` (a removed camera has no ownership to judge), 403 `no-access`, 409 `camera-disabled`
(access is judged first), 503 `unavailable`.

The frame takes `?w=<px>` (`review-frame.ts`), as an artifact does: a whole number, snapped up to a fixed
list that ends at 1280, never enlarging, JPEG quality 80. Without it the stored bytes go out untouched;
anything else is 400 `invalid-width`, judged after the caller and the camera. The boxes are fractions of
the picture, so an answer does not depend on the size fetched. Each send logs one line, `review frame
sent` or `review frame not delivered` (the reader left, or took nothing for 60 s and was cut), with the
bytes, the width, the source's bytes and width, and the duration.

One function answers: `answerBox` (`review-answers.ts`), under the set's commit lock. Answers are
`correct`, `wrong`, `wrong-as:<class>` and `box-off`. It marks the track for retraining, lands the
FROZEN frame as the training still (`addVerdictFrameFromBytes`; several subjects answered on one instant
are one frame carrying `verdictSubjects[]`), records the verdict ledger row and stamps the box answered.

Each box also offers `labels` (`review-labels.ts`), the words an app draws in place of Correct / Wrong;
`answers` stays as it is for an app that does not know them, and an id of either list is accepted.

- Exactly one entry has `current: true`: the finest label of the box, id `correct`, never with `group`. An
  app that finds anything else ignores the list. A word the list does not have (a car type, a name, another
  animal) takes the place of its macro entry. `group: "animal"` puts an entry behind "another animal".
- `POST` takes two optional facts beside `answerId`. `boxOff` says the box is imprecise: never with `wrong`,
  and with `correct` the verdict is `box-off`. `untouched` says the person touched nothing on that box: only
  with `correct`, never with `boxOff`. Any other combination is refused as `unknownAnswer`. Both are
  stored on the ledger row, on the frame's subject and on the set; `answered` returns `boxOff`, its `text`
  names both facts, and `untouched` never leaves the hub.
- A class a person named that no label map knows (`capybara`) is read as macro `animal` with its label, never
  as the fallback class (`toVerdictClassTiers`). The detector's own class keeps the macro the maps give it
  (`deer` is an `animal`); one that has none (`license_plate`, `forklift`) says so (`toDetectorClassTiers`):
  its label takes the place of no other entry, and its box on the training page carries `macroUnknown`.

On the training page each subject opens in the state its answer set. A flagged draft, never pre-confirmed:
`box-off`; a named class with `boxOff` (the new class is applied); `correct` on a box with `macroUnknown`.
`correct` with `untouched` is a weaker yes and opens as a plain draft whose note says so. A push keeps `review` through every shrink step but the last.
A set that asks about a count and has no frame or no box is named by `reviewCount` instead, the same path and
never both; one with no box and no count by neither
(`reviewFieldOf`, judged on the row the store keeps): an app that knows only `review` could not draw it.
In a group send the app members get the rule's own media, the group's; `review` reaches only an app
member the hub registered a delivery for, and so does `reviewCount`.

## A notification's own content (planning#1502, [D1231](../decisions/adr-1231-a-notification-carries-its-own-content-frozen-when-it-is-made-and-served-to-the-person-it-was-addressed-to.md))

A notification may carry a content: a small tree and the values it shows, drawn by the phone
when the notification is expanded. The row's field takes only what the judge answered
(`NcOutboxPayload.content` is `JudgedNotificationContent`, never a draft). Two producers
write it: the send door (`raise` takes an optional `content`, judged once, see "A notification that
asks" below) and the alarm for its own messages (see "What an alarm message draws"). The shape is `NotificationContentSchema` in `@dominevo/types`
(`schemas/notification-content.ts`), its own schema and not the widget's: `row`, `column`, `grid`,
`list` (`divided: true` draws a line between items), `spacer`, `divider`, `text`, `icon`, `swatch`,
and typed fields `{ t: "text" | "number" | "flag" | "ink" | "color" | "items", v }` under
`data.records.<head>.<name>` and `data.collections["<head>.<name>"]`.

`judgeNotificationContent` is the one judge, called at the door an untrusted draft comes in by.
It bounds the draft before reading it whole (a budget of values, characters and depth that stops
early: `too-large`, detail `draft budget: …`; linear in the width of one object, which the
transport frame bounds), refuses a value that is not a plain object (a typed array, a buffer, a
map: `bad-shape`, `not a plain object`) and a `__proto__` / `constructor` / `prototype`
key by name (`bad-shape`), then names the refusal: `interactive-node` (button,
controls, image, link), `needs-source` (value, sparkline, device-tile, gauge, timeline),
`unsupported-node`, `root-box` (a fill, outline, shape or background on the root: the host draws
the card), `reserved-head` (`design`), `unknown-field-type`, `bad-field`, `tree-too-large` (depth
8, 64 nodes, list limit 16, 7 columns), `bad-shape` and `too-large` (64 KB of JSON).

**A list that turns pages** (`paged: true` on a `list`, [D1246](../decisions/adr-1246-an-alarm-message-draws-its-lists-and-a-refused-drawing-never-costs-the-message.md)).
`limit` is then the rows of one page, and every row is in the frozen content: turning a page calls
nothing. The pager and its words belong to the phone. `minRenderer` does not move, because a build
that does not know the key still draws something true: `limit - 1` rows and the `overflow` node in
the last slot, bound to `$.moreText` (9 rows at limit 4: 3 rows and "+6"). The judge refuses, as
`bad-shape` with the path, a paged list on a horizontal axis, with columns, inside another list's
item, whose rows exceed `limit` with no `overflow`, or whose item root has a `showIf` (a pager
counts drawn rows); more than `NOTIFICATION_CONTENT_PAGED_MAX_ROWS` (200) rows is `too-large`.
Several paged lists in one content are fine. A page also has to fit the notification's height: 16
one-line rows, or 10 or more two-line rows, do not fit on the phone, which then draws the list
without pages and with the `overflow` text. Use up to 6 rows a page, or 4 and 4 for two lists; the
judge still accepts a `limit` up to 16. The widget tree has no such word and drops it. The
case both sides read is `schemas/notification-content-paged-vectors.json`.

The dispatcher only FREEZES the content when the notification is made (`content-freeze.ts`), once
per row, when an app delivery is about to register; it does not judge the tree, so a retry never
judges again, and a target that is not an app freezes nothing. The row is read back from the
outbox, so the freeze checks the byte size once more and skips a content over 64 KB (`notification
content refused`, reason `too-large`). The answer `{ v: 1, minRenderer, tree,
data }` is written as bytes to the review-set store (`NcReviewSetStore.ensureContent`): row first
and not ready, the bytes, then ready; 24 h and the hourly sweep of the review sets; never
rewritten by a retry. The two kinds keep separate caps (`CONTENT_SET_MAX`, `REVIEW_SET_MAX`, 500
each): neither pushes the other out, a not-ready row is never trimmed, and the over-the-cap line
counts one kind. A node without the content blob store does not delete a content row (the line
`notification content not removed: this node has no content store`). A content not kept
(`no-store`, `write-failed`, `timeout`, `no-delivery-index`) is the warn line `notification content refused:
the push goes with title and text`, tagged with the device, and the push carries no `content`.
`timeout` is `NC_CONTENT_FREEZE_TIMEOUT_MS` (3 s) over the whole write, so slow storage never holds
a push; a set kept later is named by no delivery and goes with the sweep.

A draft may also carry `summary`, one line of at most `NOTIFICATION_CONTENT_SUMMARY_MAX` (200)
characters and not blank (`bad-shape`, detail `summary`). The OPENED notification shows it under
the title in place of the body; the closed one keeps the body. It is for a body that repeats what
the content shows: the question of an `ask`, asked once. It does not move `minRenderer`: a phone
that does not know it shows the body in both, as before.

The push carries `content: "content/<dlv>"`, sealed, kept through every shrink step but the last;
a group member gets it only with a delivery of its own. `GET content/<dlv>` (`content-plane.ts`,
access level `viewer`, device credential) serves the stored bytes as `application/json`,
`private, no-store`. Refusals: 401 no caller, 405, 404 `unknown` (also a stranger and a delivery
with no content; the log line `content refused` names the real reason), 404 `expired` (only from
an expiry: the delivery's or the row's), 403 `no-access` (only when the delivery names a camera
the caller may no longer be told about), 503 `unavailable` (a failed read, unreadable bytes
included, is never a 403 or a 404). The delivery index judges ownership BEFORE expiry, for every
plane that reads it (`controls`, `live`, `review`, `content`): a stranger gets `unknown` for a
reference past its day, held or already dropped, before and after a restart. A delivery about no
device asks for no camera; a disabled or deleted account never gets this far, the hub's
credential verifier authenticates nobody for it.

## A notification that asks: `ask`, `content/<dlv>/answers`, `notification-answers` (planning#1504, [D1237](../decisions/adr-1237-an-answer-to-a-notification-is-kept-on-the-hub-first-and-handed-to-the-addon-that-asked-by-a-call-that-is-retried.md))

A content may carry one question block, `ask`, top level beside `tree` and `data`
(`schemas/notification-ask.ts`): `pick-one`, 1 to 10 steps, each with 2 to 4 choices and an
optional `correct`. A content with `ask` has `minRenderer` 2. Every text is the addon's: a
required one has at least one character after trimming, an optional one is absent or not blank;
ids are unique; `end.titles` has one entry per possible score. A violation is `bad-ask <path>`.

| Step | Where | What |
| --- | --- | --- |
| Raise | `raise/provider.ts` (`plan`) | `content` is judged once, before any row. A refusal answers every recipient `refused: content-refused` with `contentRefusal { reason, detail? }` (a path, never a value) and stores nothing. The judged value goes on each row's `payload.content`; a `duplicate` keeps the first. |
| Bound | `raise/limits.ts` | the contents of an addon's waiting rows hold at most 4 MiB (`RAISE_PENDING_CONTENT_MAX_BYTES`): over it is `rate-limited`, limit `pending-content` |
| Answer | `content-answers-plane.ts` | `POST content/<dlv>/answers` (at most 4 KB, 1 to 10 `{ step, choice, at }`) answers `{ results }`, each `saved`, `already` (with the choice that stands) or `refused` (`unknown-step`, `unknown-choice`); `GET` answers `{ v: 1, answers }` |
| Ledger | `content-answers-store.ts`, kind `content-answers` | one row per (addon, occurrence key, person), written before the phone is told `saved`; changes of one row run one after another; kept 7 days after the last write |
| Hand-over | `content-answer-handover.ts` | `notificationAnswers.deliver` to the raising addon, from the ledger |

The key is the occurrence, not the delivery: a person with two devices has two deliveries and
one row, so a step answered on one is `already` on the other. `at` is the phone's tap time,
clamped between the delivery's registration and now. `correct` in the hand-over is read from
the frozen content, never from the phone.

Refusals of the route, in order: 405; 401 `no-caller`; 404 `unknown` (a bad reference, a
stranger, a delivery with no content, a content with no `ask`, a row no addon raised: the log
line `answers refused` names the real reason); 404 `expired`; 503 `unavailable`; 413; 400
`malformed`. The rate limit comes right after the caller check, before any read and before the
body: 429 with `retry-after`, 60 posts and 120 reads a minute per person, each its own budget,
and an unknown reference counts. **Every 404 names `unknown`
or `expired`, and only when the hub knows**: the phone deletes the answers it kept on those two
and keeps them on anything else. So 503 covers a node with no answers store, a failed read of
the content, the raised row (`NcOutbox.readEntry`, which throws where `getEntry` answers
`null`) or the ledger, a failed write, and a delivery index whose store has not answered since
the restart (`NcDeliveryIndex.isRead`): the index swallows a failed read, so an unknown
reference is `unknown` only after a read was answered, and the route asks for one more read
first (`ncDeliveryIndexRead` in `pipeline-analytics/index.ts`). An index with no store, or whose
hydrate threw, has read nothing. 503 also covers a content row that does not parse or is not
ready (`NcReviewSetStore.contentState`), a content row missing inside the delivery's 24 h, and
a delivery the index dropped for its size cap before it aged (`lookup` answers `lost`).

A delivery that carries an `ask` is registered with `asks: true` and its content row is frozen
with the same mark: neither `DELIVERY_INDEX_MAX` (2000) nor `CONTENT_SET_MAX` (500) drops them
before their 24 h. The push of such a delivery waits for the index write
(`NcDeliveryIndex.settledWithin`, `storedBeforeSend` in `dispatcher.ts`), at most
`ASK_INDEX_WRITE_WAIT_MS` (5 s): a write that does not end is said once per delivery (`a
notification that asks or offers choices is sent before its delivery was stored`) and no later
push waits on it. The push of a person's own delivery that offers choices waits the same way.
No other delivery waits. `NcOutbox.readEntry` throws for a stored row that does not parse (503);
only a missing row and a tombstone are 404 `unknown`. A key raised again logs the steps and the
choice of the earlier raise it drops, once the write that drops them landed, and a late outcome
of that raise is refused.

The ledger row records `raisedAt`, the creation time of the outbox row it was first answered
through. A raise of the same key at least 7 days later (`ANSWERS_NEW_RAISE_AFTER_MS`, the time
the outbox keeps a key taken) starts empty and has new answer ids (`isLaterRaise`).

The hand-over runs when an answer is saved and on every drain tick (`NcAnswerHandover.run`):
one read of the ledger at a time, one queue per addon (one call at a time per addon, at most
`ANSWER_HANDOVER_PARALLEL` addons at once), and a call that has not come back in 30 s is a
failed attempt, so an addon that hangs holds nobody else. The ledger is the queue (index `due` on `dueAt`), so an answer saved
just before a restart is handed over after it. `deliver` carries `{ answerId, kind: 'step',
occurrenceKey, userId, stepId, choiceId, correct?, answeredAt, attempt }`; `answerId` is the
same on every attempt and the addon applies it once. `accepted` and `ignored` are final. A call
that throws is tried again after 5 s, 30 s, 2 min, then every 10 min, until 24 h after the hub
saved the answer (`savedAt`, not the tap: an answer may be posted a day late) and never before
one attempt; then the step is `dead`, reason `not-taken-in-time`. An addon that is missing from
the hub is no special case: its answers wait out the same bound. A read of the ledger leaves out
the addons whose queue runs (`due(now, busy)`), so their rows cannot fill it, and serves the
addon with the oldest waiting item, an answered step or a tapped choice, first. A call that
timed out is not cancelled, so the addon
may see the same `answerId` twice and answers in any order. It gives ONE error line, `an answer was never
taken by its addon: it is given up`, with `addonId`, `occurrenceKey`, `stepId`. No line of the
route or of the hand-over carries a choice or a word.

### A choice button of a raised notification ([D1239](../decisions/adr-1239-a-button-on-a-raised-notification-is-a-choice-id-judged-against-the-row-never-a-grant.md))

A raise may also offer `choices` (see the `notification-send` section). A tapped one is kept in
the same ledger row, beside the steps, as `choice`, and handed over by the same pass.

| Step | Where | What |
| --- | --- | --- |
| Button | `raise/raise-choices.ts`, `NcDispatcher.raisedChoiceButtons` | one action per choice, code `c.<choice id>`, no grant; only on a delivery of one person's own app. Another notifier, a group and a centre with no delivery index get none: `raised choices left out`, with `reason` |
| Push | `push-payload.ts` (`actionsOf`) | an action that carries a `code` is sent as `{ t: 'RULE', c: <code> }` as given; one without is still read from its link |
| Tap | `rule-action-plane.ts` → `raise-choice-plane.ts` | `POST action/<dlv>/c.<id>`: 200 `{ ok, status: 'saved' \| 'already' }`; 409 `already-used` with `choice`, the one that stands |
| Ledger | `NcContentAnswersStore.changeRow` | the first choice per (addon, occurrence key, person) stands; a change of the steps keeps the choice and the reverse |
| Hand-over | `content-answer-handover.ts` (`drainChoice`) | `deliver` with `kind: 'choice'`, `choiceId`, no `stepId`, no `correct`; `answerId` from the row and `#choice`, the same on every attempt |

Refusals of a tap, in order: 405; 401 `no-caller`; 503 `unavailable` when the index has not
been read since the restart, or when a cap dropped the delivery before its day was over
(`lost`); 404 `unknown` (a stranger included) or `expired`; 429 with `retry-after` (the limiter
of the answers posts, so a person's taps and answers share 60 a minute); 503 for a node with no
ledger, a row or ledger that cannot be read or written, and a row that is gone while its
delivery is still known (`NcChoiceRowRead`, `gone`); 404 `unknown` for a delivery its recipient
deleted (`deleted`: the outbox keeps a tombstone, so the hub knows); 404 `unknown-action` for a
row no addon
raised or a choice it did not offer. The row is tied to the raise (`raisedAt`), as for a step:
a key raised again starts with no choice. A delivery of a row that offers choices is registered
like one that asks (`asks`, `offersChoices` in `dispatcher.ts`): no cap drops it during its
24 h, and its push does not leave before the delivery was handed to the store. That is a
person's own delivery only: a group is sent no buttons, so its choices neither hold its push
nor keep its delivery from the cap. The line `raised
choice answered` names the choice by id, never by label; a give-up line names `kind: 'choice'`
in the place of a step. A rule button keeps its own path: a `c.` code never reaches the grant
registry.

The cap is a collection routed by `addonId`, caller-stamped. The routing path does not check
who calls: every provider starts `deliver` with `isNotificationAnswersCaller(input)`
(`@dominevo/types`) and refuses a call that is not the centre's. The examples both sides test against are
`packages/types/src/schemas/notification-ask-contract-vectors.json`.

## An addon raises its own notification: `notification-send` ([D1230](../decisions/adr-1230-an-addon-raises-its-own-notification-through-one-door-keyed-by-its-own-occurrence-key.md), planning#1504)

An installed addon that owns its own subject notifies people through `notificationSend.raise` and
takes a notification back with `notificationSend.cancel`. There is no rule and no device behind
such a notification: the outbox row is of kind `addon-raise`, `deviceId` 0, `ruleId`
`addon:<addon id>`, and its id is `addon:<addon>:<encoded occurrence key>:<target>`.

| Question | Answer |
| --- | --- |
| Who raised | the transport's `callerAddonId` (`raise/provider.ts`, `stampOf`); unstamped is `refused: caller-required` |
| For whom | `{ kind: 'target', targetId }`, or `{ kind: 'user', userId }`: that person's PERSONAL DEVICES, the enabled targets they own of the kind `DOMINEVO_APP_TARGET_KIND` (the app on a phone or tablet), one row and one answer each. A group, a speaker, an e-mail or a messaging target they own is reached only when it is named by id. None is `refused: no-target`, logged, and nothing is sent (`raise/recipients.ts`, planning#1574). While a holder of targets did not answer, the targets that were read are queued and the person gets one more answer, `failed`, because more of theirs may exist |
| Which words | the `translations` entry in the hub's language, else `title` / `body`; frozen on `payload.raise` and sent verbatim (`NcDispatcher.buildRaised`), a `{{placeholder}}` is text |
| When | held until `notBefore` (at most 24 h ahead, `too-early`); not sent after `notAfter` (default: due + 24 h), checked before each attempt and on each retry (`too-late`) |
| Same key again | `duplicate`, the first words stand; a cancelled key that never left may be raised again. The store is asked on every raise (`NcOutbox.raiseRow`), so a key sent before the 7 days the outbox reloads at boot is still a duplicate for as long as its row is kept |
| Cancel | the caller's own keys: `cancelled`, `already-sent`, `sending` (in flight, not retried), `not-found`, `failed`. A raise and a cancel of one key run one at a time (`NcRaiseProvider.withKey`): the key is taken before the raise reads anything, so a cancel waits for a raise that is still planning and for every row it writes, to several devices included, a raise that waited is planned as of its own turn, and a raise that arrives while a cancel is writing waits for it and is then new (`NcOutbox.raiseRow`); a second cancel of a key runs after the first (`NcOutbox.cancelRaised`). Known limit: a store write that never answers holds its key for good, and a cancel of several keys stops at that key. A row that left while the cancel was writing another is counted as sent and left as it is (`NcOutbox.cancelRaised`) |
| Tap | `open: { app, target }` or `{ url }`, through `decideOpenTarget`; an invalid one is `bad-open` |
| Buttons | `choices`: 1 to 3 `{ id, label (1 to 24 characters), icon? }`, frozen on `payload.raise`; two with one id refuse the whole raise, `bad-choices`. A `duplicate` keeps the first ones. What a tap does: "A choice button of a raised notification" above |
| Media | hub artifact ids, checked at raise (`media-unavailable`, `media-not-yours`, `media-not-readable`); a file gone at send time is left out, logged |
| Too many | `raise/limits.ts`: 30 rows / 10 min per addon, 10 / 10 min per addon and target, 60 due in the 24 h ending when the row is due per addon and target, 200 waiting; `rate-limited` + `retryAfterMs`, one warning and one administrator alert per window. A row held by a `notBefore` ahead of the raise is outside the two 10-minute windows (they bound what leaves in a burst) and inside the waiting cap. The day is counted by when a row is due (now, or its `notBefore`), never by when it was queued, and it is one-sided: a row due at D is judged on the rows due after D - 24 h and up to D, never on rows due after it, so reminders held for later do not block what leaves now. Rows raised later but due earlier can therefore take one span of 24 h to at most 120; that is accepted. `retryAfterMs` is the first moment a row due then would pass. The row freezes `payload.raise.notBefore`, and a restart seeds the counters from the stored rows of the last two days by that moment, once per addon (`NcRaiseProvider.seedLimits`). A place is taken before the store write and given back for a duplicate, a failed write or a write that throws |
| Addon removed | `raise/addon-state.ts`: only "listed when it raised, absent from a fresh roster read, and still absent from one taken at least 60 s later" ends the row `source-unavailable`. One roster read serves every row asked about within 5 s. While a raised row waits, the drain tick watches the roster for its addon, at most once per 65 s |

`failed` means the caller raises the same key again: the target catalogue was only partly read, a
media row or the stored rows behind the limits could not be read, or the write was refused. It is
never used for a refusal. Nothing was stored for that answer; the one exception is a person on a
partly read catalogue, whose known targets were queued beside it and answer `duplicate` next time.

The first read that lacks the addon confirms nothing (the roster drops an addon only when a rescan of the addons on disk does not
find its package, which a rescan that runs while the package is being replaced can also see;
an ordinary update restarts the addon and keeps it listed); a second one, at least 60 s later, does. Those reads do not wait for a row to come due:
while at least one raised row waits, the centre's drain tick reads the roster for the addons of
those rows (`NcOutbox.raisedPendingSources` → `NcRaiseAddonState.watch`), at most once per 65 s
(`RAISE_ROSTER_WATCH_MS`), with no timer of its own. So a row due more than about two minutes
after a removal finds it confirmed at its first attempt and is NOT sent, however far ahead it was
held; one due within about two minutes of the removal may still be sent. A read that fails changes
nothing, so a roster that stays unreadable sends the row; and with no raised row waiting the
roster is not read at all. An addon that is switched off but still installed is not seen at all: the roster read carries
no enabled state.

Snooze and the target's own off switch apply to a raised row like any other. They end the row
`sent` without a send, so a raised row carries `payload.suppressed` (`snooze`,
`target-disabled`): the inbox skips it (`isReallySent`) and admin history shows
`suppressed: <why>`. The per-rule opt-out (`disabledTargetIds`) does NOT apply: no rule stands
behind a raised row, so nobody can opt one target out of one addon's notifications today. A
late, cancelled or source-less row stays in admin history with its frozen words and its reason
(`too-late`, `cancelled-by-source`, `source-unavailable`) and writes no inbox row.

## The notification API: a reference for both doors (planning#1607, [D1262](../decisions/adr-1262-a-notification-carries-blocks-of-plain-data-and-the-hub-draws-says-and-closes-them.md))

Two doors send a notification that no rule made. Both take the same `blocks`.

| | The outside door | The addon door |
| --- | --- | --- |
| Call | `POST /api/notify` | `ctx.api.notificationSend.raise.mutate(input)` |
| Who | a script or a service with a token or a group's magic code | an installed addon |
| For whom | one notifier group | named people and targets |
| Kept waiting, retried, cancelled | no: sent at once | yes |
| Buttons, own drawing, more than one file | no | yes |

`scripts/__tests__/notification-api-docs.spec.ts` compares the tables below with the schemas and the
constants, and the examples are run by `notify-route.spec.ts` and `raise-example.spec.ts`: a change
to a door without this page is a red spec.

### The outside door: `POST /api/notify`

A flat JSON body.

| Field | Required | What it is |
| --- | --- | --- |
| `groupId` | with a token | the group to post to |
| `magicCode` | without a token | the group's code, in place of `groupId` and of the header |
| `title` | no | one line |
| `body` | unless there are `blocks` | the text. Left out or empty beside `blocks`: the hub says the blocks as text |
| `blocks` | no | what the expanded notification shows, see "Blocks" |
| `priority` | no | 1 to 5, absent = 3 |
| `clickUrl` | no | where a tap goes, `https:` only |
| `imageUrl` | no | an `https:` address the hub fetches once and attaches |

```bash
# token read from a file, never inline
curl -sS -X POST "https://<hub>/api/notify" \
  -H "Authorization: Bearer $(cat ~/.dominevo/notify.token)" \
  -H "Content-Type: application/json" \
  -d '{"groupId":"<group id>","title":"Garage","body":"Door left open"}'

# magic code, no header
curl -sS -X POST "https://<hub>/api/notify" -H "Content-Type: application/json" \
  -d "{\"magicCode\":\"$(cat ~/.dominevo/group.code)\",\"body\":\"Backup done\"}"

# a list the app draws; every other member of the group gets it as text
curl -sS -X POST "https://<hub>/api/notify" \
  -H "Authorization: Bearer $(cat ~/.dominevo/notify.token)" \
  -H "Content-Type: application/json" \
  -d '{
    "groupId": "<group id>",
    "title": "Nightly jobs",
    "blocks": [
      {
        "kind": "list",
        "sections": [
          {
            "title": "Failed",
            "rows": [{ "title": "Copy to the archive", "detail": "Disk full", "value": "03:10", "tone": "danger" }]
          },
          {
            "title": "Done",
            "rows": [
              { "title": "Database", "value": "02:00", "tone": "success" },
              { "title": "Photos", "value": "02:25", "tone": "success" }
            ]
          }
        ]
      }
    ]
  }'
```

The answer is `200` with the number of members in each state: `sent`, `failed`, `skipped` (muted, or
its schedule or the group's escalation left it out) and `pending` (still running when the group's
wait ended: unknown, not a failure). Anything else is `{ "error": "<text>" }` and nothing was sent:

| Status | Why |
| --- | --- |
| 400 | not the shape above; both or neither of `groupId` and `magicCode`; a token and a code together |
| 401 | no credential, an unknown token, a wrong code |
| 403 | the token has no scope for `notificationGroups.post`, or its person is neither an administrator nor the owner of the group |
| 404 | no such group, or it is switched off |
| 422 | the image, or the blocks, were refused. For blocks the text holds the word and the place (`unknown-block: blocks.0.kind`) |
| 429 | too many messages, or too many failures from this address; `retry-after` holds the seconds |
| 503 | the notifier is not up yet |

### The addon door: `notification-send.raise`

The addon that raises is the transport's stamp, never a field.

| Field | Required | What it is |
| --- | --- | --- |
| `occurrenceKey` | yes | the addon's own key for this occurrence, up to 200 characters. The same key again is `duplicate` |
| `recipients` | yes | 1 to 20 of `{ kind: 'user', userId }` (the app on that person's devices) or `{ kind: 'target', targetId }` (any one target, a group included) |
| `title` | yes | up to 200 characters, sent as written: a `{{placeholder}}` is text |
| `body` | yes | up to 4000 characters. Empty beside `blocks`: the hub says the blocks as text |
| `translations` | no | per language `title`, `body` and `blocks`; the hub's language is picked, `blocks` absent there means the raise's own |
| `blocks` | no | what the expanded notification shows, see "Blocks" |
| `bodyRepeatsContent` | no | `true` when `body` says nothing that `blocks` or `content` do not draw, see "Closed, then opened" |
| `content` | no | a drawing of the addon's own ("A notification's own content"), in place of `blocks` |
| `category` | no | `home`, `media` or `system` |
| `open` | no | where a tap goes: `{ app, target }` or `{ url }` |
| `media` | no | up to 4 `{ artifactId, mediaType }` of the addon's own artifacts, `mediaType` one of `image`, `gif`, `video`, `audio` |
| `priority` | no | 1 to 5, absent = 3 |
| `keepInFront` | no | `{ minutes }`, 1, 2 or 5: until then the other pushes to the same phone arrive quietly, see "A notification kept in front" |
| `notBefore` | no | epoch ms, at most 24 h ahead: held until then |
| `notAfter` | no | epoch ms: not sent later than this, absent = 24 h after it is due |
| `choices` | no | buttons, `{ id, label, icon? }`, on a person's own app alone |
| `subject` | no | `{ ids }`, what it is about: who may see it is asked at every send. Raise through `raiseAboutSubject` |

```ts
async function tellWhatIsOpen(api: NotificationApi, userId: string, day: string) {
  const { results } = await api.notificationSend.raise.mutate({
    occurrenceKey: `open:${day}`,
    recipients: [{ kind: 'user', userId }],
    title: 'Still open',
    body: '',
    blocks: [
      {
        kind: 'list',
        sections: [
          {
            title: 'Doors',
            rows: [
              { title: 'Front door', value: '21:40', tone: 'danger' },
              { title: 'Back door', detail: 'Open since this morning', value: '09:15' },
            ],
          },
          { title: 'Windows', rows: [{ title: 'Attic', value: '18:02', tone: 'warning' }] },
        ],
      },
    ],
  })
  // `failed` was not stored: raise the same key again later. `refused` says why and is final.
  return results.filter((result) => result.status === 'failed').length === 0
}
```

`raise` answers `results`, one per recipient and, for a person, one per device:

- `queued` with a `deliveryId`; `duplicate`, the first words stand;
- `failed`: the hub could not read or write something. Nothing was stored, raise the same key again;
- `refused` with a `reason`, final unless it says when to come back:

| Reason | Why |
| --- | --- |
| `caller-required` | the call does not come from an addon |
| `unknown-target`, `target-disabled`, `no-target` | the target is gone or switched off; the person has no device |
| `too-early`, `too-late` | `notBefore` is more than 24 h ahead; `notAfter` has passed or is before `notBefore` |
| `bad-open`, `bad-choices` | the tap goes nowhere valid; two choices share an id |
| `media-unavailable`, `media-not-yours`, `media-not-readable` | an artifact is gone, belongs to another addon, or the recipient may not read it |
| `rate-limited` | over an allowance below, with `retryAfterMs` |
| `content-refused` | `content` or `blocks` were refused; `contentRefusal` holds `reason` and `detail` (word and place) |
| `content-and-blocks` | both were sent: one message has one drawing |

`cancel({ occurrenceKeys })` takes back up to 100 of the addon's own keys and answers per key
`cancelled`, `already-sent`, `sending`, `not-found` or `failed`. `getSupport()` says what the running
centre knows (`subject`, `blocks`): an older one drops a field it does not know without a word.
`keepContent` is not for addons: only the core notifier may call it, to have the blocks of a group
post kept and served by the centre.

### Blocks

`blocks` is an ordered array of plain data, each with a `kind`. The sender lays out nothing. There
are three kinds: `list`, `figures` and `steps`. A later kind is one schema and one entry in the table of
`schemas/notification-blocks.ts` (how it is drawn, said as text, and said in few lines); no sender and no producer changes.

What is refused, by the word the judge answers (`content-refused` on the addon door, 422 outside):

| Word | Why |
| --- | --- |
| `bad-shape` | a field is missing, unknown, of the wrong type or too long; the place is given |
| `unknown-block` | a `kind` this hub does not draw |
| `too-large` | more was sent than the "as sent" limits below: a bound against abuse, far over what is drawn |

An addon's own `content` can also be answered `interactive-node`, `needs-source`,
`unsupported-node`, `tree-too-large`, `root-box`, `unknown-field-type`, `bad-field`, `reserved-head`
and `bad-ask` ("A notification's own content").

### The `list` block

| Field | Required | What it is |
| --- | --- | --- |
| `kind` | yes | `list` |
| `sections` | yes | 1 or more, with at least one row in all |
| `sections[].title` | no | the heading |
| `sections[].count` | no | beside the heading: a number, or a short text when a number is not the truth ("15+") |
| `sections[].rows` | yes | may be empty: the section is then not drawn |
| `rows[].title` | yes | the row |
| `rows[].detail` | no | a second line |
| `rows[].value` | no | at the end of the row: a time, a percentage, a state |
| `rows[].valueTone` | no | the ink of `value`, one of the tones |
| `rows[].tone` | no | the dot in front: `success`, `warning`, `danger`, `info`, `muted`. `danger` and `warning` rows also come first in the closed text |
| `rows[].color` | no | the dot as `#RRGGBB`, wins over `tone` |
| `rows[].brief` | no | the row in one line of its own, for the closed notification: when title and value alone would not say what happened ("Media not updated: disk full"). It stands alone, no section or value is added |
| `rows[].remark` | no | `true` for a row that is a word about the others ("The state could not be read"): drawn, in no total |
| `rows[].deviceId` | no | the number of the device the row is about. Nothing more is drawn; a person who opens the notification can silence that device, and an administrator can take it out of the rule |

### The `figures` block

One to eight big numbers side by side, each on a tile of its own: up to four on one line, more on
two. They turn no pages. A number the sender could not measure is a figure left out, never a `0`.

| Field | Required | What it is |
| --- | --- | --- |
| `kind` | yes | `figures` |
| `title` | no | a quiet line above them: what they were counted over |
| `figures[].value` | yes | the number as it is read, with its unit ("5", "2 of 3", "3 h 20"); 24 characters are drawn |
| `figures[].label` | yes | what it counts; 60 characters are drawn, on two lines at most |
| `figures[].detail` | no | a line under the label: the number before this one, since when; as long as a label |
| `figures[].tone` | no | the ink of `value`, one of the tones |

As text a figure is "label: value · detail". Closed, figures are said after everything else and add
to no total.

On the Watch four figures are two by two, and more than four are on more lines (`DrawBox.evenColumns`: a tile under
56 points gives up half the columns); the phone keeps its rows. On both a word is never broken in the middle:
the text shrinks first, down to half its size; so does a word in a row that wraps on the Watch. This is in the native app, not in the content: an app
installed before it draws four narrow tiles on the Watch and breaks a longer word there.

### The `steps` block

Things that happened one after the other. They are drawn, said and cut in the order they were sent,
and turn pages as a list does, the title repeated on each.

| Field | Required | What it is |
| --- | --- | --- |
| `kind` | yes | `steps` |
| `title` | no | the heading |
| `steps` | yes | 1 or more |
| `steps[].time` | no | in front, as it is read ("06:42"); 12 characters are drawn |
| `steps[].text` | yes | what happened |
| `steps[].detail` | no | a second line |
| `steps[].value` | no | at the end: how long, how many |
| `steps[].tone`, `steps[].color` | no | the dot, as in a list. With none in the whole block no dot is drawn |
| `more` | no | how many steps the sender left out: added to the closing "…and N more", drawn and said |

### Pages and length

**Pages.** All sections turn pages as one list, and a page that opens inside a section repeats its
heading. A title, a detail or a value that needs more than one line gets up to `NOTIFICATION_TEXT_LINES_MAX`.
A page holds up to `NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE` rows or steps, fewer when tall rows or
several blocks would not fit the height the phone draws. **Length refuses nothing.** What is kept is
`NOTIFICATION_CONTENT_PAGED_MAX_ROWS` rows a list and `NOTIFICATION_CONTENT_MAX_BYTES` of drawing;
past that each block is cut at a whole row and ends with "…and N more", N being every row left out.
Turning a page calls nothing.

### What each destination shows

| Destination | What it shows |
| --- | --- |
| iPhone, iPad, Apple Watch: closed | the closed text below, from the app version that draws it all |
| the same, opened | the blocks, drawn, with pages |
| the app on another platform | title and whole text: it draws no content yet |
| any other notifier | title and the blocks as text of its own, see "The blocks as text" |
| a group | each member as above; a member gets the drawing only when its push has a delivery of its own |
| the notification history | title and whole text |

The whole text is the sender's `body`, or, when that is empty, the blocks said line by line: the
heading, then a row a line, "• title · detail · value". It is cut at a whole line and closed with "…and N more" at
`NOTIFICATION_BLOCKS_TEXT_MAX` characters (`POST_BODY_MAX` for a post to a group; a member of a group has
its own limit). When the drawing cannot be
kept, the push goes with title and whole text.

**The blocks as text** (planning#1614). A message without a body of the sender carries its blocks to the
notifier (`Notification.blocks`), and `prepareNotification` writes them for that destination: one
renderer (`schemas/notification-blocks-text.ts`), the style its descriptor names
(`TargetKindCaps.listStyle`), its limit. No adapter writes a list. A kind whose `format` holds neither
`html` nor `markdown` gets plain text whatever style it names.

| Destination | Style | Limit |
| --- | --- | --- |
| email | the html part a table with inline styles, the text part plain | 100 000 characters a part, ours |
| Telegram | HTML, section titles bold | 4 096 characters, 1 024 as the caption of a file, counted as they read: no tags, an entity is one |
| Discord | Markdown, section titles bold | 2 000 characters |
| WhatsApp | its own bold | 4 096 characters, ours, 1 024 as a caption |
| Pushover | plain | 1 024 characters |
| ntfy | plain | 4 096 bytes |
| Gotify | plain | 4 096 characters, ours |
| Home Assistant app | plain | what the title, picture, link and buttons leave of the 4 096 bytes of a push, less 500 for its service (ours) |
| Zentik | plain | 4 000 characters, a written body too: over it the service refuses the whole message, so the hub cuts and ends with "…". The push carries what fits, the app downloads the rest |
| webhook | plain, and the blocks as data (`blocks`, `blocksRowsLeftOut`) | none |

- **A cut never hides an urgent row behind a harmless one** ([D1264](../decisions/adr-1264-a-destination-that-draws-nothing-gets-the-blocks-as-text-written-for-it-and-a-cut-says-the-urgent-rows-first.md)).
  A list that fits keeps the sender's order, everywhere. One that is cut says its `danger` and `warning`
  rows first, in the order they were sent, each under the title of its section; a title is said again
  where its section goes on. The text for the history and the app follows the same rule.
- **A cut falls between two rows**, and the last line is "…and N more", N being every row left out. The
  line is inside the limit, no tag or marker stays open, and what escaping adds counts. When not even
  one row fits, the first one is said as far as it goes.
- **Every text of a row is escaped, and is one line.** WhatsApp has no escape: `*`, `_`, `~` and the
  backtick become characters that look like them.
- **ntfy with an uploaded file** takes the text in headers. A text that is not one line of ASCII goes there
  as an RFC 2047 word, which ntfy decodes in every header; the 4 096 bytes are those of the text.
- **A title and a link sent inside the text** (Telegram, WhatsApp) are taken off the limit (`blocksLimit`).
- **The sender's own body wins** and is sent as it is; the webhook still gets the data.
- `NOTIFICATION_BLOCKS_CARRIED_MAX` bounds the blocks a message carries: past it rows are dropped, the
  urgent ones last of all, and still counted in N.

**The icon.** A post to a group carries the group's face. A raise carries the raising app's icon and
name (`apps.faceOf`, `raise/raised-face.ts`), except inside a group, whose own face wins. A face that is
missing or does not arrive in 500 ms is left out and the notification goes.

### Closed, then opened

**Closed**: what a phone shows before anybody opens it. The hub makes it (`notificationBlocksClosed`,
`closedNotificationText`), so a change of the rule needs no app update:

- **Title**: the sender's title and the true total, "Open doors · 4". No total when it is 1, when a
  `count` is a text ("15+") and so nobody knows it, or when the title already holds a number.
- **Body**: at most four lines of the screen. The first three rows, one a line (two when the only
  `danger` row has a long `brief`, which takes a second line), then "and 2 more" ("and more" when the total is not
  known). With four rows in all, all four. Never more than `NOTIFICATION_CLOSED_LINES` lines, never
  cut in the middle of a word.
- **A line**: "09:00 Dentist" when the value is a time, else "Calendar 1.4.0 → 1.5.0". A row of a
  later section starts with that section's title. A `brief` is said as it is.
- `danger` rows come first, then `warning`; the drawn list keeps its order. A `remark` comes last.
- **The sender's own text wins.** With a non-empty `body` neither title nor body is touched, unless
  the raise says `bodyRepeatsContent`.

**Opened**: the title, the body and the drawing. A body that only repeats the drawing would show the
same rows twice, so the push says `rep: 1` beside `content` and the app leaves the body out while the
drawing is on the screen; when the drawing cannot be fetched or read, the body comes back. The hub
sets `rep` in one place (`push-payload.ts`), for a message that has closed lines and for no other.

**A drawing that is not whole hides nothing.** The closed lines and `rep` are sent only when the phone
shows every row and every word of the drawing. `judgeNotificationBlocks` answers that as `whole`: false
when rows were left out (past 200, or past the bytes), when a text is longer than what is drawn of it,
and when it needs more than four lines on the narrowest phone at the largest ordinary text size
(`notification-text-lines.ts`, measured on the renderer of iPhone 0.1.222). The message then goes with
its whole text, closed and opened, and with the drawing under it.

| The body | Closed | Opened |
| --- | --- | --- |
| the same, with a drawing that is not whole | the body | the body and the drawing |
| empty, or `bodyRepeatsContent`; the hub's own list | the closed lines | the drawing |
| words of the sender, an operator's text or the AI's | the body | the body and the drawing |
| an operator's text that holds the list (`{{list}}` among other words) | the body | the body, with no drawing |
| the same, when the drawing says more (why the alarm skips a device) | the body | the body and the drawing |

The last three rows are told apart for the centre's own messages in `body-over-content.ts`. A new
message of the hub that draws something must be listed in
`scripts/__tests__/notification-body-not-repeated.spec.ts`, which sends every one of them and is red
when the body says rows of the drawing and the push does not say so.

A message that became a list kept its former sentence as `formerBodyKey` (`systemBodyKey`): words an
operator gave that sentence are still used, until he words the list.

**Which app gets the closed lines** (`push/closed-notification.ts`, by the version the device
registered): the iPhone app from 0.1.222, the first that turns the pages of a list. The drawing
itself is there since 0.1.214, but with its first page alone, so an app before 0.1.222, one whose
version is not known and every other platform get the whole text.

**How long they are kept.** The centre keeps the drawings of its own messages and those of group posts
under bounds of their own (`CONTENT_SET_MAX`, `CONTENT_SET_POSTS_MAX`; `DELIVERY_INDEX_MAX`,
`DELIVERY_INDEX_POSTS_MAX`): posts, which come from outside, never push out an alarm or an agenda.

### Limits

Read from the constants by the spec. The two allowances of the addon door count rows, not calls.

| Constant | Value | What it bounds |
| --- | --- | --- |
| `POST_TITLE_MAX` | 120 | characters of a post's title |
| `POST_BODY_MAX` | 1 000 | characters of a post's body, and of its blocks said as text in the history of posts |
| `GROUP_SEND_BURST` | 5 | posts one group takes in a row |
| `GROUP_SEND_REFILL_MS` | 6 000 | ms until the group takes one more |
| `SENDER_SEND_BURST` | 20 | posts one sender makes in a row, over every group |
| `SENDER_SEND_REFILL_MS` | 3 000 | ms until the sender may post one more |
| `PUBLIC_PLANE_FAILURE_RATE.max` | 60 | failed requests a minute from one address before 429 |
| `RAISE_WINDOW_MS` | 600 000 | ms of the two windows below |
| `RAISE_ADDON_WINDOW_MAX` | 30 | notifications of one addon leaving in a window |
| `RAISE_TARGET_WINDOW_MAX` | 10 | the same, to one target |
| `RAISE_TARGET_DAY_MAX` | 60 | notifications of one addon due at one target in 24 h |
| `RAISE_PENDING_MAX` | 200 | notifications of one addon waiting at once |
| `RAISE_PENDING_CONTENT_MAX_BYTES` | 4 194 304 | bytes of drawing and of blocks in them |
| `NOTIFICATION_RAISE_MAX_CHOICES` | 3 | buttons |
| `NOTIFICATION_RAISE_MAX_SUBJECT_IDS` | 50 | ids of a `subject` |
| `NOTIFICATION_MAX_BLOCKS` | 4 | blocks in one notification |
| `NOTIFICATION_LIST_MAX_ROWS` | 5 000 | rows, and sections, a list may be sent with |
| `NOTIFICATION_LIST_MAX_SENT_TEXT` | 2 000 | characters of any text of a list as sent |
| `NOTIFICATION_LIST_MAX_TEXT` | 240 | characters drawn of a title or a detail |
| `NOTIFICATION_TEXT_LINES_MAX` | 4 | lines the phone gives a drawn text |
| `NOTIFICATION_LIST_MAX_VALUE` | 40 | characters drawn of a value |
| `NOTIFICATION_BLOCKS_SENT_LIMITS.characters` | 524 288 | characters of all blocks as sent |
| `NOTIFICATION_BLOCKS_SENT_LIMITS.values` | 65 536 | values in all blocks as sent |
| `NOTIFICATION_CONTENT_PAGED_MAX_ROWS` | 200 | rows drawn of one list |
| `NOTIFICATION_CONTENT_MAX_BYTES` | 65 536 | bytes of the whole drawing |
| `NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE` | 6 | rows of one page |
| `NOTIFICATION_BLOCKS_TEXT_MAX` | 2 000 | characters of blocks said as text in the history and in the app |
| `NOTIFICATION_BLOCKS_CARRIED_MAX` | 100 000 | bytes, as JSON, of the blocks a message carries to a notifier, section titles included |
| `NOTIFICATION_CLOSED_LINES` | 4 | lines of the closed text |
| `NOTIFICATION_CLOSED_LINE_MAX` | 36 | characters of one of them; few rows run on into the free lines, and the only `danger` row, when it has a `brief`, takes a second line in place of a row after it |
| `CONTENT_SET_POSTS_MAX` | 100 | drawings of group posts kept, apart from the centre's 500 |
| `DELIVERY_INDEX_POSTS_MAX` | 500 | deliveries of group posts kept, apart from the centre's 2 000 |

### Who uses blocks

Each producer builds blocks from its own facts; none draws. The calendar agenda
(`calendars/digest`), the timelapse, the energy summary ("Device-report rules") and the occupancy changes ("What an occupancy change says and draws"), the state summaries and grouped notifications of the centre, and the update
notifications of addons and servers, one section per node (`update-list.ts`). The
alarm keeps its own `content` ("What an alarm message draws"), which has more than lists in it, and
draws its sections with the same list code. Arming, armed and a refused arm say in their text what
they draw, so they get closed lines like any list; an entry delay and an intrusion say a sentence of
their own and keep it. The media library's "ready" notification draws a tree of its own, with every word of
its text in it, and raises with `bodyRepeatsContent`.

## Who may be told about a subject: `notification-audience` ([D1257](../decisions/adr-1257-an-addon-that-limits-its-subjects-is-asked-who-may-be-told-at-every-send.md), planning#1589)

Some addons hold things not everybody may see (a library with hidden titles and age limits). Such an
addon names `notification-audience` in its manifest, and from then on every notification of its own
is judged by it at the send, person by person (`audience/`).

| Question | Answer |
| --- | --- |
| Which rows | a raise of that addon (`subject.ids`, 1 to 50, frozen as `payload.raise.subjectIds`), and a rule's delivery of one of its events (`emitAddonEvent(bus, kind, payload, { ids })`, at most 500, frozen as `systemEvent.subjectIds`); a grouped summary carries the ids of every event in it (`concerns`) |
| Who is asked | the addon the hub recorded: the raise's caller stamp, the event's stamped source |
| What | one `whoMaySee({ ids, userIds })` per row and attempt with every person of the hub, 5 s at most (`NcAudienceGate`) |
| Where | `NcDispatcher.deliver`, before the snooze gate and before anything is built: a refused person gets no push, no snooze count, no stored file, no inbox row |
| A group | member by member; only the allowed ones are named to the group (`metadata.retryMembers`, on the first pass too); the others (`metadata.barredMembers`) are reported as skipped, `subject-not-allowed`, and count as not delivered for a fallback member |
| A target nobody owns | sent only when EVERY person may see the subject; an unowned group member the same |
| No, an unknown id, no ids | final: the row, and the rows folded into it, become tombstones |
| No answer | nobody now; asked again with the outbox's backoff, erased when the attempts run out |
| Addon that does not name the cap | as before, nothing is asked. With ids and no provider: no answer |
| The rule tester's sample event | carries no ids and is about nothing real: sent |

"Names the cap" is read from the roster of what is INSTALLED (`NcRaiseAddonState.asksAudience`), so
an addon that is restarting is still asked. A read is waited for 1.5 s, then the last roster serves.
With none ever read, a row that states no subject is sent and logged (`notification sent unchecked`):
an addon that limits its things states the ids each time, every other one must not lose its
notifications. A row that states a subject never depends on the roster.

**Old and new together.** A centre older than this check drops `subject` without a word and sends to
everybody. So raise through `raiseAboutSubject(ctx.api.notificationSend, input)`: it asks
`notification-send.getSupport` first and answers `failed` (raise again later) when the centre does
not honour the field. Events have no such door: with an old `addon-post-analysis`, a rule on an
addon's event reaches all its targets.

**The cooldown is the rule's.** It is taken when the event matches, before anybody is judged, and all
the targets of the rule share it. After a title a person may not see, one they may see that comes
within the cooldown is not announced to them. A rule on such events should have no cooldown.

The allowed people are frozen on the row (`payload.audience`), and every reader of its words goes
through `audience/concerns.ts`: the inbox and `nc.listHistory` show it only to them, administrators
included. `getHistory` is given no reader, so it shows such a row without title, text and files.
Each refusal is one log line with the rule, the reason and how many people, never a title.

## The rules of the apps: `notification-source` and `app-rules` ([D1244](../decisions/adr-1244-an-addon-offers-its-notification-rules-through-one-capability-and-people-reach-them-through-one-door.md), planning#1504)

Which addon does what, and who may see a rule: [addon-rules.md](addon-rules.md). The centre only
delivers what such a rule raises.

- **Admin UI.** The Rules page has ONE family `source`, the area "Apps" (`use-source-rules.tsx`):
  list, switch, delete and editor for every kind of every addon, with no code per addon. The
  editor (`NotificationSourceRuleEditor.tsx`) draws the kind's form with the schema form. Target
  choices come from `app-rules.listSources`; `null` there means "could not be read" and keeps what
  is chosen. A field type the form does not know is named as not supported and left out of the
  save, so the stored value stays. An app that did not answer is named above the list, never "no
  rules", and so is one that answered in part, with the ids it could not read.
  A rule that is on and has no destination says so next to its name: nothing is sent.
  So does one whose every destination is switched off or gone, once that is known (`knownTargets`,
  [addon-rules.md](addon-rules.md)).
  "Last sent" is the rule's `lastSentAt`. A save answered `conflict` keeps the person's changes over the new version.
- **Not offered on these rules:** a field for tags or per-target settings. A device report made
  earlier keeps both: the list shows and filters its tags, and its line says how many targets have
  settings of their own.
- **An addon may be this one.** The centre offers its device reports through the same capability
  (`notification-center/rule-source/`), registered by `pipeline-analytics`.
- **An app may draw its own page** over the same methods.
- **MCP.** The rule list tool answers them as kind `app`.

### A message at a set time: the timed-summary engine ([D1291](../decisions/adr-1291-one-engine-sends-every-timed-summary-once-per-window-and-target.md), planning#1661)

"One message per window, tried again, never twice" is one engine, `TimedSummaryEngine` in
`@dominevo/types`. An addon gives it the rules and the content; when a window is due, the ledger per
target, the retries and the reason nothing was sent are the engine's. The calendar digest and
the release notifications of Media run on it. The device reports, the state summary and the old calendar events of the centre still have
their own producer. How to add one: [timed-summaries.md](timed-summaries.md).

### The calendar digests moved to the calendars (planning#1452)

For ONE release the centre still holds the old rows, only to hand them over
(`calendar-events-handover.ts`): freeze the rule with what was already sent, ask
`calendar-digest-adoption.adopt`, mark it moved. A frozen rule is sent by nobody here until an
ANSWER comes; no answer is asked again, and a rule already taken answers `already`. So neither a
crash nor either order of update repeats a window, and a window that closes meanwhile is sent by
whoever holds the rule, within 36 hours.

- A rule the calendars cannot carry whole (own text, tags, settings of a single target, a schedule
  by season or holiday, hub-wide wording for digests, too many targets, an owner who is gone) stays
  here, is still sent from here, and is listed in the admin UI with the reason. It can be deleted,
  not edited.
- What is sent from here follows the calendars' owner rule (`calendarAccessOf`): nothing goes out
  for an owner who is deleted, disabled or may no longer see the calendars. The rule is kept and the
  window is closed, with one line in the log. While the users cannot be read, the window stays owed.
- `nc.listCalendarEventsRules` and `nc.deleteCalendarEventsRule` remain for those rows; there is
  no way to create one here. The old rows, the producer, these actions and
  `calendar-digest-adoption` are deleted together one release later.
- A digest is never sent empty because a calendar could not be read: the calendars builtin tries
  again for ten minutes, then sends what it could read and logs what is missing; with nothing read
  it goes on trying.
- A destination whose addon is installed and not running gets its digest when the addon runs again,
  until a newer digest is due or 36 hours have passed; then the log names who missed it and why. The
  other destinations are not made to wait and get it once. The mute of the calendar reminders stops
  no digest.

### Media: "Ready to watch" (planning#1597)

`packages/addon-media-library/src/notifications/`. Two kinds, because a level belongs to a kind:
`ready` (one per person) and `ready-everyone` (administrators). Both name all followed titles or
chosen ones; no recipient means nothing is sent.

- **One raise per target, about one title.** The occurrence key is `ready:v1:<random id of the
  occurrence>`, fixed when its first file is written down: the centre logs keys, and a TMDB id or a
  hash of one names the title. A retry keeps the key whatever is still in the library, and the answer
  to a choice finds the series by it. An occurrence is made of parts, the film, or a season and
  episode, and not of rules or files: a person reached by their own rule and by one for everyone gets
  one notification, and a better file, or the same film in two sources, is told once. What was told is
  remembered for three years (`ready-announced`, one small row per part); the occurrence with its
  posters goes after 30 days. A file that was away before anybody was told is new when it returns. When
  some targets were told and others are owed, the occurrence stays owed for its day under the same key:
  a file that returns in it is told to the others only, and after it to nobody.
- **A new file is written down before its item is stored** (`ready-arrivals`): the scan names it in
  `onFilesExpected`, and looks at it only when it is done measuring, so a restart in between loses
  nothing. Whether its title is followed is asked by the send pass, again for a day if a read fails
  or while TMDB has not matched the title.
  The merge window counts from when the file appeared.
- **A new file of what the library already held is not news** (`held-parts.ts`): decided per scan, from
  the rows it read, before the items are stored. Any connected source counts, also
  one that failed this time; same title means same TMDB id, or
  same name and year when one of the two has no id. If the older file is still waiting to be told, the
  new one takes its place. The first scan of a source, or of an added folder, is an import and tells
  nothing. The event `media-library/ready` is still
  emitted for another file of a held title.
- **A window and what is owed are stored too** (`ready-occurrences`). What is owed is tried again for a
  day; then the log names it.
- **The log names an occurrence by its random id** (`occurrenceId`), and a new file that has none yet by
  its kind only: a library id can be a hash of the title, so a guessed title could be confirmed.
- **Everybody who gets one may use Media now**: the owner of the rule and the owner of each target,
  whoever wrote the rule. "Not known" is asked again, never taken for yes.
- **A rule takes only titles its person may see**, as its form offers them; one already in the rule may
  stay. Outside the addon a title in a rule is a keyed digest (`title-tokens.ts`; the key is in the
  keychain), because `listRules` does not say who reads. The form, which is made for one person,
  names the titles they may see and lists the others the rule holds as "a title you cannot see, or
  that is no longer followed", so a save brings them back.
- **`subject`** names the film, or the series and at most 49 episodes; only those are in the text.
  The raise goes through `raiseAboutSubject`, so with a notification centre that does not check who
  may see it nothing leaves: it stays owed like any other failure, for a day, and is told when the
  centre is updated.
- **The poster** is an artifact of the media library (`/addon/artifacts/a/<id>`): one body readable by
  the owners of the targets who may use Media and see the title (`audienceOf`, the rule the centre asks
  too), and a second one for any signed-in person only when a target belongs to nobody and everybody
  may use Media and see it. A disabled account cannot sign in, and counts there only for what is hidden
  from it.
  When who may see it cannot be read, there is no picture.
  The hub's store judges a reader by that list alone, so the addon judges every poster again for as
  long as it exists (`judgePosters`): at the start, within 15 seconds of a changed age limit or hidden
  title, and every 10 minutes, which is when a lost permission or a disabled or removed account is seen.
  When a reader may not see the title any more the picture is taken back from all its readers. A failed read takes nothing back and is asked again after 2 minutes.
  It is released 7 days after the send. Without a poster the notification goes all the same.
- **"Stop for this series"** adds the series to `exceptTitles` of the rule of the person who tapped.
  That list also counts for the rules for everyone, and while the person's own rule is off. The hub
  sends the button only to a person's own app, never to a shared target.
- **An older rule on the event `media-library/ready`** is not moved: it is replaced by hand. The event
  is still emitted, so a person who has both gets two.

### Media: "Tomorrow's releases" and "Releases of the week" (planning#1661)

`packages/addon-media-library/src/notifications/releases/`. Two kinds, `releases-tomorrow` and
`releases-week`: one rule per person, administrators included, no rule for the house, off until the
person switches it on; an administrator is given it once (below). The form is the shared one, a `schedule` field in `times` mode and the phones.
The default is every day at 19:00, and Sunday at 19:00. No phone chosen means nothing is sent.

- **What is in it is what the Media calendar shows that person.** The follow list is the household's, so
  there is no list per person: the titles are cut by the person's own age limit and hidden titles, and
  by the "never tell me about" list of their "Ready to watch" rule. A title left out is not counted.
  `FollowService.heldCalendar` is the one read, for the calendar and for the messages: once a pass, then
  cut per person. Its days are those of `calendar-day.ts`, in the hub's time zone.
- **A followed movie is out from its home release** (`homeDate`: digital or disc), the first in the
  household's country, else the first in any. The country is the "Where to watch" region, and without one
  the region of the server's language (`householdCountryOf`); there is no setting of its own. The day in
  cinemas (`cinemaDate`) is kept apart: the calendar and these two messages show it by its name, "Movie, in
  cinemas", and it makes the movie neither out, nor wanted, nor missing. One day for both is told once, as
  out. TMDB's own single date is the first of any kind, so it is read as the cinema's, and not at all when
  TMDB lists the movie only for television or at home.
- **A movie followed before the two dates were told apart has neither** until TMDB is read again, at the
  first sweep after the start: which of the two its one date was is not known. Until then it is in no
  list, and nothing is said of it. The old date is not kept as "not confirmed": it was the earliest home
  date of any country or, without one, TMDB's own, and nothing stored says which. A movie TMDB does not
  answer is asked every hour for a day, then once a day, with one warning until it is read again.
- **A home date may be learned after it has passed** (`home-learned.ts`). Such a movie counts from the day it
  was LEARNED (`homeLearnedAt`), so "Out but still missing" names it once its days have gone by from
  there, and "New season or new date" says "out since". The first answer after the follow, or after the update, is
  a baseline and not news: only a movie that came out between the first question (`homeAskedAt`) and a late
  first answer counts as learned late.
- **One message per window.** The day after the send, or the seven days after it. Episodes of one title
  on one day are one line. Nothing comes out: no message, and the log says so. A calendar that cannot
  be read is not an empty one: the window stays owed and is tried again.
- **"Tomorrow" ends at midnight.** A message still owed when its day begins is dropped, with a log
  line. A late week leaves out the days that are over. A date that moves after the send is not told
  again; until the send, every try reads the calendar as it is.
- **Switched on, moved to another time, or given its first phone, a rule starts from then**
  (`readySince`): it does not make up for an hour that had already passed.
- **`subject`** names each title by its follow (`follow:<kind>:<tmdb id>:<follow id>`), because most of
  them are not in the library yet. `audience-provider.ts` answers for these ids too, by the rule the
  calendar is cut by, so the centre judges the titles again at the send.
- **A poster** only when the message is about one title that is in the library. It waits 15 seconds at
  most and the message goes without it. Its one reader is the owner of the rule; it is taken back after
  7 days, or when they may not see the title any more.
- **A tap opens Media at its home.** The app has no route to a day of its calendar.

### Media: a followed movie collection (planning#1679)

`packages/addon-media-library/src/collection-*.ts`. A collection is TMDB's, and the household's like every
follow. Its movies are ordinary follows (D1302), so the calendar, the lists and all the kinds here work on
them as on any other.

- **Following it follows every movie of it that has no file and is not followed yet**, and later each one
  that joins. The follows, their marks and the collection are one transaction.
- **A movie stopped while a followed collection has it stays stopped** in every collection that has it, also
  in one that is followed later (`media-library:stopped-movies`): it reads "Not followed" and is not counted
  as missing. Following the movie itself brings it back. One stopped while no followed collection had it, or
  that went with a whole collection, is followed again with the next collection. When the collections cannot
  be read the stop is refused, with a log line, and the movie stays followed.
- **The list is read once a day**, on the backlog lane. An error, no token or an empty list changes nothing:
  it is logged once, asked again every hour, and the page says of which day the list is. A movie that left,
  or a collection TMDB does not know any more, is believed after a second answer at least 50 minutes later;
  its follows stay, and the page says so.
- **Unfollowing it removes only the follows that are there because of it**: not one that another followed
  collection follows too, whichever is stopped first, and not one a person followed, before or after.
- **A movie TMDB does not have is asked for once a day**, not at every look. It reads "not known".
- **An age limit is judged for each movie**, and the counts are made after it. A movie without a file whose
  rating was not read yet is not shown to a person with a limit, and the search answers them no collection.

### Media: "New season or new date" and "Not watched yet" (planning#1661)

Two more kinds of the same folder, stored, sent and judged like the two above: `release-news`, every day
at 19:00, and `unwatched-reminder`, Friday at 19:00 with `idleDays` (7, 14 or 30, default 14). What each
kind says is `release-content.ts`.

- **News is what changed in the dates TMDB gives**: a season nobody knew of, a first date, a date that
  moved. `release-watch.ts` compares every followed title once after each daily refresh, whoever has a
  rule, and keeps the dates and 14 days of changes in one row per title (`release-dates`). A title seen
  for the first time, or followed again, is only written down.
- **The two dates of a movie are two dates here too**, and a line about the cinema says so. A row of
  `release-dates` that was kept while a movie had one date is replaced and compared with nothing.
- **A refresh that failed changes nothing**, because the catalogue it would replace is kept. A date that
  is missing from one answer is told only when the next answer has none either.
- **Not news**: a day that is already past, a season before the first one wanted, a special, and the
  first date of an episode in a season that already opened, which every running series gets weekly. A
  season that moved says it for its episodes; episodes that moved on their own are one line.
- **Each phone gets what changed since it was last told** (`newsUntil`, one time per phone in the rule). It
  starts when the phone is chosen or the rule is switched on, and moves only when that phone took a
  message, not when a window closes: a phone that failed for days, or an evening the hub was off, is made
  up at the next send, for as long as the changes are kept. A phone with nothing new gets nothing.
  Every try of one window tells what was known at its first try: that one may have arrived without an
  answer, so what is newer waits for the next window.
- **A line that cannot be written is left out**, with a log line, and blocks no other.
- **A movie that joined a followed collection is news too** (`CollectionService.joined`): one line per
  collection, however many joined, before the lines about dates. One movie is named with its day at home, or
  in cinemas; when TMDB was not read for it yet the line says no date, not "without a date". The movies
  that were there when the collection was followed did not join it, and neither did one that has a file or
  that somebody stopped. A person with an age limit is told only of a movie whose rating was read and
  passes: a collection with none left is not named. This holds for every message here and for every
  recipient (`tellingRule`), also when that person is shown the titles without a rating. When the collections cannot be read the message stays
  owed.
- **Several changes of one date are one**: the first `from` against the last `to`. A date that came back as
  it was is no news, also after two answers without it; the changes of one date leave the store together,
  14 days after the last. When the comparison fails, the message stays owed.
- **"Not watched yet" reads one person's own progress** (`waiting-titles.ts`): a title they started, or one
  that is followed, with something ready after the place they stopped. It waits since the later of the
  last time they watched it, on the hub's clock, and the date of the file; a file dated later than now
  has no date. The copies of a title count as one.
- **Five titles at most, each once in 30 days** (`release-reminded`), noted only once a phone took the
  message. Left out: a title taken out of "Continue watching" and not watched since, and "never tell me
  about".
- **Only to the phones the person chose**, shared ones that belong to nobody included, and never to the
  phone of another person, also when an administrator names it. A phone that is missing from the read made
  just before the send is owed, not taken for a shared one.
- **What the library does not know.** TMDB is read by episode, so a season announced without any is not
  seen. When a file arrived is not stored: a title that a source listed long before its file counts from
  the file's own date, which may be older than its arrival.

### Media: "Out but still missing" and "Library problems" (planning#1661)

Two kinds of the same folder that only an administrator may have: `releases-missing`, with `missingDays`
(1, 3 or 7, default 3), and `library-problems`, with `freePercent` (5, 10 or 20, default 10). Both are a
personal rule, every day at 19:00, to the phones the person chose; an administrator is given it once
(below).

- **"Administrator" is asked every time, never stored** (`isAdminKind`, `isAdministrator`). When the kinds
  are listed: nobody else is offered them. At a save and when a rule is switched on: refused,
  `admins-only`. When the message is made, and again right before each phone. Another person's phone is
  sent to only if that person is an administrator too; a shared phone is allowed.
- **A person who is no longer an administrator keeps the rule**, still listed for them: its summary says
  that it sends nothing and why, and it can be switched off or deleted.
- **When the accounts cannot be read** the lists still answer, without the two kinds nobody saved. A rule can
  be switched off, not on.
- **Missing is a followed title that is out since N days and has no file in any copy**
  (`HeldCalendar.missing`), a movie at home and not in cinemas, cut by the owner's hidden titles and "never tell me about". Each release is
  told once per phone, by its day (`newsUntil`): what was already out for N days when the rule was
  switched on is not told. A phone with nothing to tell moves forward too, so an old title followed today
  is not announced; one that failed keeps its place and is made up for, up to 30 days back. A series the
  library numbers another way is left out, because what it lacks is not known.
- **While a folder of titles cannot be read, no title is called missing** (`LibraryHealth.titlesBlock`): the
  hub cannot tell which ones were in it. Only the folders the scan walks for series and movies count. The
  app of a source names its own files, and a videos folder holds no title: those two are "Library problems"
  only. It is tried again every hour, and no phone moves forward, so nothing is lost.
- **The phones of the rule are told that it cannot be checked, and which folder or source is the cause**: after two
  looks 5 minutes apart, at most once in 7 days per phone (`problemsTold`, key `check`). The summary of the
  rule says it too, as of its last look (`missingLook`). One evening says the line or the list, never both:
  a later try may answer for a message that arrived. What is missing is told the evening after the folder is back.
- **A folder that is back is not known until a scan has read it**: a scan while it was away took its titles
  out of the library. A scan is asked for at once, and only one that began later and read every folder
  counts (`ScanReport.folders`). When that takes 6 hours, the line says so. A videos folder, and a folder
  inside one of the library that made the last scan fail, ask for a scan the same way.
- **After a scan that could not read every folder, no title is called missing either**, until one does
  (`lastScan` in the kept state). One folder, or subfolder, that cannot be read makes the scan drop all it
  found, also in the others, so a new file is on the disk and not in the library. The line names the folder
  the scan could not read, a videos folder too.
- **Nor after a scan that a source did not answer** (`ScanReading.unread`): the app of the series or of the
  movies refused, or answered nothing while the library holds its titles, or a metadata provider failed for
  a title that has no TMDB id yet, whose file is then not known as that of the followed title. Only a source
  that is on counts, and the line names it.
- **What one scan could not read blocks at once and is told later**: only when the next scan could not read
  the same (`isScanHiccup`, `lastScan.isRepeated`). A scan a returning folder asked for does not count as
  the next one. Where no timer rescans, a look asks for another scan 6 hours after one that did not read
  everything, so the block ends or is told there too.
- **The library is looked at when the message is due**, not watched (`library-health.ts`): the two sources
  that are on, each folder they and the folder list name, and the room on each disk. Room that could not
  be measured is logged and is never "full".
- **An empty folder is a problem only when it may be on another disk than when something was last seen in
  it**, kept per folder in the addon state, taken after every scan and at every look. A folder emptied on
  its own disk (the same device number, a size within 5%) is no problem. What this does not see: a disk
  that was already away the first time the folder was looked at.
  - The size is clearly another one (`gone`): the disk is away. Told every week, and no title is called
    missing for as long as it lasts.
  - Only the number changed, or a size is not known (`empty`): it may have been emptied on purpose, because
    a number may change at a restart. Told once per phone, and after 6 days it no longer keeps "missing"
    from being told.
- **Folders are looked at one by one, those of the titles first.** One that does not answer in 15 seconds
  counts as unreadable, and while it hangs no other of its group (titles, or the rest) is looked at, because
  each holds a thread of the process: those are "not known", which is not a problem and not a solution.
- **A source or a folder is told only when the same one failed in two looks 5 minutes apart**, so a
  restart is not a problem. A disk is told at once. What the first message says is kept with its window
  (`problemsLook`): a later try adds nothing, and leaves out what is over.
- **The same problem is told to a phone again after 7 days** (`problemsTold`), a new one the same evening. One
  that a look found over, and that comes back, is a new one. A disk is over only 2 points above the limit.
  The message names no title, so it carries no `subject`.

### Media: a season announced, and its date (planning#1784)

Two kinds of the same folder, `season-announced` and `season-dated`, every day at 19:00, each switched
on its own. The series card of an announced season carries the switch of the second.

- **An announced season is one the source lists with no dated episode**, numbered after every dated one
  (`announced-seasons.ts`). It is kept on the follow (`announced`, each with when it appeared) and
  refreshed with the daily catalogue. A series that ended shows it too.
- **A known one leaves** when it becomes real (a file in the library, or dated episodes the page lists),
  when a later season has aired or has dated episodes, when the numbering of the series flips (no date
  is carried across), in another numbering 60 days after its own day, or when the source that listed it
  has answered without it on two different days. A failed read takes nothing away. One that returns
  keeps when it was first seen, and is not announced again.
- **A series the library numbers another way** is read from TheTVDB or TVmaze, the first that lists every
  file of the library. Its seasons are announced after every one that aired, each with the day of its
  first episode, and the catalogue's dates are never used for them (`numberedElsewhere`). TheTVDB is
  asked for its episodes only, so a season it lists no episode of is not seen there.
- **`season-dated` also tells a moved or withdrawn day** while it is the season's own (no episode has
  one, so the news cannot know it). A withdrawal needs a second read.
- **Each is said once** (`season-news.ts`). `release-dates` remembers every season seen, also when the
  source stops listing it. The first read of the seasons of a title writes them down and says nothing.
- **The news leave out only the line that says the same** as one of these two (`toldBySeasonKinds`): the
  season is announced, or has that date. A later move or loss of the date is told.
- **Switching a notice on, or adding a phone, sends nothing old** (`newsUntil` starts then).
- **One message per phone and window.** One season names it in the title; more are counted, one line each.

### Media: what an administrator starts with (planning#1680)

The release kinds above are given to every administrator, on, at their usual time, to their own
phones with the app ([D1300](../decisions/adr-1300-a-notification-that-is-on-by-default-is-given-once-as-a-saved-choice.md)).
`release-seed.ts` looks at the start and every 5 minutes. "Ready to watch" is not one of them.

- **It is a saved rule, written once per person and kind**, never a default at the send: a rule without a
  phone still sends nothing. `release-seeded` keeps one mark per person and kind, which stays when the
  rule is deleted and goes only with the person.
- **A choice that was made stays**: a kind with a stored rule, off included, is marked `chosen` and left as
  it is, and so is one whose rule is deleted from this version on. A rule deleted EARLIER left no mark:
  nothing tells it from one never saved, so that kind is given, once. It is judged per kind: the kinds the
  same person never saved are given.
- **"Own phone"** is a `dominevo-app` target that belongs to the person and is on, the rule the centre
  resolves a person by. Without one nothing is written and no mark is left: the kinds are given when the
  first phone appears. A second phone, or a new one, is added by hand.
- **Who becomes an administrator later** is given them then, once, whatever happens to the role after. Who
  loses the role keeps the four kinds anybody may have; the other two send nothing and say why.
- **What cannot be read is neither "no phone" nor "no choice"**: people, targets or marks that do not
  answer end the look, and a stored rule that cannot be read is not written over. An addon that holds
  phones (it offers `personal-device-app`) and is down ends the look too, and the log names it, once;
  one that only sends elsewhere keeps nobody waiting. The app's targets leave
  out, without a word, a phone they could not read, so the phones must be the same in two looks.
- **The first message tells nothing old.** `newsUntil` and `readySince` start at the moment it is given, as
  for a rule switched on by hand. A given reminder also has `remindFrom`: a title that had already waited
  long enough by then is not named. Switched off and on by hand, it names them. Library problems start from
  `problemsKnown`, the problems there at that moment: they stay visible in the app and are told only if they
  are solved and come back. A library that cannot be looked at gives that kind later.
