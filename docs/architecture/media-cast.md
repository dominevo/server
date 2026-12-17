---
title: Casting library media to a TV — media-cast sessions, the Chromecast provider, the LAN origin rule
covers:
  - packages/addon-provider-chromecast/**
  - packages/addon-media-library/src/cast/**
  - packages/types/src/capabilities/media-cast.cap.ts
last-verified: 2026-12-17
---

# Casting library media to a TV

The hub plays a library item on a TV by driving the receiver itself (CastV2).
The phone is not involved, so the cast survives the phone app closing and the
hub can write the viewer's progress. The decision and its rejected alternatives
are in [D1196](../decisions/adr-1196-the-hub-casts-a-cast-target-is-a-media-player-device.md).

## Who does what

| Part | Where |
| --- | --- |
| `media-cast` capability (the contract) | `packages/types/src/capabilities/media-cast.cap.ts` |
| Sessions, delivery decision, origin, progress writes | `packages/addon-media-library/src/cast/` |
| CastV2 client, mDNS discovery, device adoption | `packages/addon-provider-chromecast/` |
| The cast target device | a `DeviceType.MediaPlayer` device, through the `media-player` capability |

A cast target is a `media-player` device that declares the accepted-formats
feature. `listTargets` returns exactly those devices.

## Flow

1. `listTargets` — media-player devices that declare the accepted-formats feature.
2. `start({ itemId, deviceId, positionMs, audioTrackIndex?, subtitleId?, takeOver? })`.
3. Probe check — `decideCastDelivery` decides whether the receiver can play the
   file directly, or refuses it (see Refusals).
4. Origin — `resolveCastOrigin` picks the LAN HTTP origin (see the origin rule).
5. One `playMedia` call on the receiver, with an absolute signed link
   `<lan http origin>/addon/media-library/link/file/<id>?exp=&sig=` and the
   WebVTT subtitle link when a subtitle was chosen.
6. The session follower reads the device's media-player slice every 2 s. It
   writes the STARTING user's progress at most every 10 s, and once at the end.
   Taken-over and load-failed sessions write nothing. Each write logs
   `media-cast progress written`.

`audioTrackIndex` is the ordinal among the file's audio streams (0 is the
first audio stream), not the container's stream index.

## Origin rule

The receiver fetches the file itself, so the link must be plain HTTP on the LAN
(D859; an HTTPS link with the hub's private certificate is rejected by the
receiver).

1. The `http://` listener origin on the host of the internal address, if one exists.
2. Otherwise any `http://` listener origin that the address book's plausibility
   rule judges LAN, or whose host has a private-address shape when no address
   row names it.
3. Public origins, custom origins and HTTPS origins are never chosen.
4. If none qualifies, the start is refused with `no-lan-origin`.

## Refusals

`CastRefusal` values returned by `start`:

- `unknown-probe` — the file has not been probed.
- `container` — only mp4 and webm play directly.
- `video-codec`, `audio-codec`, `resolution` — the receiver cannot play the stream.
- `busy` — the receiver holds another session or another app, unless `takeOver` is true.
- `not-found` — unknown item, or the device is not a cast target.
- `no-lan-origin` — see the origin rule.

Transcoding and remuxing for the refused formats are later slices (see Next slices).

## Session end reasons

| Reason | When |
| --- | --- |
| `stopped` | the viewer stopped the cast |
| `finished` | the receiver went idle after playing at 90 % or more |
| `taken-over` | another link or another app took the receiver |
| `receiver-gone` | the receiver was off or unreadable for 60 s |
| `link-expired` | the signed link expired |
| `load-failed` | the hub never saw its own link on the receiver within 30 s of start, including when the receiver was off before the load |

Sessions are held in memory. A restart of `addon-media-library` ends them
silently and writes no progress, so no ghost writes are left behind.

## The Chromecast provider

- Discovery uses local-network mDNS `_googlecast._tcp`; groups are dropped.
- Only devices the operator picks are adopted (D356). A discovered receiver is
  not a device until adopted.
- Reconnect backoff starts at 2 s and doubles up to 60 s. A receiver unreachable
  for 60 s is marked off.
- The address is re-resolved from discovery hits when the receiver moves.
- Enable and disable follow the `DeviceEnabled` and `DeviceDisabled` events live.

## Next slices

- **1b** — copy-only remux through an HLS service, for files the receiver cannot
  play as they are and that need no re-encode.
- **2** — transcoding for the rest.
- **3** — a DLNA provider on the same `media-cast` capability.
- The viewer "Play on" sheet follows a mockup; it is not part of this page's scope yet.
