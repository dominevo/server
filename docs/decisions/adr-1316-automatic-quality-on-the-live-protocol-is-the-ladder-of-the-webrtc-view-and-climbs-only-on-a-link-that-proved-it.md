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
2. **What it is fed** is what the connection confirmed. Delivery: of what the camera made, how much had
   arrived half a second later. Loss: pictures left out because the link was behind. The page is not asked.
3. **A climb needs proof of 1.5 times the target**, after what the other streams of the connection need.
   WebRTC asks for 1.2 times.
4. **The proof is a probe** (`LinkProbe`): filler that leaves only when nothing else waits. What is on its way
   doubles every round trip, so the queue in front of a picture is one round trip at most. It ends when
   enough is proven, or when it does not grow, after 1 s, or 2 s on a long path. One at a time per connection;
   after one that was too slow the next waits 15 s, then up to 60 s.
5. **The first probe places the stream** on the best quality it proved, at once. Then it is one step at a time.
6. **A change never shows black.** The old quality flows until the new one has a keyframe. A climb whose
   start would keep the link busy for over 400 ms waits for the next keyframe. A newer verdict replaces a change
   that is on its way.
7. **The bottom step is the conversion of the WebRTC view**, by the same request, so viewers of a camera at one
   step share one encoder on both transports. It respects the brake (D1309): a step that would start a
   conversion while detection is slow is refused, the picture stays, and the page is told `detection-busy`.
8. **A step never wakes a camera**: it is asked for without the intent to play.

### What is new on the wire

All of it is additive. A reader skips a kind, a word and a key it does not know.

- `open.view` `{ width, height }`, optional: a view under 240 pixels stays on the lowest quality.
- `opened.auto` and `profile.auto`: `{ step: high|mid|low|smallest, why, codec? }`. `why` is `start`,
  `link-proven`, `link-behind`, `detection-busy` or `codec-unasked`. `reduced` has the word `link-slow`.
- Binary kind 7, filler. The reader answers `skipped`, and the page does nothing with it.
- `accept` `{ stream, yes, no }` from the page: the answer to `codec-unasked`, without a new `open`.

The vectors are in `packages/types/src/media-protocol/__tests__`.

## Consequences

- Between 1.2 and 1.5 times what the next quality needs, WebRTC goes up and this protocol does not. On a camera of
  6 Mbit/s that is a link of 8 to 9 Mbit/s: WebRTC shows high, this protocol mid.
- A climb is later than it could be by as long as the next probe waits, one minute at most.
- A probe costs a slow link one second of its speed, each minute at most, while a better quality exists.
- While the picture to begin with is still being converted, or waits for the brake, no step is taken.

## Enforcement

`media-session/__tests__/auto-quality-traces.spec.ts` feeds the same links to both transports: on a steady link
as good as WebRTC within two seconds and then no change; on a link that falls and comes back, never lower for longer than
it is higher; on one that goes up and down, at most three more climbs in five minutes, at least 30 s apart. `auto-stream.spec.ts`,
`link-probe.spec.ts` and `quality-steps.spec.ts` have the rest, `adaptive-controller-neutral.spec.ts` each option
beside the ladder without it.
