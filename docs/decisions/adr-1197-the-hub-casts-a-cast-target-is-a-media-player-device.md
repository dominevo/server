---
id: D1197
title: The hub casts; a cast target is a media-player device
status: accepted
date: 2026-12-17
supersedes:
applies-to:
  - packages/types/src/capabilities/media-cast.cap.ts
  - packages/types/src/capabilities/media-player.cap.ts
  - packages/addon-media-library/src/cast/cast-provider.ts
  - packages/addon-media-library/src/cast/cast-origin.ts
  - packages/addon-provider-chromecast/src/discovery.ts
---

## Context

Playing a library item on a TV means something must send the file to the
receiver and keep the session alive. The first candidate was a sender in the
phone app (planning#932): the phone would open the cast session itself. That
ties the cast to the phone app's lifetime: the cast dies when the app is
closed, the hub never knows the viewer's progress, and every platform needs its
own sender implementation.

The hub is always on and already reaches the LAN. A TV that speaks CastV2 can
be driven from the hub with no phone involved, and the hub can write the
viewer's progress itself.

The receiver fetches the media over plain HTTP on the LAN. A cast link served
over HTTPS with the hub's private certificate fails: the receiver rejects a
certificate it does not trust. So the link must be LAN HTTP (D859), and a hub
with no LAN HTTP listener cannot cast at all.

## Decision

The hub drives the receiver itself. The CastV2 client lives in
`addon-provider-chromecast`; the `media-cast` capability is implemented by
`addon-media-library`, which owns the sessions and the progress writes.

A cast target is a `DeviceType.MediaPlayer` device that the operator adopts,
and it must declare the accepted-formats feature. The `media-player` capability
gains the cast fields it needs: `playMedia` takes the cast inputs, the cap may
declare an optional `getAcceptedFormats`, and the status carries `contentId`.
No separate renderer capability is added.

The stream link handed to the receiver is an absolute LAN HTTP link, and the
origin is never HTTPS and never a public or custom origin. If no LAN HTTP origin
exists, the cast is refused with `no-lan-origin`.

## Rejected alternatives

- **A phone-side sender SDK (planning#932).** The cast ends with the phone app,
  the user gets no progress, and each platform keeps its own implementation.
- **A separate renderer capability.** It would be a second device model for
  what `media-player` already describes.
- **Serving the link over HTTPS with the hub's private certificate.** The
  receiver rejects a certificate it does not trust, so the cast fails to load.
  The link stays LAN HTTP (D859).

## Consequences

- Slice 1b (copy-only remux through an HLS service), slice 2 (transcoding) and
  slice 3 (a DLNA provider on the same `media-cast` capability) build on this
  decision. The viewer "Play on" sheet waits for a mockup.
- A new cast-capable receiver is a provider of `media-cast` and a
  `media-player` device; the library side does not change.
- The hub must keep an HTTP listener on the LAN. Removing it turns every cast
  into a `no-lan-origin` refusal.
- Cast sessions live in memory: a restart of `addon-media-library` ends them
  without writing progress.

## Enforcement

Review only. The cast-origin rule is covered by its unit specs in
`packages/addon-media-library/src/cast/`, but nothing guards the choice of
protocol or the absence of a phone-side sender.
