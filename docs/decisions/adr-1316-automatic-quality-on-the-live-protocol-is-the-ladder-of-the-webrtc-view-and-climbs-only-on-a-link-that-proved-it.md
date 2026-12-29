---
id: D1316
title: Automatic quality on the live protocol is the ladder of the WebRTC view, and climbs only on a link that proved it
status: accepted
date: 2026-12-29
supersedes:
applies-to:
  - packages/addon-pipeline/src/stream-broker/media-session/auto-stream.ts
  - packages/addon-pipeline/src/stream-broker/media-session/link-probe.ts
  - packages/addon-pipeline/src/stream-broker/media-session/delivery-record.ts
  - packages/addon-pipeline/src/stream-broker/media-socket/quality-steps.ts
---

## Context

The WebRTC view has a ladder: low, mid, high, and a bottom step of 360 lines, judged every 2 s by
`AdaptiveController` (D635, D733). Its inputs are packet loss, what the player reports, the receiver's
estimate and a download the app makes. The live protocol (D1292, D1310) has none of these: its
carriers are reliable and in order. A link that is too slow loses nothing there. It makes a queue,
and then the picture stands still.

What it has instead is better: the hub knows, byte by byte, what arrived (D1283). But a small
stream never shows how much more the link would carry.

Alternatives that were rejected:

- **A second controller** made for this transport. Two ladders drift apart, and the one people
  know is tuned on real links.
- **Try the next quality and see**, as the WebRTC view does without evidence. A try that fails is a
  picture that stands still.
- **The page measures**, with a download beside the connection. It would compete with the pictures, and
  the page would have to be believed.
- **Go over to WebRTC when the link is slow.** A failure stays on this protocol.

## Decision

1. **One ladder.** `AutoStream` drives the same `AdaptiveController`, with the same clocks, thresholds and
   back-off. What differs is an option that is absent for WebRTC: the qualities there are, no try, no packet
   size step, and a way out of the bottom step to the lowest quality.
2. **Only the link moves the steps**, by what the connection confirmed. Delivery: of what the camera made, how
   much had arrived half a second later. Loss: pictures left out because the link was behind. A page that is slow
   to confirm, or hidden, makes a stream stand still as on every quality; those pictures count as lost only when
   something sent, or to be sent, had its half second and has not arrived. Else they count neither as made nor as
   lost: no step down, no conversion.
3. **A climb needs proof of 1.5 times the target**, after what the other streams of the connection need.
   WebRTC asks for 1.2 times.
4. **The proof is a probe** (`LinkProbe`): filler that leaves only when nothing else waits. What is on its way
   doubles every round trip, so the queue in front of a picture is one round trip at most, and never over 768 KB. It
   ends when enough is proven, when it does not grow, when 4 MB have arrived, or after 1 s, 2 s on a long path.
   One at a time per connection. After one that was too slow the next waits 15 s, then 30 s, then 60 s: one wait
   for all streams of the connection, and what one stream measured serves the others. The first probe of a stream
   does not wait, nor does the one after an answer about a codec.
5. **The first probe places the stream** on the best quality it proved, at once. Then it is one step at a time.
6. **A change never shows black.** The old quality flows until the new one has a keyframe. A climb whose
   start would keep the link busy for over 400 ms waits for the next keyframe, 30 s at most, and is decoded with
   the parameter sets of the start that was not sent. A source that gives nothing is waited for 15 s, or one GOP as
   measured, 30 s at most. A newer verdict replaces a change that is on its way.
7. **The bottom step is the conversion of the WebRTC view**, by the same request, so viewers of a camera at one
   step share one encoder on both transports. It respects the brake (D1309): a step that would start a
   conversion while detection is slow is refused, the picture stays, and the page is told `detection-busy`,
   and told again when the brake lets go.
8. **A step never wakes a camera**: it is asked for without the intent to play.
9. **The streams of the camera are read at each step**, so one that was given to another quality, or a camera that
   was removed, is seen there.

### What is new on the wire

All of it is additive. A reader skips a kind, a word and a key it does not know.

- `open.view` `{ width, height }`, optional: a view under 240 pixels stays on the lowest quality.
- `opened.auto` and `profile.auto`: `{ step: high|mid|low|smallest, why, codec? }`. `why` is `start`,
  `link-proven`, `link-behind`, `detection-busy` or `codec-unasked`. `reduced` has the word `link-slow`.
- Binary kind 7, filler. The reader answers `skipped`, and the page does nothing with it.
- `accept` `{ stream, yes, no }` from the page: the answer to `codec-unasked`, without a new `open`. It is taken
  when it covers a codec the hub named, once for each; a stream keeps the 64 newest answers of each kind.
- `welcome.features`, optional: words, 32 at most, of 64 characters at most. `auto` is the first. Absent, or not
  readable: a hub without them. A reader leaves out a word it does not know.

The vectors are in `packages/types/src/media-protocol/__tests__`.

## Consequences

- Between 1.2 and 1.5 times what the next quality needs, WebRTC goes up and this protocol does not. On a camera of
  6 Mbit/s that is a link of 8 to 9 Mbit/s: WebRTC shows high, this protocol mid.
- A climb is later than it could be by as long as the next probe waits, one minute at most.
- While a better quality exists, a slow link is filled for a second (two on a long path) after 15 s, 30 s, and then
  every minute, however many streams the connection has, and once more for each stream that opens.
- The streams of the camera are read when a step is opened, and at no other time. A quality the camera got since
  the view opened is known only after the next step that is asked for: a view that stays on the best quality it
  knows does not learn of a better one until it is opened again, or has taken another step.
- A quality in a codec the device does not take is served converted. Only one refused for its H.264 level, while a
  lower stream plays as it is, is left out for as long as the view is open, and another stream given to that quality
  meanwhile does not bring it back. A quality whose codec the device was not asked about is left out until the page
  answers for that codec.
- A device too slow for a quality that its link carries stays on it and keeps standing still: pictures left out
  because of the page move no step (Decision 2). Such a viewer chooses a lower quality by hand.
- While the picture to begin with is still being converted, or waits for the brake, no step is taken.

## Enforcement

`media-session/__tests__/auto-quality-traces.spec.ts` feeds the same links to both transports: on a steady link
as good as WebRTC within two seconds and then no change; on a link that falls and comes back, never lower for longer than
it is higher; on one that goes up and down, at most three more climbs in five minutes, at least 30 s apart. `auto-stream.spec.ts`,
`link-probe.spec.ts` and `quality-steps.spec.ts` have the rest, `what-the-link-cost.spec.ts` what counts as lost,
`step-that-is-cut.spec.ts` a step whose stream has ended, `adaptive-controller-neutral.spec.ts` each option
beside the ladder without it.
