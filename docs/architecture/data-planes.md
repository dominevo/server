---
title: Media and detection data planes
applies-to:
  - packages/addon-pipeline/src/pipeline-runner/index.ts
  - packages/addon-pipeline/src/pipeline-runner/track-frame-park.ts
  - packages/addon-pipeline/src/pipeline-runner/native-crop-tier.ts
  - packages/addon-pipeline/src/pipeline-runner/detail-subtree.ts
  - packages/addon-pipeline/src/stream-broker/battery-wake-on-play.ts
  - packages/addon-pipeline/src/stream-broker/paced-rtp-replay.ts
  - packages/addon-pipeline/src/stream-broker/webrtc/nack-resend-governor.ts
  - packages/addon-pipeline/src/stream-broker/webrtc/pli-resend-policy.ts
  - packages/addon-pipeline/src/stream-broker/live-viewers.ts
  - packages/addon-pipeline/src/stream-broker/media-socket/serve-media-socket.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/detection-brake.ts
  - packages/addon-pipeline/src/stream-broker/rtsp/join-burst-bound.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/dead-decode-backends.ts
  - packages/addon-pipeline/src/stream-broker/stream-broker/lazy-dial-sources.ts
  - packages/addon-pipeline/src/stream-broker/__tests__/webrtc-join-burst-exemption.spec.ts
covers:
  - packages/addon-pipeline/src/pipeline-runner/**
  - packages/addon-pipeline/src/stream-broker/**
  - packages/types/src/audio/**
  - packages/addon-pipeline/src/detection-pipeline/**
last-verified: 2026-11-26
---

# Media and detection data planes

> The authoritative deep dive is
> [`docs/design/decode-path.md`](../design/decode-path.md) — **required reading**
> before touching `session-decode/**`, `pipeline-runner/**`, the decoder addon
> or the stream broker. Detector default decision:
> [`pipeline-frame-model-eval.md`](../benchmarks/pipeline-frame-model-eval.md).

## The one rule

Frame and pixel payloads never cross a process boundary at frame-rate
([D9](../decisions/adr-0009.md)). This is not a performance guideline; ignoring it
OOM'd hub-main and took down a whole node, because on the UDS plane a child↔child
call transits the hub-main parent router, which buffered every frame.

Permitted shapes for the decode→detect hop:

1. **In-process `frameRef`** — the `detection` co-location group
   (`pipeline-runner` + `detection-pipeline` + `motion-wasm`). The decode
   worker publishes a **process-local** `FrameRef`; the executor resolves
   **content-sized** JPEG views from `LocalFrameRegistry`. This is the
   shipped path, and the only one for a co-located executor (its rollback
   env, `DOMINEVO_DISABLE_LOCAL_FRAME_REF`, was removed on 2026-10-06).
2. **Compressed inline** — binary JPEG / RGB `contain` when the executor
   is not in the same process as the registry. A `frameRef` never crosses
   a node or process boundary.

Cross-process media is an event (telemetry) plus an **on-demand fetch of
compressed media by handle**: `pipelineRunner.getNativeCrop`, routed by
`handle.nodeId`. Detection retention is **on-demand** (pixel-free handle
until a detection; JPEG hydrate on late pull). A frame a TRACK will need
later is not fetched later: it is **parked** on the owning node the instant
the hub judges it the track's best (`pipelineRunner.parkTrackFrame`, one JPEG
under `(deviceId, trackId, kind)`, `session-decode/parked-frame-store.ts`,
bounded per camera and per node) and retrieved by that key
([D422](../decisions/adr-0422-a-relevant-frame-is-parked-when-it-becomes-relevant.md)).
A buffered face's source frame (`face-src:` keys, D644, opt-in via
`keepSourceFrames`) is parked the same way but in its OWN partition
(16 MB per node, 4 per camera), so it can never evict a track's keyframe.
The by-handle fetch serves the enrichment horizon only.
`DOMINEVO_CONTINUOUS_RETAIN=1` restores write-on-admit. Post-analysis
resolves media over tRPC ([D18](../decisions/adr-0018.md)). Shared memory
is not a data plane.

**What answers that fetch changed on 2026-08-13, and the rule got stronger.** A
late native crop is normally served from a per-subject **tile** — one padded,
JPEG-encoded native crop cut per surviving detection, in the decode worker that
owns the pixels, at the instant the frame's `FrameResult` arrives — rather than
from a full native raster held on a timer (~60–120 KB against ~24.9 MB at 4K,
and nothing at all on a frame that detected nothing). The frame itself now lives
only from delivery until its result. Below that tier nothing is held: a caller
naming `(deviceId, epochMs)` gets a still **re-decoded from the recording**
(`locateSegment` + `readGopBytes` + one bounded ffmpeg), which is off every
delivery path by construction —
`scripts/check-recorded-still-off-delivery-path.ts` fails the build if the
notification centre or the capture scheduler imports it.

**The tile is per SUBJECT, and until 2026-08-27 that left the FULL-FRAME
consumers with no rung at all.** Containment is strict, so no subject tile can
answer bbox `{0,0,1,1}` — which is what the native `keyFrame`, the detail
plane's `frameJpeg` rung and the display-crop fallback ask for. Measured over
24 h: 23.3% of key-frame captures produced nothing, 95.7% of those because the
worker answered and no longer held the raster (`worker-lease-gone`) at a median
handle age of 367 ms; only 4.3% were an actually recycled handle. A **SCENE
tile** — one JPEG of the whole native frame, cut in the same synchronous read as
the subject tiles, on detection-bearing frames only, under its own
`nativeSceneBudgetMb` (48) so it can never evict a face tile — is what closes
it. The alternative, holding the RASTERS for the same window, is ~498 MB per
camera and ~6 GB at peak: the D9/D18 OOM. Details in
[`decode-path.md`](../design/decode-path.md#the-rungs-that-replaced-the-ttl-2026-08-1314). The wire contract is
unchanged; the source of the pixels is not. Full account in
[`decode-path.md`](../design/decode-path.md#the-rungs-that-replaced-the-ttl-2026-08-1314)
and [`2026-08-13-native-lease-two-tier-redesign.md`](../design/2026-08-13-native-lease-two-tier-redesign.md).

Shared memory is **not** a detection data plane. The legacy shared-poller
path (`useSessionDecode: false`) was **deleted** on 2026-07-16 — the setting
no longer exists in any source file, so session-decode is the only runner
path. There is **no** operator video-selector (`Decoder Backend` / ffmpeg
as a sink picker): runtime decode is always `nodeav`; persisted
`backend@<nodeId>` rows are unread. The broker decodes nothing: its
frame-handle plane (`subscribeFrames` / `pullFrameHandles` /
`unsubscribeFrames`, and the `decodeFps` / `decodedSubscribers` /
`decoderNodeId` stats it fed) had no caller and was removed
([D762](../decisions/adr-0762-the-stream-broker-has-no-frame-plane.md)).
The `decoder` cap decodes nothing either: its session surface (`createSession`,
`pushPacket`, `pullFrames`, `pullHandles`, `getFrame`, `getShmStats`,
`listActiveSessions`, …) lost its only caller with the broker's plane and was
removed, so the cap is `getInfo` + `reprobeHwaccel` — a node's decode-hwaccel
answer, read pinned to that node by the egress transcode, HomeKit and the load
view. `decoder-nodeav` is its only provider; the ffmpeg-subprocess
`decoder-ffmpeg` addon and the `@dominevo/shm-ring` package were deleted
([D763](../decisions/adr-0763-the-decoder-cap-is-a-hwaccel-answer-and-shm-ring-and-decoder-ffmpeg-are-deleted.md)).
Neither is a host-external any more.

Hardware-aware object-detection defaults stay **320** (`yolov9m-320` /
`yolov9m-320-int8`). 640 is not the default — see
[`pipeline-frame-model-eval.md`](../benchmarks/pipeline-frame-model-eval.md).
The reference NVR Model Studio catalog is pinned to **resize 320**
([`2026-08-23-model-studio-external-catalog.md`](../design/2026-08-23-model-studio-external-catalog.md)).

## A public inbound plane: the Reolink webhook

A data plane is not only for the hub's own consumers. A device that cannot sign in (a battery camera
POSTing its HaCfg wake/sleep push) can be served by a plane with `access: 'public'`:
`provider-reolink` serves `prefix: 'webhook'`, reachable at
`http://<internal-host>:<lan-http-port>/addon/provider-reolink/webhook/<stableId>` through the hub's
plain-HTTP LAN listener (port 4480 by default; the firmware refuses a self-signed certificate). The
host is the `internal` role of the `local-network` palette. Because the hub does no auth on such a plane,
the handler is the whole gate: it bounds the body (64 KiB), accepts only POST/PUT and only a known
`stableId`, and answers 404 otherwise ([D999](../decisions/adr-0999-inbound-camera-alarms-ride-existing-planes-smtp-is-a-broker-kind-http-is-the-addon-data-plane.md)).
The private `:9081` listener and its one-release compatibility intake are gone (removed after 2026-12-15).

## A signed link plane for a header-less player: media-library `link`

The media-library `file` and `subtitle` planes are `viewer` access. A `<video>` on a page whose origin
is not the hub's (the desktop viewer, the hosted PWA) can send neither a header nor a usable cookie
([D707](../decisions/adr-0707-a-browser-origin-reads-the-hub-only-from-an-allowlist-and-never-with-the-session-cookie.md)),
so `mediaLibrary.getPlaybackLinks({ itemId })` mints hub-relative links and a `public` plane
(`/addon/media-library/link/file/<itemId>` and `/link/subtitle/<itemId>/<sidecarId>`, `?u&exp&sig`)
verifies them and delegates to the same two handlers, Range included. The kind and item are inside the
HMAC; a failure is a bare `403`; the TTL is `max(duration x 1.5 + 30 min, 2 h)` capped at 12 h; the
secret lives in the keychain. Same pattern as the snapshot link plane
([D720](../decisions/adr-0720-a-cross-origin-web-viewer-paints-a-snapshot-from-its-signed-link-never-with-a-bearer.md));
decision [D1147](../decisions/adr-1147-a-cross-origin-video-plays-from-an-addon-signed-expiring-item-scoped-link-never-with-a-bearer.md).

A link is a bearer of its own, and it is served as the person it was minted for (`u`, inside the HMAC):
hiding the title from them stops it at the next request, on a TV too, and a removed item stops the same
way ([D1254](../decisions/adr-1254-a-playback-link-is-served-as-the-person-it-was-minted-for-and-judged-again-on-every-request.md)).

## Who is asking: `dataPlaneCallerOf`

The hub tells a plane who it verified in request headers that it alone writes. A handler reads them with
`dataPlaneCallerOf(req)` (`packages/types/src/interfaces/data-plane-caller.ts`) and never by name:

| Answer | Meaning |
| --- | --- |
| `person` | a verified credential that acts for this user: a login, or a token the user minted |
| `link` | a share link, with its kind and devices. The user who minted it is not the caller and is not named |
| `unknown` | the hub verified nobody (a `public` plane), or what arrived is not whole |

A plane that decides per person refuses the other two. `unknown` is never an empty user and never an
administrator.

The client's own copies are dropped in one place per door: `proxyToUpstream` and `proxyUpgradeToUpstream`
(`packages/system/src/http/reverse-proxy.ts`), which take the verified headers as a required option, and
`buildAddonRouteRequest` for a control route, whose handler gets the caller in `user`. A share link goes
through the same proxy. The listener itself refuses a request without its secret with 403 before any
handler runs, so a process that reaches the loopback port cannot name a caller either. An agent's addon
has no hub-proxied plane today, so there is no cross-node path to one.

The media-library planes are the example: `forPerson` turns the caller into a user id, asks whether that
person may use Media at all (an enabled account that holds `media.library`, the same answer a playback
link and an offline ticket are judged by, held for five seconds so a film's Range requests cost one read
of the accounts), and refuses with the 404 of a missing title when they may not. Then the store's
one visibility rule answers "no such title" (404) for a hidden one. The block rows are held in memory and
read again after a write, or after 30 seconds, so a Range or image request adds no read of the store.
The rule includes the person's age limit, held the same way
([D1255](../decisions/adr-1255-a-person-s-age-limit-is-part-of-the-one-visibility-rule-and-an-unknown-age-does-not-pass-it.md));
only for a person who has one, an episode costs one read more, of the series whose rating it follows.
A film already being sent asks again every ten seconds and ends when its title was hidden meanwhile,
or when its person may not use Media any more. An image a browser
already holds stays in that browser's cache for up to a day.

## A gated live picture for a watch: stream-broker `live` (D1188)

A surface that cannot run WebRTC (a watch, a widget, a notification extension) reads a camera's
picture from the `live` plane: `viewer` access, `deviceExtension: true`, `deviceGate: 'live-media'`.
`deviceGate` is a data-plane option: the hub runs the WebRTC live-view check
(`webrtcSession.createSession` for the camera in the path) on every request, with its own rate
bucket; refusal and unknown camera are one 404, and a gated plane declared `public` is refused. The
snapshot `media` plane carries the same gate.

Wire (`@dominevo/types/client`, `watch-live-protocol`): `POST /<deviceId>/session {client, slot, w,
fps, intent}` answers `{sid, w, fps, slot, ladder, keepaliveMs: 15000, pollMs: 8000, poster}`
(widths 240/320/480 snapped up, fps 1/2/4 snapped down, default 320 at 2); `PATCH` renegotiates,
`DELETE` closes. `GET /<deviceId>/frame?sid[&after=<seq>]` answers at once with the newest frame
when there is no `after`, otherwise parks up to `pollMs` and answers `204` with the unchanged
`X-Frame-Seq`. Timestamps are integer epoch ms, every answer is `no-store`, a gone or foreign sid is
`410`, and a refusal carries `X-Live-Refusal`, `Retry-After` on 429/503 and `wakeable` on a sleeping
battery camera (woken only by `intent: 'play'`). A newer session of the same client and a newer
poll on the same sid supersede the older; an idle session expires after 15 s.

The producer is still `acquireJpegFrames` (one ffmpeg child per `(device, slot, width, fps)`,
latest frame only, budget two per camera and twelve per node). A session holds one reference; a peer
that does not take a frame within 10 s is cut (D447). Open sessions count as live viewers
(`jpeg-watch`). A camera whose source is on another node is produced there: `offerJpegRelay` returns
a node-stream offer, the hub opens it (`ctx.nodeStreams`) and mirrors length-prefixed JPEGs into a
plane, skipping any frame the link has not drained.

A phone's push credential (the `device-extension` token of D1186) is asked the live-view question as its OWNER, as the owner stands now (`Principal.liveViewOwner`, set by the verifier): it serves the cameras the user may watch and no others, with no grant stored on the credential. The same owner reach decides the tRPC calls that name devices (`deviceTiles.getTiles` of a paired watch, planning#1334): when the credential's own scopes refuse a call, the owner is asked it as their own session would be (an admin owner covers every device, a regular owner their shares), and a yes proves the devices only; the credential's capability grants still decide the method, so a watch stays refused outside `WATCH_EXTENSION_GRANTS`.

## Recorded media asks for the camera's access (D1274)

Every plane that serves recorded media declares a `deviceGate`, and the hub asks it the question of
the API method that serves the same media ([D1274](../decisions/adr-1274-recorded-media-asks-for-the-cameras-access-on-every-request-and-a-picture-names-its-camera-to-the-hub.md)).

| `deviceGate` | Planes | The camera comes from | A refusal |
| --- | --- | --- | --- |
| `recording` | recorder `playback`, `still` | the first path segment | 403 `{error, reason: 'camera-not-allowed'}` |
| `videoclips` | the clip planes of the camera providers and of the HomeKit export | the first path segment | the same 403 |
| `event-media` | pipeline-analytics `event-media` | the answer | 404 `{error: 'Not found'}` |
| `recording-export` | recorder `exports` | the answer | the same 404 |

For the last two the handler writes `x-dominevo-media-device` (`MEDIA_DEVICE_HEADER`) on every answer
that carries media, 206 and 304 included. `0` (`MEDIA_WITHOUT_CAMERA`) is an uploaded photograph of a
known person and asks for the right to list them. The proxy's `judgeAnswer` runs before the first
byte is relayed and removes the header. An answer that names no camera is refused for everybody but
an administrator; the hub logs `recorded media: refused, the answer names no camera`. A share link
is judged on the cameras of the link. Gated answers are `private` and vary on the credential.

A new plane open to people declares a gate, or is added to the reviewed list of
`scripts/check-viewer-planes-device-gated.ts` with the reason. The hub serves every plane through
`createDataPlaneServer` (`server/backend/src/api/data-plane/serve-data-plane.ts`).

Recorded playback over a WebRTC session asks the same question. The hub stamps the cameras the
caller may play on `createSession` and `handleOffer`, and `TimelineSession` judges each `playClip`,
`playRecorded`, seek and scrub for the camera it shows; a refusal is the control state `error` and
one log line per camera. The hub judges open sessions again every 30 seconds (`open-media-review.ts`).

## Live video as LL-HLS: `live-hls` and `live-hls-media` (planning#1359, D1225)

A parallel to WebRTC for a notification's live view. ONE remux per camera and stream is shared by
every viewer: ffmpeg copies the video (G.711 and Opus audio becomes AAC in-band) and cuts fMP4 parts
of about 250 ms through the egress manager (`cut: 'part'`, the `live-hls` restream intent, which asks
for the current GOP so the first segment starts at the newest buffered keyframe). It starts on the
first session, fills a RAM ring (three segments, 24 MB) and stops ten seconds after the last session
ends; a source that would need an encode is refused by name, and every remux counts toward the node's
live ffmpeg budget. The playlist is `EXT-X-VERSION:9` with `CAN-BLOCK-RELOAD` and `PRELOAD-HINT`.

`live-hls` is gated (`viewer`, `deviceExtension`, `deviceGate: 'live-media'`, and `share: ['grid-view']`,
which is what admits a notification's live-view token, and any operator `grid-view` share link for the cameras
it already watches over WebRTC; one constant, `LIVE_HLS_SESSION_PLANE`):
`POST /<id>/session {profile?, intent, client}` answers `{sid, url, profile, keepaliveMs: 15000,
partTargetMs}`, `PATCH ?sid=` keeps it alive, `DELETE` closes it. `live-hls-media` is public: the
credential is a 192-bit token inside `url` (`/<id>/<token>/index.m3u8`, `init.mp4`, `part-<msn>.<n>.m4s`,
`seg-<msn>.m4s`), dead with the session, and a media fetch never extends it. Refusals are the watch
plane's vocabulary (`X-Live-Refusal`). The hub listener is HTTP/1.1.

## A camera on another node, over LL-HLS: `offerHlsRelay` (planning#1359)

The LL-HLS planes (`live-hls`, `live-hls-media`) live on the hub; a camera whose source is on an
agent is NOT answered `remote`. The hub asks the owning node for a relay (`offerHlsRelay`, pinned
to it); that node admits the camera itself (its slots, its sleeping battery cameras, `play` wakes
and `glance` never does), starts the copy remux LOCALLY (its egress manager, counted in ITS ffmpeg
budget; the remux never leaves the node) and offers the units as a node stream
(`ctx.nodeStreams`, D1172). Wire: `[u8 kind][u32 BE length][bytes]` records, `init` once, then one
`fragment` per part, nothing re-encoded or renumbered. The hub publishes them into a local fMP4
plane and the producer pump fills the SAME ring a local remux would: the hub **mirrors, it does not
forward**. Blocking reload parks on the local ring, so a wait ends when the part is in RAM, not when a
mesh round trip returns, and N viewers cost one relay. The hub's own admission for a remote camera is
`admit: true`; the node's refusal comes back by name through the offer (`battery-asleep`,
`capacity`, `source-unavailable` for a source that cannot be copied, ...).

Nothing is dropped on a relay (a missing part corrupts a segment): a link that does not drain within
10 s, or a subscriber the plane closed as slow, ends the session on the node. A relay that ends
for any reason ends the hub's plane; the producer logs the link's end reason, ends the ring as
`remux-ended: the relay from <node> ended (<reason>)`, waiters are released and every viewer is
answered `503 producer-failed` with that reason. The next session starts a fresh relay.

## Audio for a watch: stream-broker `live-audio` (D1192)

A watch plays a camera's sound with AVPlayer, which cannot send a Bearer header. The `live`
session response therefore carries `audio: {url}` when (and only when) the camera has an audio
track served from this node; a camera whose frames are relayed from an agent offers none (debug
line, once per camera). The URL, `/addon/<broker>/live-audio/<deviceId>/<token>/index.m3u8`, is on
a `public`-tier plane: the token (192 random bits) is the credential, bound to the session's sid,
camera, dead with the session, never logged; a dead token is `404 session-gone`.
An audio fetch does NOT keep the session alive (the plane is public; only gated requests are
re-authorised): the client keeps the gated frame long-poll `GET /live/<deviceId>/frame?sid=` (or
`PATCH /live/<deviceId>/session?sid=` with `{}`) running while it listens, and a revoked watch
loses its audio within the keepalive window. A token is bounded to 60 requests per 10 s, and the
hub charges a `public` data plane's per-client bucket only for credential failures
(401/403/404/410, 60 a minute, then `429`); behind a relay, list it in `auth.trustedProxies`.

The playlist is packed audio: ADTS AAC-LC 16 kHz mono 32 kbps, ~1 s segments (`seg-<seq>.aac`,
each opening with the ID3 transportStreamTimestamp tag), `TARGETDURATION:1`, a 5-segment window,
monotonic `MEDIA-SEQUENCE`, no `ENDLIST`; `no-store` on the playlist, `max-age=5` on segments.
ONE ffmpeg encoder per camera (pinned binary) is fed from the broker's decoded audio-chunk plane,
shared by all listeners, with a 10 s linger after the last. Its exit ends only that camera's
audio.

## A gated talk plane for a watch: stream-broker `talk` (D1191)

Half-duplex push-to-talk from a surface that cannot run WebRTC. The plane is `viewer` access,
`deviceExtension: true`, `deviceGate: 'talk'`: on every request the hub asks `intercom` create
(`intercom.startTalkSession`) for the camera in the path, in a bucket of its own (900 a minute;
the device credential's 120 does not apply). A refusal and an unknown camera are one 404.

Wire (`@dominevo/types`, `watch-talk-protocol`): `POST /<deviceId>/session[?sid=]` answers `201
{sid, codec: 'g711ulaw', sampleRate: 8000, channels: 1, maxMs: 600000, idleMs: 5000,
chunkMaxBytes: 4000}`. A session belongs to one login and one camera: the same login gets the session it
already has, with its `sid` or without, and another login of the same person is `busy`. A `sid` that is over or that
is not of this login answers `410 session-gone` and opens nothing; without `sid` the next request opens a new session.
Every request that takes `?sid=` takes the session in the header `x-dominevo-talk-session` too
(`WATCH_TALK_SESSION_HEADER`), with the same check of the owner; a page of another origin may send it. A header and
a query that name different sessions are `400 bad-request`. The id is in no log line.
`POST /<deviceId>/audio?sid=&seq=` takes a raw `application/octet-stream` µ-law body of at most
`chunkMaxBytes` and answers `204`; `DELETE /<deviceId>/session?sid=` answers `204`, idempotent.
`seq` is the client's chunk counter: a chunk ahead of the next expected one waits at most 150 ms
for the gap, then everything held is pushed in order; a seq not above the highest pushed is dropped
(still `204`, logged at debug). The server ends a session at 10 min and after 5 s without audio,
and audio afterwards is `410 session-gone`. Every refusal is JSON `{reason, retryAfterS?}` plus
`X-Live-Refusal` and `Cache-Control: no-store`; the vocabulary is the watch-live one plus `busy`
(409, `Retry-After` = seconds to the holder's hard stop) and `talk-unsupported` (404, no `intercom` binding; an unreadable status is `source-unavailable` 503
with a retry).

One talker per camera: a per-device talk lease in the broker is taken by a watch session and by the
WebRTC `TalkbackBridge`. The second talker is refused, never superseded; the bridge drops its frames
and logs once, and talks again when the lease is free. The `intercom` provider holds the speaker for every other way
in as well (D1326): the broker asks it to start, and `busy` is its answer. The `talking` of the intercom status is for
display and decides nothing. A camera that takes none of 25 frames in a row (`TALK_REFUSED_IN_A_ROW_MAX`) has let the
talker go, and every session ends: the next chunk of a watch gets `410 session-gone`, a stream on the live protocol ends with
`failed`, and WebRTC, HomeKit and ONVIF ask for a new one by one rule (`TalkRetry`): after 1 s when the last one was heard; after
1, 2, 4 … up to 60 s when the camera took nothing of it, until a frame is taken or the talker was quiet for 5 s. The camera gets g711 µ-law when its intercom ability lists
`g711ulaw`, else the broker decodes to s16le 8 kHz mono.

## Streaming

`packages/addon-pipeline/src/stream-broker/` does RTSP read, pre-buffer, WebRTC and
RTSP restream.

**On-demand pull lifecycle.** Every PULL source — one where Dominevo opens the
connection TO the camera — dials only when at least one consumer is attached. The
set is a single list, `isLazyDialSource` in
`stream-broker/stream-broker/lazy-dial-sources.ts`: `rtsp`, `rtmp`, `rfc4571`,
`flv` (since 2026-08-07) and `http` (since 2026-08-12). HTTP-FLV is the shape of
bug to expect here — the demand check already governed the RECONNECT path, so
only the FIRST dial escaped it, and a sleeping Reolink battery camera (device
640) took roughly 120 pointless ffmpeg dials a day, each failing 1–3 s later and
only THEN logging "no demand, broker suspended". `http` is the same failure class
one door along and it is the more expensive one: `pull-http` (MJPEG — the
terminal addon's glances relay) normalises to `type: 'http'` in
`buildSourceFromCamStream`, so an unwatched one cost a PERMANENT `libx264`
transcode (~12% of a core) rather than an idle socket. Deferring it is also the
cheapest re-dial in the set. A broker whose last consumer leaves **suspends**
after `SUSPEND_GRACE_MS`
(5 s) — it is not deleted; only `StreamBrokerManager.removeBroker` (retract, or the
catalog sweep) drops the record. A **derived** push feeder (`metadata.kind ===
'derived'`) starts the same way: idle until live intent, so the health sweep
reports `suspended` / `resumed` rather than `stale-timeout` on an empty
derived (same discard path as lazy-dial pulls). **A quiet stream is not
an outage on a battery camera** ([D883](../decisions/adr-0883-a-sleeping-battery-camera-is-not-a-stream-outage-and-an-outage-is-one-event-per-device.md)):
the health sweep reads the battery sleep mirror (`stream-health-policy.ts`), so a sleep
emits no `stream.offline` (an info log says why) and a plain wake no `stream.online`; a
demanded wake that delivered nothing (`wake-timeout`), a stream lost while awake
(`connection-error`, held for the same 120 s, only when no other source of the
camera is delivering, and dropped if the camera has gone back to sleep) and silence past the battery window (`battery-unreachable`) are the
only battery outages. An outage is ONE event per device, not per profile
(`device-stream-outages.ts`). The `sourceProvider` closure re-derives URLs per
dial, which is what makes Reolink rfc4571 republishes work. An owning provider can
force a re-publish via `EventCategory.StreamBrokerOnRequestStreamSourceRefresh`.
**A failed measurement is not a new fact (D49, D393).** A re-publish of the
SAME source (same url and kind) that omits ALL of codec, resolution and fps keeps
the values the broker already holds (`upsertSourceCameraStream`). Anything else
is taken as stated, omitted meaning unknown: a publish that states any of the
three describes the stream itself (a new codec says nothing about the old
resolution), and a changed url is another stream. The automatic ranking orders by
pixels, so a provider that answered a failed enrichment read with bare
descriptors used to swap the profile slots and restart detection, then swap them
back on the next pull (1 947 restarts in one day). The provider's half is the same
rule (`hikvision-channel-reader.ts`): a failed read serves the last channels the
camera itself reported and backs its reads off (15 s, 60 s, then at most 5
minutes). With nothing known (first boot, camera offline) it serves the synthetic
main+sub pair WITHOUT remembering it, never throws into the broker's failed-pull
ladder, and asks again within 60 s; the next catalog poll (about 30 s) then
publishes the real channels, so they replace the pair about a minute, at most
about 90 s, after the camera appears. HTTP 404, 405, 501 and an empty list are the
camera answering that it has no list: the pair stays for those. The reader is
reset (cache and back-off) on `disconnectAll`, which covers device removal and
any host, port or credentials change, and a read in flight across a reset is
discarded; a camera that needs credentials serves nothing old. Amcrest still
builds bare descriptors when its encode read fails; the broker rule covers it.
The orchestrator's dispatch reconcile counts a camera with armed detection as
known, so a pass is not a fleet-wide `handleDeviceRegistered`; each armed camera
is re-checked once every 10 to 12 minutes (`ARMED_RECHECK_INTERVAL_MS`, spread per
camera) so a lost slot event (events may be dropped, D8) is still repaired.
**The catalog sweep retracts on two agreeing pulls, never one**
([D689](../decisions/adr-0689-a-stream-leaves-the-broker-when-two-catalog-pulls-agree-and-a-provider-restart-retracts-nothing.md)).
A pull that omits a provider stream only MARKS it; the retract needs a later
successful pull, at least one reconcile interval (30 s) after the mark, to
agree, and a pull that lists it again unmarks it. A failed pull and a pull that
answered nothing (`null`) decide nothing, and so does an answered `[]`:
providers answer it for "not mine" and "don't know yet" alike, so it neither
marks nor clears. A whole camera leaves through `DeviceUnregistered` and the
departed-device sweep (D685). And a
provider whose runner is not on a stream's byte path never retracts from
`removeDevice()` (rtsp, Hikvision): that hook also runs on a runner stop and a
rebuild.

A provider whose stream must be BUILT before it can be dialled (a sleeping
battery camera, a robot behind a cloud relay) lists it with the `lazy:rfc4571:`
sentinel and builds it on that event — the procedure, and the ways it was got
wrong, are in [`device-model.md`](./device-model.md#a-camera-whose-stream-is-built-on-demand-the-lazy-source-and-the-materialize-round-trip).

**A battery camera's brokers are AVAILABLE without being ACTIVE**
([D173](../decisions/adr-0173-a-battery-camera-is-woken-by-demand-only-and-asleep-is-not-gone.md)).
Two halves, and getting either wrong looks like the other:

- The `stream-catalog` cap now carries a `durability: 'restored'` runtime-state
  slice, so a camera's descriptors survive a restart. Before that they lived
  only in RAM: after a restart with the camera asleep the catalog build
  correctly refused to wake it, answered `[]`, the broker had no cam-stream to
  build from, and `handleOffer` answered the play button with a flat `No broker
  for stream` for as long as the camera slept — which on a battery camera is
  most of the day. The camera was fine; the process had forgotten what it
  offers. Only a SUCCESSFUL build writes the slice, so a refusal can never
  demote a good stored copy.
- `WebrtcSessionProvider.ensureBrokerAvailable` → `wakeBatteryDeviceOnPlay`
  (`stream-broker/battery-wake-on-play.ts`) is the wake. When resolution leaves
  no broker AND the device carries `DeviceFeature.BatteryOperated`, it calls
  `battery.wakeUp`, waits a bounded window for the provider's
  `StreamParamsChanged` nudge, reconciles the catalog whether or not the nudge
  came (a ledger-restored catalog announces nothing), and retries **once**. The
  error it throws names the state — `sleeping`, `waking`, `unreachable` — and
  never `No broker for stream`, because that sentence is false for a healthy
  camera one wake away from streaming. This was the repo's ONLY live
  `wakeUp` caller after the Alexa handler's dead
  `const hasBatteryCap = false` block was deleted.

The dial is the only thing that touches the camera. The catalog poll, the
occupancy recheck (now gated on a `BatteryOnStatusChanged`-fed mirror in
`pipeline-runner/index.ts`) and every settings read are served from restored
state.

**The join burst is PACED on both paths; only the RTSP restream is BOUNDED**
([D57](../decisions/adr-0057.md), [D58](../decisions/adr-0058.md)). A consumer
joining mid-GOP is replayed the broker's retained GOP so it renders without waiting
for the camera's next IDR. That replay goes through the one shared
`stream-broker/paced-rtp-replay.ts` — WebRTC and the RTSP restreamer both. The
`PrimeBurstBound` that withholds an over-wide burst applies to the RTSP restream
alone: **WebRTC always takes the last GOP**, because it terminates the media itself
rather than re-clocking it onward, and pacing is the whole of its protection. Both
paths read one shared surface, `StreamBroker.getRtpPreBuffer()`, and the bound sits
strictly BELOW that fork — bounding the ring instead of the consumer silently
starves WebRTC, which
`stream-broker/__tests__/webrtc-join-burst-exemption.spec.ts` exists to catch.
Four things follow, and each cost real time to learn:

- **The burst's span is what the far end measures as jitter.** A consumer that
  re-emits on a real-time clock (the HomeKit leg is an ffmpeg copy of the
  non-muted restream URL) forwards the compression to its own peer: a 2 996 ms
  burst produced exactly 3 030 ms of reported jitter on iOS. Spreading the bytes
  over time does not shrink the span — only the bound does.
- **Over the bound the burst is withheld, not trimmed.** A window cut from the
  ring's tail no longer starts at a keyframe, so it cannot be decoded. The
  session stays pending and joins at the next live keyframe AU.
- **Live packets arriving during a replay are appended to its tail**, never sent
  ahead of it. This was implicit while the burst was synchronous.
- **The bound is per camera stream, not a constant.** Because the ring holds
  `[last keyframe AU .. now]`, a burst's span at join time is the elapsed time
  since the camera's last IDR — so the fraction of joins a fixed bound withholds
  is `1 - bound/idrInterval`, a property of the CAMERA. The cluster default lives
  in the stream-broker addon's global settings (never `perNode` — ingest is a
  movable role) and a camera stream may override it. See
  `stream-broker/rtsp/join-burst-bound.ts`.

**An in-process consumer of whole pictures attaches from the current GOP too**
([D1281](../decisions/adr-1281-a-consumer-of-pictures-attaches-from-the-gop-the-broker-holds-through-its-own-depacketizer.md)).
`StreamBroker.attachFromCurrentGop(handlers, attribution)` hands over the keyframe
of the current GOP, every picture after it once and in order, then live, with no
hole or duplicate at the join (`stream-broker/stream-broker/gop-attach/`). It
builds the pictures with a depacketizer of its own, seeded from
`getRtpPreBuffer()`, so no other consumer sees it and the shared Annex-B plane
stays unarmed. What a consumer can rely on:

- `onStart` comes before the first picture and names the codec, where the first
  picture came from (`current-gop` or `next-keyframe`) and whether the stream
  reorders its pictures. When the parameter sets do not rule reordering out, the
  first pictures are held until they answer: two for H.264 when they are one frame
  apart, three otherwise, and always three for H.265. A later correction arrives on
  `onReordering`.
- With nothing to start from (a cold ring, or a source read through ffmpeg, which
  fills no packet ring) it waits for the next keyframe, and the report and the log
  line `gop attach waits for the next keyframe` say so.
- A source that is dialed again, or that sends again after more than
  `HELD_GOP_MAX_SILENCE_MS` (8 s) of silence, begins a new `run`: a new `onStart`, a
  new clock, a new keyframe. What was held before is nobody's current GOP. The bound
  is on the silence, not on the age of the keyframe, so a long keyframe interval is
  fine. The rings themselves and their other readers are not touched.
- A broker that stops ends its attaches and calls `onClosed` with the reason. An attach
  on a stopped broker comes back closed in the same way.
- The burst is NOT paced and has no span bound: the consumer re-times it.

**The session of the live and playback protocol builds on it**
(`stream-broker/media-session/`, [D1283](../decisions/adr-1283-what-waits-on-a-media-connection-is-measured-by-what-arrived-not-by-the-carriers-counter.md)).
One `MediaSession` per connection of a page, with no network in it: the connection is
a `MediaCarrier`, the right to a camera is a `StreamGate`, and the choice of its picture
is a `LiveOpener`. The media sockets below use it. What it enforces:

- **The right to a camera first.** Every `open` is judged before anything else is done with
  the camera, whatever it starts in, and so is every command that takes a stream to another
  source. Foreign and unknown cameras get the same `not-found`.

- **Order.** Text; sound; the first picture of a stream that shows nothing yet;
  stills; then the other pictures, one piece per stream in turn. At most 128 KB, and
  at most 25 ms of the link's speed, wait with the carrier. The rest waits per stream.
- **Confirmations are part of the carrier.** `MediaSession.confirmed(total)` says how
  many bytes arrived, the last one included. Without it a connection stops. A total
  over what was handed out is ignored. A carrier bounds its own buffer.
- **The page says `hello` first,** within 10 s, or the connection ends. An `open` before it is
  refused. The opener of a camera has 10 s to answer, 30 s from the moment it says that the
  camera is waking or being converted; then it is told to stop and the page is told
  `source-unavailable`. The stream keeps its place until the opener has answered. A stream id is
  used once, and after 4096 of them the connection ends with `ids-used-up` (close code 4007): the
  page connects again.
  `normal` is only the answer to its own `bye`.
- **Drops.** A live stream has at most 1.5 s of pictures accepted and not confirmed by
  the page. Over that it gives up what waits, a half-sent picture included, and goes on
  at a keyframe. That keyframe is never given up, and none is queued behind it: a link
  slower than the stream shows one keyframe after the other, not nothing. The
  page is told `state: loading` when the picture stops, `state: live` and `drop` when it
  goes on. The hole counts for nothing, and so does the burst of an attach. A burst that did not leave in 2 s is dropped after its
  first picture; one over 16 MB is only its first picture. Sound waits 1 s or 64 KB at
  most, then the oldest is given up.
- **Parameter sets travel in the config**, stating "no reordering", and are taken out
  of the pictures. `video-config` comes before the first picture of every run, live or recorded, and before the first
  picture it changed for. A set that cannot be rewritten is sent as it is and logged once per
  camera. A stream that reorders ends with `fallback`.
- **Exits.** A page that takes nothing for 10 s is cut. Every stream leaves one line
  with its reason and `tags.deviceId` (`media stream refused`, `media stream ended`),
  the connection one more (`media session ended`). `media stream attach` is the report
  of D382; the page gets it once, for the first run that was not cut short.
  `media stream stood still` says why and how long, the first time and for one that
  lasted twice as long. A connection writes 60 lines at once, then one every 2 s; its
  last line counts the ones left out.

**The media sockets** (`stream-broker/media-socket/`,
[D1292](../decisions/adr-1292-a-socket-for-many-cameras-is-admitted-once-and-every-open-is-judged.md))
are the first plane on it: `/addon/stream-broker/live-ws`, one connection per person and hub, many
cameras. It is always offered: the hub has no switch, the choice of protocol lives in the app
([D1340](../decisions/adr-1340-the-live-protocol-is-always-offered-and-the-hub-says-which-one-to-take-when-none-is-chosen.md)).
On an address without TLS the same plane is reached over a data channel (below), under the same
limits and the same review.

- **Is it offered?** A signed-in `GET` on the route answers 204 with no body: a page cannot read why a
  socket was refused, so it asks this first.
- **Which one to take.** `GET ...?default=1` answers 200 `{"liveProtocolDefault":"hub"|"webrtc"}`, and
  `welcome` repeats it: `webrtc` when a switched-on `turn-provider` answers a `turn:` or `turns:`
  address (STUN alone does not count), else `hub`. `stream-broker/turn/` keeps the word in memory and
  reads it again at start, on the addon, integration and binding events, and on the catalogue
  reconcile timer. A failed or late read, and an installed provider that is not up yet, keep the
  last known word; `webrtc` before any. The servers are read as a WebRTC session reads them, and no
  credential is logged. `stream-broker.getLiveProtocolDefault` answers the same word to other addons.
- **The way in of a socket.** Only on the TLS listener; the plain one answers 426 `insecure-address` before the
  ticket is read. The hub picks the credential by origin and stamps three lists on the request:
  whose live picture, recordings and clips this person may watch. `mediaReach` on the plane asks
  for all of this, and `server/backend/src/auth/open-media-connections.ts` does it.
- **While it is open** the hub judges it again every 30 s. A lost camera ends the connection with
  `bye access-changed` and close code 4001, and so do new cameras once two reviews in a row found the
  same ones; a sign-out ends it at once, and ten reviews
  in a row without a complete read end it too. The hub tells the addon on the addon's own listener,
  and cuts the socket itself 5 s later.
- **Limits.** Settings: 16 streams per connection, 8 connections per person, 64 per hub, 32 streams
  per camera. A connection a page makes for sound alone has places of its own, as many again at most
  (below). Over a connection limit the answer is 429, over a stream limit `refused busy`. A
  changed limit holds for the next connection. Fixed: 8 streams of one camera for one person, 64 KB per message, 2000 messages at once and
  then 500 a second, 1 MB waiting for one client whatever it confirmed, 16 MB of pictures
  waiting per stream and 64 MB per connection, and a client that does not
  even answer a ping for a whole period of 30 s is cut.
- **What it serves.** The camera's stream, or a conversion of it (below), with its sound. Recordings, clips and talk as well (below).
  On a hub that lacks one of them its start is refused with `command-unsupported` and `fallback`. A sleeping camera is woken only by
  `play`, and by the `open` of a clip; a `glance` of one that is awake is a consumer like any other, as on the JPEG and LL-HLS
  planes. A camera that is switched off or removed, on this node or another, ends its streams with
  `ended source-lost`. Each stream counts as a person watching (`ws-live`).
- **A source on another node is shared with WebRTC** and is let go when nobody uses it
  (`stream-broker/remote-source-use.ts`): no consumer, no WebRTC session on it, and none being
  opened. Demand alone does not tell: a WebRTC session that plays a clip has none.

**The same plane over one WebRTC data channel** (`stream-broker/media-channel/`,
[D1310](../decisions/adr-1310-the-live-protocol-also-runs-on-a-data-channel-that-only-a-checked-caller-at-home-or-on-the-mesh-can-open.md)),
for `http://` addresses at home and on the mesh. No media track, no STUN, no TURN. Every message is
the same as on the socket, from `hello` on.

The contract for an app:

1. Make one `RTCPeerConnection({ iceServers: [] })` and on it one channel,
   `createDataChannel('dominevo.media.v1', { ordered: true })`, with `binaryType = 'arraybuffer'`.
   The label is `MEDIA_SUBPROTOCOL`. Give no `maxRetransmits` and no `maxPacketLifeTime`.
2. At the same time call `auth.mintSocketTicket(MEDIA_SOCKET_ROUTE)` and `createOffer()` with
   `setLocalDescription()`. Do not wait for addresses: the hub does not read them. A `.local` name or
   no address at all is fine.
3. Call `auth.openMediaChannel({ ...MEDIA_SOCKET_ROUTE, ticket, offer })` with the SDP text, 8192
   characters at most. It gives `{ answer }`: the SDP text of the answer, whole. No address follows it.
4. `setRemoteDescription({ type: 'answer', sdp: answer })`. When the channel opens, say `hello`. The
   hub waits 10 s for the channel and 10 s for the `hello`.
5. Keep the connection while the app is in front, and open cameras on it. To leave: `bye`, then
   `channel.close()`, then `close()` on the connection. Without the second one the hub notices only
   after 15 to 30 s.

There is no close code. **`bye` says why the connection ends** (`access-changed`: connect again;
`signed-out`: do not); a channel that closes without a `bye` was lost: connect again. Send no message
over 64 KB, and no second channel.

| `data.i18n.code` of a refusal | What it means | What the app does |
| --- | --- | --- |
| `auth.media-channel-address` (403) | Not known to be at home or on the mesh: the internet, or through a proxy | The socket on an https address of the hub; without one, WebRTC. Not again on this address |
| `auth.media-channel-not-offered` (404) | Switched off, or a hub without it (an older hub has no such method) | WebRTC, chosen before the view opens. Not again until the app connects to the hub again |
| `auth.media-channel-ticket` (400) | Used, older than 30 s, or of another sign-in. Every call spends its ticket, unless the refusal was `address` | A new ticket, at once and then with pauses |
| `auth.media-channel-offer` (400) | Not the offer of one data channel | A new connection once, and report it: the page and the hub do not agree |
| `auth.media-channel-refused` (403) | This credential may not open the plane | WebRTC, chosen before the view opens |
| `auth.media-channel-busy` (429) | 2 set-ups of this person or 16 in total are not open yet, no place is left, or 60 offers in a minute | Say it is busy, again after 30 s |
| `auth.media-channel-unavailable` (503) | The hub cannot answer now: it starts, or has no address at home | The picture stays, again with pauses |

No channel 3 s after the answer: close the connection and try again, with longer pauses. The hub then has an address
that this device does not reach. On an `https://` address use the socket first.

On the hub's side: six values are taken from the offer and a description is made from them; the answer
has at most 8 addresses, home and mesh; a question that is not signed with the password of the answer
is not answered; the other end must have the certificate of the offer. The hub's call to the addon
stays open as long as the connection. A connection leaves the lines `media connection opened` and
`media session ended` with `carrier: data-channel`, one that never opened `media channel not opened`.
A client that is gone without a word is noticed when it takes nothing for 10 s (its place is free 3 s later, after the
goodbye), or after 15 to 30 s when nothing was on its way to it. When the same person needs the place before that, a client that did not answer
for 5 s to what was sent is given up at once (`carrier-lost`, `gone, and its place is needed`).
`scripts/bench-media-channel.mts` measures it.

A lost packet that is lost again when it is sent again comes back only when the sender's timer runs
out, and until then the connection stands: pictures and sound. The WebRTC stack would wait a second at
least; on a channel the hub lets it go down to 400 ms once a round trip was measured
(`media-channel/retransmission-timeout.ts`), which keeps sound under the second it may wait at home.
On a long path the wait follows the round trip, 200 ms over it at least. From the second time in a
row that it runs out it is doubled, up to 2 s, until a round trip is measured again: a channel whose
line was cut moves again at most 2 s after the line is back (3 s before the first measure), which
`peer-stalled` after 10 s leaves room for.
`media session ended` of a data channel says where the sender stood in `line`: `timeouts` (each a
standstill of `timeoutMs`), `windowBytes` (small after a loss), `onTheWayBytes`, and `clientRoomBytes`
(near 0: the client took nothing, the line lost nothing). `packages/addon-pipeline/scripts/weak-link-rig.sh`
with `CARRIER=channel` measures the same on a shaped line.

**Recordings on the live protocol** (`stream-broker/media-recorded/`, `media-session/timeline-stream.ts`).
The timeline is the one of the WebRTC view (`recorded/timeline-session.ts`, `recorded-feeder.ts`), hosted a second
time: seeking, dragging, stepping, speeds, holes and the memory are the same code. `media-recorded/__tests__/both-hosts.spec.ts`
runs the same actions on both hosts.

- **A hub that has it** says `recorded` in `welcome.features`. A page that does not find it there asks for no recording: the hub is
  older, which is not a camera without recordings (`opened.recorded: false`).
- **The web player** (`packages/ui-library/src/media-player`) sends these commands through `LiveSession.timeline` and tells what is
  shown in `onTimeline`. After a pause, with a step under way and at a change of speed it sends the hub back to the picture on the screen, because the
  hub is up to 2 s further ([D1329](../decisions/adr-1329-a-recording-in-the-live-player-is-a-command-on-the-same-stream-and-has-a-playhead-of-its-own.md)).
- **One stream id, live or recorded.** `open` with `start: recorded` reads the list of qualities and nothing else of the
  camera: it neither dials nor wakes it. `seek`, `scrubStart` and `scrubCommit` take a live stream to the recordings,
  `goLive` takes it back. Live pictures go on until the first recorded one is there. On the way back the recording stops at
  once, its last picture stays until the first live one is there, and its memory is given back. A pause ends with it: a `seek` from live plays.
- **A `run` per change** of source, position, speed or quality. The moment of a picture is `atMs + (time - ptsBase) * rate`.
  `atMs` is the moment of the first picture sent, a keyframe, and not the position that was asked for: the pictures
  up to that position follow with the flag `burst` (decode, do not show). Nothing of an older run leaves after the word of a new one.
- **Answers.** A `seek` or a `scrubTo` that is overtaken gets none, and neither does a `resume` or a `setRate` when a position
  is asked for before its picture is there: one run, that of the position, plays at the new speed. The same when a later speed,
  `resume` or `pause` comes before the picture of the one before it: only the last one is answered, a `pause` by its `state`. A command may carry a number of the page, `cmd`: the `run`,
  `gap`, `ended` or `refused` that answers it repeats it. A `run` that nobody asked for (a better quality, a restart of the camera)
  has none, and a command that begins no run (`pause`, a step forward, the speed there is already) brings none. A `pause` of what
  stands still and a `resume` of what runs change nothing. A command that is refused and not
  overtaken gets its `refused`, and the stream goes on; `command-unsupported` and `bad-request` change nothing at all (no `state`, and an `open` or a position on its way is still answered); a `scrubTo` that cannot be read gets one per drag, and none once a picture was shown.
  A `state` is told only when it changes, but a `goLive` with a `cmd` while live pictures are shown is answered
  each time with the `state` that is true now, which repeats the `cmd`; there is no new `run`, and the pictures go on. The numbers may come out of order: a
  `resume` or a `setRate` that waited for the picture of a `seek` brings its `run` after it, with its own number, so also after a `seek` with a
  higher one, and never before; `refused` names the command that was sent. The last command wins: a `resume` drops the steps that still wait.
  On the way back to live `setProfile` is refused with `command-unsupported`. No footage within two minutes: `gap`, with where it goes on. At the end, after its last picture, `ended recording-end`; the stream
  stays, and `seek` or `goLive` go on with it until the page sends `close`.
- **A drag** shows one picture per position, with the flag `still`, from `low`; the newest position wins, one in 33 ms goes to the reader,
  and at most two are on their way unconfirmed. A drag that has shown nothing and cannot read a position is refused once.
- **The quality.** The first picture comes from `low`, unless the wanted one is in memory; the wanted one follows after 5 s.
  One that cannot be read is tried five times more, after 10 to 60 s, and what is shown goes on meanwhile; the same when the page
  asked for it, and then `setProfile` is refused. `auto` goes by the link, as told under "Automatic quality on the live protocol". A recording is never converted: a quality the device cannot play is passed over for one
  it can (`codecPath: lower-stream`), and without one the answer is `codec-unsupported` or `codec-unasked` before a byte is sent.
- **Speeds** from 0.25x to the fastest of the timeline. Backwards is refused with `command-unsupported`, and so is a pause,
  a step or a speed on live pictures.
- **The right to the recordings** is asked for every command that carries a position. Withdrawn while a recording is shown, the
  stream ends.
- **What a viewer costs** (`media-recorded/limits.ts`): one read at a time per connection; the memory of a drag is 48 MB for the first stream of
  a connection, at most 2 of one person and 4 on the hub, then 8 MB for 3 more per connection and 6 per person, and beyond that only the
  fragment a stream is at. Each has 2 MB beside it for the other qualities; nothing is read ahead while the median read takes over 600 ms.
- Log: `media stream shows a recording`, `media stream: a recording is refused`, `media stream: nothing was recorded there`, each with
  the command, the reason, the bytes and the time since the command.

**Clips on the live protocol** (`stream-broker/media-clips/`, `media-session/clip-source.ts`,
[D1330](../decisions/adr-1330-a-clip-on-the-live-protocol-asks-its-provider-for-opus-and-the-hub-makes-aac-of-it-only-while-somebody-listens.md)).
A clip is what a provider keeps, on the camera or on a home hub (`videoclips`). It comes the way the WebRTC view gets it
([below](#clip-playback-two-paths-behind-one-pointer)): the same dial, demuxer and feeder, so a camera of another node
needs nothing more. No live stream is touched, and nothing is converted.

The contract for a page:

1. `welcome.features` says `clips` when the hub has them. Without the word do not ask: play the clip as before.
2. `open` with `start: { kind: 'clip', clipId, provider, offsetMs }`. `clipId` and `provider` are those of the `videoclips` list;
   `camera` is the camera of that clip. `offsetMs` counts from the first picture. `profile: 'auto'` is the provider's own
   choice; `high`, `mid` and `low` are a wish, and `opened.served` says what came (`null`: the provider does not say).
3. **The `open` is a person's own act, and it wakes a sleeping camera.** Never open a clip again by yourself, not
   even after a lost connection; ask with a press.
4. While it opens: `state loading`. Then `opened`, `clipInfo`, a `run` with `source: 'clip'` and the pictures. It can take 45 s
   (the camera wakes, looks for the file, sends the first bytes); after that `refused source-unavailable`.
5. **Every position is in ms from the first picture**, in `run.atMs` too: `atMs + (time - ptsBase) * rate`.
6. `clipInfo { durationMs, audio, audioReason, incomplete, seekBack, drag, rates }` comes again each time more is known. `durationMs` is `null` until the
   last byte is here, and stays so when the stream did not begin with the clip: draw no length before it, and no zero. `seekBack` says whether a position behind the picture can
   be asked for, `drag` whether `scrubStart` and `scrubTo` are answered, `rates` which speeds the clip has. A hub that does not send them is older: offer everything, and take a refusal. `incomplete` says that the provider sent less than the clip has.
7. After the last picture `ended clip-end`; the stream stays until `close`. `ended source-lost` is not the end of the clip: the
   provider stopped in the middle, and the stream is over. `ended failed`: a picture came that the device cannot play.

What a command does depends on where the clip comes from, and what it cannot do is refused with `command-unsupported` and its
`cmd`, and changes nothing. `clipInfo` says it before.

| Command | A clip that is streamed (cameras) | A clip that is one file (home hub) |
| --- | --- | --- |
| `pause`, `resume`, `setRate` | yes; a `resume` and a new speed are a new `run` | yes |
| `seek`, `scrubCommit` | with `seekBack` anywhere; without it forward anywhere, and back as far as is kept: from the last keyframe that is at least 3 s of viewing (12 s of the clip at 4x) before the newest keyframe sent, so up to one distance between keyframes more; only the hub knows how far, ask and take a refusal; and after a jump, a new speed or a `resume` to the keyframe before it | anywhere |
| `step` | forward | both ways |
| `scrubStart`, `scrubTo` | refused | yes, as in a recording |
| `setAudio` | yes | yes |
| `setProfile`, `warm` | refused | refused |
| `goLive` | yes; the clip is let go with the first live picture | the same |
| after `ended clip-end` | `goLive` and `close`, and with `seekBack` a `seek` or a `scrubCommit`; else `open` it again to play it again | all of the above |

- A `seek` forward may wait for the camera (`state loading`), one behind the end shows the last picture and ends. A new `run` begins at the keyframe
  before the position, with `burst` up to it.
- **With `seekBack` a jump is dialled where the stream is not** ([D1332](../decisions/adr-1332-a-clip-is-dialled-again-where-a-jump-goes-and-the-stream-there-was-ends-first.md)):
  further than 3 s before what has arrived, behind what is kept, or after the end. The old stream ends at once, of jumps within 200 ms only the last is dialled, and the
  picture is there after about 1.5 s (`state loading`). `run.atMs` is where the camera was asked to begin; its first picture may be a few seconds older. When somebody else has the camera by then, the command is `refused` with `busy`
  and the clip is `paused` at its last picture: a `resume`, a `step` or another jump dials again. It is no pause: that jump plays by itself, unless a `pause` was sent. Refused for another reason: `ended source-lost`.
- **A speed over the fastest of `rates`** is answered with the fastest one: a `run` with the `cmd` and the `rate` it really has, also when that is the speed there is already.
- After `goLive` the clip is gone: a `seek` is then one in the recordings, and refused on a hub without them.
- While the clip is not open yet, `seek`, `pause`, `resume`, `setRate` and `setAudio` are kept and done then; the others are refused.
- **Refused at the `open`**, always with `fallback: false`: `not-found` (no such clip, a clip of another camera, a provider this camera does not have, or a camera this person may not
  see the clips of: the same answer), `battery-asleep` and `battery-unavailable` (it did not wake), `codec-unsupported` and
  `codec-unasked` with the `codec` (before a byte of picture is sent; ask the device, and open again: within 2 s, on the same connection and in the same quality, the camera is not dialled again), `busy`, `source-unavailable`. A provider knows the
  clips it has listed: list the day before a clip of it is opened from a link.
- **Sound** is AAC, as everywhere here, at normal speed only. `clipInfo.audio` says whether there is any, before somebody asks. It is
  one encoder of this stream, which runs only while the clip plays and somebody listens; the AAC of a file leaves as it is.
- **What it costs** (`media-clips/limits.ts`): 2 clips open per connection, 4 per person, 8 per hub, then `busy`. A streamed clip
  holds at most 64 MB; over that the provider's socket is paused, and goes on at half. A clip that is one file (64 MB at most) holds the file
  and the parts it was taken into, so twice its size, and is counted with 128 MB until it is read. All clips of the hub hold at most 512 MB
  together: a file over that is `busy`. While a file arrives its transport form comes on top for a moment.
  The hub does not take a socket that it paused itself for a silent one. The provider may still end it after a wait of its own, which is
  `ended source-lost`: a long clip that stands still can end that way.
- **The right to the clips** is asked with the `open` and for every command. Withdrawn, the stream ends. Every end frees the
  dial, the file, the encoder and the place, also while the provider has not answered yet.
- Log: `media stream shows a clip` and `media stream: a clip is refused`, once per stream, with the provider, the clip id
  and the time since the `open`; never the address of the clip. The feeder's own lines (`clip-stream:…`) carry `connectionId`.

**The web player plays clips** (`packages/ui-library/src/media-player/view/view-clip.ts`,
[D1331](../decisions/adr-1331-a-clip-in-the-live-player-is-opened-by-a-person-and-never-again-by-the-player.md)).
A view starts in one with `start: { kind: 'clip', clipId, provider, camera, offsetMs }`, or goes there with `LiveSession.clip.open`;
`onClip` tells its state, length, position, refusals and end. `timeline.goLive()` or a position on `timeline` leads out of it, and gives it
back to the hub at once. The player sends the `open` of a clip only for the page: whatever ends one, it says `over` with the reason and
the position, and opens nothing; `insecure-address` and `no-media-source` are such reasons too, before the view is handed over. A page may
answer any news at once with another command: the last one holds. It sends a position before a `resume` or a speed, because a streamed clip does those at once
and keeps nothing before them. What a clip cannot do is told as `refused command-unsupported`, and the picture goes on;
what `clipInfo` rules out for certain (a drag, and without `seekBack` a position after the end) is not even sent. `info` hands `seekBack`, `drag`, `rates` and `incomplete` (`stream-short`: it ends early, `stream-empty`: there was no picture)
to the page, and `rate` tells the speed there really is.

**The web player lends its sound to who records the picture** (`packages/ui-library/src/media-player/sink/sound-tap.ts`,
[D1333](../decisions/adr-1333-the-live-player-lends-its-sound-as-one-track-that-is-decoded-apart-from-what-is-heard.md)).
`LiveSession.askForSoundTrack` gives one audio track that lives through a reconnect, another quality, a recording and a clip, silent where
there is no sound; `soundTrackOutlook` says beforehand whether there would be any. The news `blocked`, also in the middle, means that the browser wants a touch in the page. While it is lent the hub is asked for sound (`setAudio on`) although
the view may be muted: `setAudio` does not say that a person listens.

**Sound on the live protocol** (`stream-broker/camera-sound/`, `media-session/stream-sound.ts`). Always
AAC, the same on both transports; `welcome.features` has the word `sound`.

- **It belongs to the stream** (`media-session/sound-line.ts`), and is always that of the picture that is shown. What was asked
  for on live pictures holds in a recording and back on live. While a recording is shown the camera's encoder is let go.
- **Of a recording** (`media-recorded/sound-reader.ts`): at normal speed only. During another speed, a drag, a step, a pause
  and at the end there is none (`audio off`, `rate`); it comes back by itself. AAC leaves as it was recorded; Opus goes through one
  encoder of this stream, which runs over the ends of the segments and only while somebody listens. Each frame is on the moment it was
  recorded. `opened.audio` of a stream that starts in a recording speaks of that recording.

- **Once per camera.** The first listener taps the broker (`stream-broker/sound-tap.ts`), the last one ends
  it. AAC goes on as the camera sends it (a stream without pictures is the exception, below). Anything else goes through one ffmpeg child per camera, 32 kHz
  mono: a frame is 1024 samples and the encoder holds two back, so this rate halves the delay of the
  16 kHz that a watch gets. Measured from the first sample of a frame to the frame: 147 ms, p95 178 ms,
  with about 1.5 % of one core and 20 MB. A view without sound starts neither.
- **`opened.audio`** is true when the camera has sound that can be given. A source that is not known yet is
  waited for 0.7 s at most, while the picture is looked for.
- **When it begins.** With `open.audio` at the first picture, from what is held (AAC only, 10 s and 256 KB at
  most) or from when the encoder runs. After `setAudio on` from that moment. Never with older sound.
- **`audio {on, reason}`** when it starts and stops. `not-asked` is the answer to `setAudio off`; every other
  reason is for the person: `no-track`, `unsupported-codec`, `failed`.
- **`audio-config`** comes before the first frame, after every `setAudio on`, after every `run`, and when it changes.
- **Time.** On the clock of the pictures, `run.atMs + time`. A run that waited for a later keyframe of its source (a step of
  "Automatic") is set by the pictures it holds and not by that keyframe's place on the source's clock, which would put the
  clock a whole GOP ahead and cost that much sound once the clock came back. Counted samples drive it from the first packet, and one step
  sets it right when it is off by more than 100 ms. The delay of our encoder is taken off. Within a run the time
  only grows: what a clock was ahead by is left out. A frame after a hole has `discontinuity`.
- **A slow line** drops pictures and not sound. Sound that waits over 1 s or 64 KB, or that has 1.5 s on its way
  without a confirmation, is thrown away.
- **Automatic quality** changes the pictures only: the sound stays on the stream it began with.
- Log: `media stream sound started`, `… stopped`, `… cannot be given` with the reason, and `sound: { sent, shed, shedBy }` on
  `media stream ended`. `shed` is the total of `shedBy`: `not-confirmed` (1.5 s on its way), `waited-too-long` and `given-up`
  (the 1 s or 64 KB of waiting), `stepped-back` (the clock was ahead), `no-place` (its run has no time for it).

**A stream without pictures** (`media-session/sound-stream.ts`, `media-socket/opening-sound.ts`,
[D1335](../decisions/adr-1335-a-stream-without-pictures-is-paced-by-what-the-carrier-confirmed.md)). `welcome.features`
says `sound-only`; `open` with `pictures: false` on a live start. Without the field, or with `true`, a view is what it was.

- **What comes.** `opened` with `served: null`, then `run`, `state live`, `audio-config` and `audio-frame`. No picture
  message, no quality steps (`profile: auto` takes the lowest one and stays), and nothing to wait for.
- **From now.** No backlog: sound that was heard before the stream opened is not sent.
- **No confirmations are asked of the page**; an `ack` is taken and not used. Up to 1.5 s may be on its way to the
  carrier; behind that, up to 1 s and 64 KB wait, and the oldest is dropped.
- **AAC-LC only.** A camera that sends HE-AAC, HE-AAC v2 or LC with an SBR extension is decoded and encoded again for
  these streams, beside what a view gets as it is (`camera-sound/plain-sound.ts`). SBR that only the frames announce
  is not seen. Where the broker cannot decode that source: `unsupported-codec`.
- **The source** is dialled and held as for a view, with the same rules for a camera on battery, and released with the
  last stream. When the broker it listens to stops, the stream ends with `source-lost`, as a view does; with its
  sound off it holds no source and stays. `opened.audio` waits at most 5 s to learn whether there is sound, and says `true` when it is not known.
- **In a page** it is `SoundSession` of the media player (`packages/ui-library/src/media-player/view/sound-session.ts`),
  beside a picture that something else draws: the stream, the talk of a view (`ViewTalk`) and the sound sink of a view,
  which follows `SoundClock` where a view follows its picture: the clock of the page, 160 ms behind the quickest arrival of
  the last 10 s, held back up to 400 ms more for sound that comes in bursts. `sounding` is told when the playhead of its
  element moves, and when it has not for a second; a hub without the feature is named `sound-only-unserved`. It waits
  12 s for `opened`, and comes back after a failure with the pauses of a view.

**The sound of a page on a connection of its own** (`packages/ui-library/src/media-player/connection/sound-link.ts`,
`view/sound-apart.ts`, planning#1368). On one connection a lost packet of a picture holds back the sound behind it. A
page therefore may hold ONE more connection to the same hub, for sound alone (`HubLink.sound`), carrying streams
without pictures.

- **Only on a line seen to be weak.** It is wanted once a view of the page saw its sound arrive late three times
  within 10 s (signs closer than a second are one: the sink says it with every frame), while somebody listens and
  `welcome.features` says `sound-only` and `sound-clock` (an older hub would count the connection as an ordinary
  one). A good line keeps one connection: there the sound is 4-5 ms behind on one socket. Talk alone never opens
  it. It closes 30 s after its last listener (a muted `SoundSession` moves back after 30 s of mute and lets it go),
  and is remembered as wanted until the page moves to another address.
- **It has to bring the sound sooner.** The page cannot tell a weak line from a camera whose own sound is late. So
  what it gained is judged between 5 s and 20 s after it took over: sound that is late three times there gives the
  connection back, and that address is not asked again while the page lives.
- **The hub counts it apart.** The page names it in the address (`?sound=1`, `SOUND_CONNECTION_QUERY`; the app's
  `dialerOf` is handed the purpose and passes it to `mediaSocketUrl`). Such a connection opens no pictures
  (`command-unsupported`), no recordings and no clips. A person may have one beside each of their connections with
  pictures and never more than the limit of those; they are not counted among the connections with pictures, of the
  person or of the hub, so one never takes the place of a picture. Without the word in the address, and on a hub
  from before it, it is a connection like any other. Its streams take no place of a camera among those of the
  connections with pictures: they have places of their own, with the same two bounds (8 of one camera for a person,
  32 per camera). As a watcher of a camera such a stream counts only where the person has no other stream of it.
- **Every sounding view of the page and `SoundSession` share it**, and so does the talk of a view, which moves there
  only while nobody talks. A talk that goes over it keeps its stream until it is over, whatever becomes of the sound
  meanwhile (a mute, a hub that has no sound to give).
- **Not made, lost, or not offered: the one connection, silently.** A page cannot read why a socket was refused. One
  that cannot be made or ends is not asked for again before sound is late again at least 60 s later; three failures
  in a row at an address end it there (one attempt counts once, however many wait for it), and so do a hub without
  the two features and a ticket that is refused. No timer, no retry loop, no message to the person.
- **Only a dead connection is closed.** A view whose stream brings no sound for 1.5 s while pictures arrive gives
  its own stream up, and while a person talks over it only the sound goes back: the talk is never ended by this,
  and the stream is judged again after it. A `busy` refusal closes that stream only. The connection is probed
  (a ping, 1 s to answer; at a tap on an open one the sign of life of the main connection) on such a silence, on
  `tryNow` and on `visible`, and closed only when nothing answers. The short wait of a tap judges only a connection
  that was quiet: one that brought anything within the last 2 s waits 1 s, and one the page sent voice on within
  the last 2 s waits 5 s, as long as a line takes to be called dead (`SoundLink.leastWait`), so a packet that is
  sent again closes nothing under a talk. After the page moved, the old one is left by whoever is on it before the
  new address is asked.
- **The sound moves without a hole, both ways.** The picture stream carries it until the stream without pictures
  has joined it, and only then is told `setAudio` off; given back on purpose (another address, another quality, no
  gain) it is carried here until the picture stream brings it again, 1.5 s at most. `SoundSession` opens its new
  stream before it closes the old one. A mute is `setAudio` alone for its first 30 s; after that the stream of a
  `SoundSession` moves back to the connection of the page and the one for sound is let go, and an unmute takes it
  again. A page that was away when the 30 s were over moves it when it is back. A talk keeps the stream where it is
  until it is over.
- **Where the sound belongs on the picture's time** is said by the hub: `clock` on a live stream with pictures
  (`welcome.features` has `sound-clock`) gives one moment of the hub's clock and its time on the run, with the run
  and again whenever the hub moves it (it follows the camera's clock in steps of over 100 ms). A stream without
  pictures names the same clock in its `run`, so a frame's place is arithmetic and the sound stays with its picture.
  The word arrives on the connection of the pictures: sound heard since a step is placed by the older word until it
  is there. Until the first word of a run is there the page reads the place from the SAME frame arriving on both
  connections (two pairs that agree within 2 ms; the two `run` clocks after 1.5 s without one).
- **A picture that stands, a recording, a camera no longer live:** the sound stops or returns to the picture stream,
  as on one connection.
- **On the hub** both streams of one camera share its camera session and its one sound tap
  (`media-socket/__tests__/sound-beside-pictures.spec.ts`).

**A test of the protocol** (`media-diagnostics/live-test.ts`, planning#1792). `runLiveTest` opens one real stream on a
connection of its own, follows it for the length of its scenario and gives a `LiveTestReport`
(`packages/types/src/media-protocol/live-test-report.ts`): the receiving side from `ReceivingMeter` (opening, pictures,
rate, what the hub left out, pictures that stood, lateness against the best of each run, holes in the sound, each change
of what is served) and the hub's side, which is the numbers of `media stream ended`, handed to `onStreamEnded` of the
session. A scenario names its line. Anything but `as-is` is made by `shapeCarrier` on the hub's side of the test's own
carrier: a speed, a way there and back, a hole, a speed that falls, or lost packets as the wait for their second sending.
It is a model of an ordered carrier and not of a network: what a carrier does to its own speed after a loss is not in it.
- **The rest is a view's.** The same rights, the same refusals; `talk` and `setAudio` work. A recording, a clip and the
  commands of pictures are refused with `command-unsupported`.

**What an administrator reads of the live protocol** (`media-diagnostics/session-book.ts`, `hub-test.ts`,
[D1345](../decisions/adr-1345-the-hub-tests-its-live-protocol-from-inside.md)). Two methods of the `stream-broker`
capability, both `auth: 'admin'`:

- `listLiveProtocolSessions` gives the connections open now and the last `LIVE_SESSIONS_ENDED_MAX` that ended, from a
  book kept in memory by `MediaConnections` and lost with the process. A connection is its carrier (a web socket is the
  address with a certificate, a data channel is the plain address at home or on the mesh), the account that opened it,
  its round trip and what waits, and per stream the camera, what runs, codec and size, whether it is sound alone,
  lateness, standstills, what was left out, how many times it ran again, and why it ended. A number that was not measured
  is `null`. No ticket, no token and no address is in it.
- `runLiveProtocolTest` runs `runLiveTest` against one camera under a named line (`good`, `loss-1`, `loss-3`, `loss-5`)
  for at most `LIVE_TEST_MAX_S` seconds and gives the `LiveTestReport`. The receiving end runs inside the hub on a
  carrier in memory (`loop-carrier.ts`), so the report says what the camera, the broker and the protocol do under that
  line and nothing about a person's network. The connection is admitted by a one-shot ticket that only
  `MediaConnections.testTicket` makes and `startTest` spends: one test per hub (`busy` otherwise), outside the map of
  people's connections and outside the camera's places, one stream, live of the asked camera only, no recording, no
  clip, no talk, and every opening forced to `glance` (`test-opener.ts`) so a camera that sleeps is not woken. It ends
  with its scenario, and with the plane.
- **The receiving end is the page's own code.** `runLiveTest` builds the player's `HubLink`, `MediaConnection` and
  `SoundApart` from `@dominevo/ui-library/media-player/without-screen` (an entry with no React and no DOM), so when the
  sound moves to a connection of its own, and when it is given back, is decided by the rules a page runs and not by a
  copy of them, and the page's part is told to look again at the moments a page tells it: what the hub serves at the
  opening and at every change of it, the end of the stream, and a sound seen late. What a hub has no browser for is the
  video element: `test-screen.ts` stands in for it with a playhead
  steered by the player's `steer`, `PictureHold` and `SoundDelay`. The second connection is the test's own
  (`TestStarted.soundAlone`): one beside the test, sound alone of the same camera, in the book with `test: true`, no
  place taken, ended with the test. `LiveTestReport.sound` says where the sound ended (`place`), each move with its
  time, how many times it was seen late for the picture shown, whether the connection was made (`being-made`: dialled and
  not answered when the test ended), and per place what it brought (`beside`, `apart`: frames, holes, missing ms,
  lateness). The time the sound spent at the other place is no hole of a place; what came by neither is one. An answer
  without `sound` is an older hub's, and reads as not reported. It is `null` where the scenario asked for no sound
  beside pictures. The lateness of a place is arrival against the best of its run, so the two places are compared with
  each other and not with the pictures. On the modelled lossy lines the hub lets sound pass waiting pictures, so sound
  beside the pictures is rarely late for its picture and the sound usually stays where it is; the report then says so
  with its count of late signs.

The public MCP tools of the `support` toolset read these (`packages/cli/src/mcp/support-live-protocol.ts`):
`live_protocol_check` (is it on, which of the hub's addresses answer from this computer and with which certificate
verdict, what a viewer would be given and why), `live_protocol_sessions`, and `live_protocol_test`, which asks for
confirmation before it runs.

**Talk on the live protocol** (`stream-broker/media-session/stream-talks.ts`, `voice-intake.ts`, `talk/talk-desk.ts`,
[D1326](../decisions/adr-1326-a-camera-has-one-talker-and-the-intercom-provider-is-where-that-is-decided.md)).

The contract for a page:

1. `welcome.features` says `talk` when the hub has it. `open` with `talk: true` on a live stream; `opened.talk` says
   whether this person may talk through this camera and the camera has a speaker.
2. On the press: `POST /addon/stream-broker/talk/<deviceId>/session`, the gated request of the talk plane (above).
   It gives `sid`, or 409 `busy`, also when the one who talks is the same person on another login.
3. `talk.start { talkSid: sid }` on the stream. The answer is `talk.started` or `talk.refused`. The session has to be of
   the same login and the same camera; whatever else it is, the answer is one and the same.
4. Voice frames (binary kind 6): G.711 mu-law, 8 kHz, 40 ms each. `time` is the milliseconds on the wall clock since the page sent
   `talk.start`. `talk.ack` names the newest frame the hub has read. A frame that comes too late is left out, never played late.
5. While it talks, repeat the request of step 2 with `?sid=<sid>` every 15 s. The hub asks the right to talk again each time;
   a session that is not renewed ends. `410 session-gone` says that it is over: talk again with a new press (step 2 without `?sid=`).
6. `talk.stop` on release. `talk.ended` says every other end: `silence`, `time-limit`, `session-gone`, `access-changed`,
   `stopped`, `failed`.

**How the hub knows the page on both.** The request and the connection each carry `x-dominevo-user-credential`, a key the
hub writes for the login behind them and that a client cannot send (`auth/credential-key.ts`). It is made from the row
of the login, not from its token, so a renewed session keeps it, and it names neither.

- A socket opened with a ticket, and a data channel, have the key of the login that asked for them. A page
  asks for its ticket and for its talk session with one login, and has nothing else to do.
- A live-view token is a login of its own. The page of a notification uses that one token for both.
- A device credential gets a new row when it is renewed; the device it is bound to stands for it.
- Two tabs of one browser session are one login. They get the same session, and one stream at a time has it: `busy` for the other.
- A token without a row of its own has no key: it opens a connection, and `opened.talk` is false; the talk request is refused.
- The key changes when the hub restarts, which ends every connection and every talk.

The camera's picture and sound go on meanwhile. Talk is for a live stream: on a recording the answer is
`command-unsupported`. The speaker is given back with every end, also when the connection is lost, once the camera has let go.
The log says `media stream talk started` and `media stream talk refused`, and the talk plane's own line says the end with its reason.

**The web player talks** (`packages/ui-library/src/media-player/talk`,
[D1328](../decisions/adr-1328-a-talk-in-the-live-player-belongs-to-one-press-and-one-stream.md)). `LiveSession.talk.start()` in the
press, `.stop()` on the release; `onTalk` tells whether a press would do something and how each talk ended.

- **The page asks for the session** (`TalkOptions.askForSession`): only it knows the login. The player decides when, repeats it
  every 15 s, and never asks for a new one by itself. The 15 s count from when the request before was sent, as the hub's 30 s count from
  when it came in: after a camera that took long to open, the first repetition goes at once.
- **The microphone first, then the session.** Nobody's camera is held or woken while a person is being asked for the microphone.
- **What was said before `talk.started` is not sent**, and a frame the line does not take in time is dropped, not queued:
  over 4 KB still in the browser, or the oldest unconfirmed frame older than a second.
- **The microphone is given back in the same call** that ends the talk, whatever ended it: release, refusal, `talk.ended`, a lost
  connection, a hidden page (also while the picture goes on in picture in picture), a recording, another stream of the view (another
  quality), the end of the view.
- **A dead link** ends the talk with `connection-lost` after 5 s of voice without a `talk.ack` (`UNHEARD_MAX_MS`). On a slow link the
  confirmations are late, but they come, and the talk goes on.
- **Own microphone.** On a page that is not secure (plain `http` to an address of the LAN) a browser has none.
  A page inside an app hands in its own samples with `openMicrophone`.
- **Hearing oneself.** The sound of the camera goes on. The browser's echo cancellation keeps it out of what is sent.
  It does not take away one's own voice as the camera hears it, which comes back with the delay of the stream: a page
  that does not want that calls `setMuted(true)` while it talks.

**A notification's live view on the live protocol.** The page of a notification holds the signed token of one camera
(D1165). With it as `Authorization: Bearer` it calls `auth.mintSocketTicket(MEDIA_SOCKET_ROUTE)` and opens the socket, or the
data channel, with that ticket like any page.

- It reaches the live picture of that camera, and talk when the token allows it, with the same bearer on the talk
  request. Every other camera is `not-found`; recordings, clips and position commands are refused.
- The connection ends when the token does, with `bye credential-expired`. A new ticket needs a valid token.
  What its person loses meanwhile ends like on any connection.
- It counts among the connections of its person, and has a few places of its own, so that an app that uses all of
  them does not shut the notification out. Tickets and data-channel offers that wait are counted the same way: for the
  person, once for the app and once for all live views together. The totals of the hub apply to both.

**The values of a camera on the live protocol** (`media-session/stream-values.ts`, `value-clock.ts`,
`value-feed.ts`, `value-offsets.ts`, `value-offset-log.ts`,
[D1341](../decisions/adr-1341-a-value-shown-with-a-live-picture-stands-at-the-moment-its-own-picture-was-decoded.md)).
A box or a level belongs to one picture, so it gets a time on the timeline of the stream it is shown with. For now
the hub only measures: nothing of it is sent to the page.

- **Its time is the moment its picture was decoded.** `pipeline-analytics.frame-tracked` carries `capturedAt`
  (wall clock of the decoding node, from the inference payload) and `runnerNodeId`. The stream turns it into its
  own time with the clock of its pictures, the one sound is placed with. Never `timestamp`: that is the end of
  inference. No `capturedAt`: the time of the newest picture, never one made up.
- **One subscription, only while somebody watches.** `serveMediaSocket` is given the bus; `BusValueFeed` subscribes
  when the first live stream begins a run and gives the subscription back when the last one ends. Of a frame it
  reads the camera first, and one of a camera nobody watches is counted and left. `media value feed closed` says
  `subscriptions`, `openMs`, `delivered` and `used` as sums: once when the first subscription ends, then every ten
  minutes at most.
- **What is measured.** `media stream value offset`, tagged with the camera, per runner node: `behindMedianMs` (how
  far the values stand behind the newest picture; negative: ahead), `sinceRunMedianMs` (the placement minus
  `ptsBase + capturedAt - atMs`: how far the camera's clock has moved since the run began), `ahead`, `beforeRun`,
  `unstamped`, `values` and `windowMs`. A window begins with a value and ends 30 s later by the clock, or earlier
  with its run or its stream; `windowMs` is the time it really covers.
- **How often.** `ValueOffsetLog` is one for the process: a camera and node is written the first time, then only
  when its median moved by 50 ms from what was written last, and then once a minute at most. Opening the camera
  again or coming back from a recording writes nothing new. These lines go to the log of the plane, never through
  the line budget of a connection.
- **It never costs a picture.** A bus that refuses, a subscription that cannot be given back and a stream that
  cannot take a frame are written once (`media value feed failed`, `media stream values: placing failed, the stream
  goes on without`); the stream and the other viewers go on.

**Automatic quality on the live protocol** (`profile: 'auto'`,
[D1316](../decisions/adr-1316-automatic-quality-on-the-live-protocol-is-the-ladder-of-the-webrtc-view-and-climbs-only-on-a-link-that-proved-it.md)).
`media-session/auto-stream.ts` drives the `AdaptiveController` of the WebRTC view; `media-socket/quality-steps.ts`
says which steps a camera has and opens them. It starts on the lowest quality.

- **Only the link moves the steps** (`delivery-record.ts`): of the pictures made, how much had arrived half a second
  later, and how many were left out because the link was behind. Pictures left out because the PAGE did not confirm
  (slow, hidden) count only when something had its half second and has not arrived; else they are neither made nor lost.
- **Up** only when the link has confirmed 1.5 times what the next quality needs, beside the other streams of the
  connection. `link-probe.ts` finds out with filler (binary kind 7), which leaves only when nothing else waits. The first
  probe goes straight to the best quality it proved. After one that was too slow: 15 s, 30 s, then 60 s, one wait and one
  measurement for all streams of the connection. A probe never has over 768 KB on its way: a carrier ends the
  connection at 1 MB.
- **The keyframe of a step up** that was waited for is weighed too: when the proven speed takes longer for it than a page
  may owe pictures (`LIVE_UNCONFIRMED_MAX_MS`, 1.5 s), the pictures served go on and the step is left out like a refused
  one (`STEP_AGAIN_MS`). A link that is not measured says nothing. A probe stops at the speed it was asked for, so the
  next one for that step asks for `keyframe bits / 1.5 s` where that is more than the bitrate bar.
- **Down** by the rules of the WebRTC view. Under the lowest quality is the 360-line conversion, the same child as the
  WebRTC view's. While detection is slow it is not started: the picture stays, with `auto.why: detection-busy`
  until the brake lets go.
- **A change** is a `profile` and then a new `run`, at a keyframe; the old pictures flow until then. The camera's streams
  are read again for each.
- **On a recording** (`media-recorded/auto-quality.ts`) the ladder, its waits, the margin and the probe are the same
  (`auto-rule.ts`, `link-proof.ts`). It is fed with other facts: a quality needs what its footage weighs around the
  position (one group of pictures is read), and the link is behind for the time the reader had to wait for it, because nothing of a
  recording is left out. A position begins with `low`, or with the quality it stands at when that is in memory, and goes to the best
  quality the link proved at once. What was measured in the last 10 s holds for a seek or the end of a drag, less what the other
  streams need by then; after that the link is measured again. A stream needs the most of what it shows and of the quality it
  stands at or goes to, so streams that open together do not all count on the same room. Once the link fell behind, only the waits of the
  ladder lead up again, however often the page seeks. A measurement that ends while the pointer is moving changes nothing:
  under a finger the quality stays the smallest one. Where that one has no footage under the finger, another takes its
  place. The one that was on the screen when the drag began, and any that is not heavier, always may. A heavier one only
  when the last measurement of the connection has room for it, however old: nothing is measured during a drag, and a
  connection never measured has no room. Else the last picture is held; the next position that the
  smallest one has goes back to it. A lookup that failed changes nothing, also for the release of the drag.
  A quality that was not recorded there, cannot be read or cannot be played
  is passed over. A change of quality of the player itself waits while a `resume`, a `setRate` or a step is not answered yet, and none
  follows the end of the footage. The page is told as with live pictures: `auto { step, why }` on `opened` and `profile`, `codec-unasked` included.
  There is no 360-line step, and a filed clip has one quality.
- **What the page does:** it sends `view` with the `open` (under 240 pixels the lowest quality is kept), draws `auto.step`, and
  answers `auto.why: codec-unasked` with `accept { stream, yes, no }`, once for each codec named. It ignores filler. It asks
  for `auto` only when `welcome.features` has that word.
- Log: `media stream: automatic quality wants another step` with the numbers, `… stays, the step cannot be had`, `… stays, the keyframe is too heavy`,
  `… does not climb` with the reason, and `auto: { step, ups, downs }` on `media stream ended`. Those of a recording say `automatic quality of a recording`,
  and `… leaves a quality out` names the `quality` and the `reason` (`not-recorded`, `unreadable`, `slow-disk`, `no-room`, `not-shown`,
  `codec-unasked`, `codec-unsupported`), once until the reason changes or the quality was shown.

**A live picture the device cannot take is converted, the same way on both transports**
([D1293](../decisions/adr-1293-a-live-picture-a-device-cannot-take-is-converted-the-same-way-on-every-transport-and-starts-reduced-while-detection-is-slow.md)).
The table is there. `media-socket/codec-table.ts` reads it from the page's answers for exact codec
strings (`accept`), WebRTC from the offer; a string the page was never asked about is answered with
`codec-unasked`. Equal views share one ffmpeg child through `stream-broker/view-conversions.ts`.

- While a conversion starts, the socket shows the best lower H.264 stream the page takes
  (`reduced: conversion-starting`) and goes over at a keyframe: `profile`, then a new `run`. When
  it does not come, `profile` says that this is the picture: the lower stream with `reduced: null`, 360
  lines (next point) with `reduced: conversion-failed`.
- While the detection of the node is slow (`detection-brake.ts`), a conversion that would start now
  starts reduced (`reduced: detection-busy`): that lower stream, or 360 lines. The full one follows by itself.
  Log: `live conversions start reduced: detection is slower than normal`, one
  `live conversion starts reduced` per start, `live conversions start in full again`. It reads the
  counters of the runner every two seconds, from the moment the WebRTC server is given its conversions, also with no
  viewer: on after three readings in a row in which the cameras are slower and lose frames, off after half a minute
  of calm, two minutes that are not slow, or thirty seconds without anything to judge, and in any case after
  five minutes, with a rest of fifteen (D1309); `live conversions have no brake yet` means that one has run since
  before the normal was known.
- The broker of a conversion keeps its current GOP (`gop-attach/current-gop.ts`), so a second
  viewer starts at once.
- `scripts/hub/live-conversion-times.ts` measures openings and detection on a dev hub.

**A relay to another node is dialled `/muted-relay`.** The broker that relays a
camera from the node that owns it re-encodes nothing and re-times nothing, so the
live-edge rule and the span bound do not apply to that dial; the packet ceiling
does. It asks for no history. The dial of every other consumer is unchanged.

**Its sound comes on a dial of its own, `/sound-relay`**
([D1324](../decisions/adr-1324-the-sound-of-a-relayed-camera-has-a-dial-of-its-own-that-is-there-while-somebody-listens.md),
`rtsp/relay-sound-leg.ts`). What the camera has is asked once, when the relay is made and whenever its pictures begin again;
the sound is carried only while a WebRTC session or a listener of the live protocol is there. This dial never opens the
camera. An owner on an older version answers 404: the pictures go on without sound, and
`no sound from the node that owns this camera` says why, once. A camera whose pictures are pushed to its broker without RTP has no
sound in the restream, and so none here.

**A long-lived ring owns the backing store of every entry, and its budget
charges what an entry pins.** Node serves `Buffer.from` / `allocUnsafe` /
`concat` under 4 KiB as views of shared 8 KiB pool slabs — right for the
ingest path, where a packet is fanned out and forgotten within a tick, and
wrong for anything RETAINED: a 600-byte sub-stream NAL kept 60 s in a clip
ring, or a 1.3 KB RTP packet kept since the last keyframe in the pre-buffer
ring, pinned its whole slab and every short-lived packet beside it. On the hub
that was 550–980 MB of ArrayBuffers for ~150–250 MB of payload and a full GC
every 0.2–0.5 s, and neither `CLIP_RING_MAX_BYTES` nor `RTP_RING_MAX_BYTES`
could see it because both counted payload bytes. `stream-broker/stream-broker/owned-buffer.ts`
is the one place this is decided: `detachFromPool` (as-is when the buffer
already owns its ArrayBuffer, else one copy into `allocUnsafeSlow`) at
`EncodedRingBuffer.push` and in `captureRtpForPreBuffer`, and
`backingStoreBytes` in both budgets. Measured on the real ring code with the
hub's packet mix, 111 MB of payload cost 285 MB of ArrayBuffers before and
112 MB after. A new ring that keeps a buffer past the tick it arrived in goes
through the same helper; the asks and ring lengths are not the lever.

**A source packet is copied ONCE, and the copy is owned.** Since 2026-10-15 the
native readers (`rtsp-client.ts`, `rfc4571-reader.ts`) cut every packet out of
their socket buffer with `copyOwned` (`owned-buffer.ts`) instead of a pooled
`Buffer.from(subarray)`: the ring retains every video packet anyway, so the
pooled cut was copied a second time to own it — 15.1 + 14.8 MB/s on the hub's
load, two copies of every packet. Now `detachFromPool` is an identity for
them, and one allocation is shared by the fan-out, the ring, every session's
write queue and the restreamer's **keyframe cache**, which keeps a REFERENCE
(`detachFromPool(rtpData)`) where it used to `Buffer.from` every packet of
every keyframe AU and hold the copies for a GOP (`restream-keyframe-cache-no-copy.spec.ts`).
The cache stays: it is what primes a joiner when the ring is cold.

**The copy lands in a recycled slab, not a fresh allocation (D868).** One
allocation per packet was itself the cost: 12.2k mallocs/s of ~1.2 KB, 14.6 MB/s
of external memory, so V8 ran a mark-compact every ~4 s and the glibc arena
fragmented. Each broker now owns a `PacketSlabPool`
(`stream-broker/stream-broker/slab-pool.ts`): the readers cut packets into a
64 KiB slab (`packetAllocator`), and a slab is recycled once the structures that
RETAIN packets have let go of it — the source-RTP ring and the restreamer's
keyframe cache `holdPacket` / `releasePacket`, a WebRTC session holds the last
4096 packets it forwarded (`HeldPacketWindow`, werift's NACK history depth).
After 2 s with no hold the slab's memory moves to a fresh ArrayBuffer
(`transfer()`) and the old one is detached, so a view kept too long reads empty
instead of aliasing a newer packet. A consumer that keeps a packet past the tick
it arrived in (a new queue, a snapshot it replays later) takes a hold; caps keep
charging payload bytes and `BackingTally` the distinct slabs. The WebRTC send
path builds each outgoing packet once: werift's SRTP ciphers write header +
ciphertext + tag into one slice of an arena (`patches/werift+0.29.5.patch`) and
`H264Repacketizer` writes each fragment into an `OutputArena` slice; those
arenas are never reused, so they need no protocol. `[broker-mem]` reports
`slabs=<in service>/<free>` and `slabAllocs=<new ArrayBuffers since the last
line>`; a warm stream allocates none.

**The Annex-B plane is built only while something consumes it.** Every source
RTP packet is CLASSIFIED — what it carries, read from its payload headers by
`classifyRtpPacket` (pure, no allocation) — and that verdict is what the ring's
keyframe marks, the restreamer's AU flags and the input stats run on. NALs are
reassembled (`RtpDepacketizer.processPacket`) and pictures assembled only while
an encoded subscriber, a pipe client, a clip ring or an Annex-B-mode
restreamer exists (`StreamBroker.needsAnnexBPlane`). On the hub most brokers
have none — the RTSP restream (detection dials, the recorder, egress legs) and
the WebRTC RTP path are served from the source RTP — and the NAL copy plus the
AU concat were the two largest allocation sites of a process at 166–232 major
GCs a minute (7.8 + 7.0 + 2.0 MB/s of 50.2). The plane ARMS at the next
keyframe access unit after a consumer attaches, so the first `EncodedPacket` it
emits decodes, and IDLES (depacketizer and assembler reset, one log line each
way, `tags.deviceId`) when the last one leaves. Two things had to move with it:
the input stats (`inputFps`, `idrIntervalMs`, `packetCount`, bytes) are fed
from the RTP side while the native reader is up (`RtpPacketAuFlags.pictureStart`,
once per picture) and from `EncodedPacket`s otherwise — a camera nobody watches
through Annex-B must not read 0 fps — and the ring reads per-PACKET flags
(every fragment of an IDR carries them; it already marked one keyframe AU for
the lot) and trims once per keyframe mark. The push-rtp path classifies with
the same function; its flag-only depacketizer is gone.
`annexb-plane-lazy.spec.ts` drives it end to end over RFC 4571.

**An RTSP session corks once per ACCESS UNIT.** `RtspSession.writeInterleaved`
corked around every header + payload pair — one `writev` per packet per
session. It now corks on the first write of a picture and uncorks on the packet
that ends it (the RTP marker; every audio packet), with a `process.nextTick`
safety net so a marker-less camera degrades to one `writev` per tick and a
socket is never held corked across I/O. Backpressure sees through the cork:
`writableLength` counts corked bytes, so the `MAX_WRITE_BUFFER` gate and the
missed-keyframe close (D447) read the true backlog
(`rtsp-session-cork-per-access-unit.spec.ts`).

**A slow client loses whole pictures** ([D1245](../decisions/adr-1245-a-restream-is-cut-between-pictures-and-a-gpu-error-gets-a-new-device-context.md)).
Over `MAX_WRITE_BUFFER` (2 MiB) `PictureGate` first finishes the picture being
sent, then drops to the next random access picture, which goes out with the
parameter sets and SEI held for it. After a restart on a CRA or BLA the RASL
pictures are skipped: they refer to pictures this client never got. A picture with
a recovery point SEI counts as random access (intra-refresh streams have no other).
Where none comes at all, the client resumes at parameter sets after 100 pictures,
at any picture after 600 (`resumedWithoutKeyframe`). The picture
boundary comes from `rtp-picture-boundary.ts` (H.264 and H.265; any other codec
falls back to marker, timestamp and the caller's keyframe flag). Finishing a
picture stops at `MAX_PICTURE_BACKLOG` (8 MiB), where the picture IS cut inside
and counted. Audio is not gated by pictures. The `restream dropped packets` line
names each client (`clients[]`: consumer, purpose, packets and bytes dropped, `cuts`,
`picturesFinishedOverBacklog` — cuts that would have been inside a picture —
`picturesCutInside` and `resumedWithoutKeyframe`).

**The broker's heap is SHAPED, not only ceilinged.** The `stream-broker`
manifest declares `semiSpaceMb: 8` and `initialOldSpaceMb: 512`; why, what the
kernel does with them and how a grouped runner combines them is in
[`addon-lifecycle.md`](./addon-lifecycle.md#a-runners-v8-heap-is-shaped-by-the-manifests-it-hosts),
and `npm run bench:stream-broker-gc` is the opt-in regression bench that
spawns the real broker under the flags `runnerHeapFlags` computes. The
measurements of everything in this block, on a reproduction of the hub's load
(47 brokers, ~115 Mbps, 38 RTSP clients), are in
`sessions.md` (planning repo: sessions/sessions.md) under 2026-10-15.

**The broker keeps a second, audio-only ring beside the clip ring (planning#1172).**
`StreamBroker.setClipRetention` sizes both together; the audio ring (1 MiB cap)
holds the camera's compressed audio frames (RFC 3640 AAC depacketized from RTP,
raw frames from a push source, G.711 as-is), filled after the mute guards and
before any demand gate, never decoded, stamped with the wall clock so a window
chosen from the video's `coverage` selects the same moment. Opus is refused as
`codec-unsupported`. `event-audio-clip.ts` turns a window of it into `audio/mp4`
through an injected ffmpeg spawn; every refusal is a typed `audioOmitted`.

**The broker's `EncodedPacket` is one ACCESS UNIT — one picture — never one
NAL.** `stream-broker/stream-broker/access-unit-assembler.ts` groups the
depacketizer's NALs by RTP timestamp and marker bit (the marker flushes on the
spot, so a single-slice stream pays no latency; a timestamp change closes the
picture of a marker-less camera; a redial flushes the last one), welds the
parameter sets onto the keyframe picture they precede, and keeps a prefix SEI
inside its picture. Every consumer judges the packet as a picture: `keyframe`
is where a clip ring widens to and where a pre-roll window may start, the
stats count pictures per second and time the GOP from one keyframe picture to
the next, and the WebRTC delivery meter sizes its window on that GOP. Before
this, a 3-slice camera read 75 fps at 25, an 8–34 ms "IDR interval", a clip
widened to the last IRAP slice (a third of the picture, no parameter sets),
and a prefix SEI inherited the welded VPS/SPS/PPS. The source-RTP plane has
the same rule under a different name: `rtsp/rtp-access-unit-tracker.ts`
classifies each packet by what it CARRIES (`RtpPacketClass`, read from the
FU/AP headers, not from the NAL that completed) and carries the keyframe
verdict across the whole picture, so the restreamer's keyframe cache holds
every fragment of a fragmented IDR and a backlogged RTSP client misses
`MAX_MISSED_KEYFRAMES` PICTURES, not IRAP packets. `captureRtpForPreBuffer`
was already AU-aware (one mark per AU) and is unchanged.

**A consumer that needs an encoded stream ACQUIRES one; it does not keep a stream
of its own** ([D67](../decisions/adr-0067.md), [D69](../decisions/adr-0069.md)).
`streamBroker.acquireEgressTranscode` is THE ffmpeg primitive: a structured
encode plan in, a dialable RTSP url plus a refcounted `pipelineKey` out, with
the argv from the one builder in `@dominevo/types` and decode hardware from the
decoder addon's per-node probe. Four properties, each of which is the fix for
something that happened:

- **Exact-match sharing, never fuzzy.** Identical arguments reach one child;
  different arguments reach different children, which is accepted. Merging
  nearly-identical requests would make the stream you receive a function of who
  else is watching and in what order they arrived.
- **The handle is IMMUTABLE.** There is no `reconfigure` — a consumer whose
  requirements change releases and re-acquires. A mutable shared handle is what
  made Alexa's old `derived:alexa-<id>` a co-tenant hazard: it was a *publicly
  selectable* camStream, so a browser viewer could attach and one consumer's
  downgrade dragged them all to 360p.
- **Three transports, and the transport is part of the sharing key.** `dial` is
  an elementary Annex-B bytestream into a restreamer the consumer dials, with
  audio on a separate RTP sidecar; `push` is MPEG-TS demuxed straight into a
  locally published cam stream, audio in-band as AAC; `fragments`
  ([D80](../decisions/adr-0080.md)) is a fragmented MP4 cut into an
  initialisation segment plus `moof`+`mdat` units on a subscribable in-process
  plane, audio in-band as AAC because HKSV accepts nothing else. Same encode
  parameters down different transports are different children — excluded from
  the key, whoever acquired first would decide the transport for every later
  sharer. `fragments` is reachable only through `acquireFragments`, never from
  the cap request: its consumers hold a live object, not a url.
- **A holder that dies without releasing leaks a child** until the broker
  process restarts. There is no lease TTL, on purpose: a TTL a live consumer
  fails to renew kills a working stream, and there is no renew method. Every
  holder is expected to release on its own failure paths.
- **A COLD acquire is on the client's critical path, so it is pipelined and it
  does not re-pay a dead backend.** Two defects composed into a re-offer loop on
  101: a browser watchdog re-offers every ~5 s, the leg only acquired after the
  DTLS wait, and the child then spent ~3 s dying on `-hwaccel vaapi` before its
  software retry — attach at +3-5 s, viewer already gone, next session cold
  again. Both halves are fixed and each is a rule:
  - **The acquire starts at the ANSWER**, in parallel with ICE and DTLS
    (`AdaptiveSession.prewarmTranscodeEgress`), because `needsTranscode` is
    final as of the `Codec negotiated` line. Only the acquire moves — the
    ATTACH stays behind DTLS, since `sendRtp` drops before the transport
    connects. Ownership of an unclaimed prewarm is a synchronous
    read-and-null-out, so exactly one of the feed and the teardown releases it;
    the primitive has no TTL and the widened window is precisely when a viewer
    gives up. A prewarm that lost a race with the source dial is retried at feed
    start, never turned into a closed session.
  - **A decode backend that fails in the broker RUNNER is quarantined
    process-wide**, not memoised for a minute — see
    [Decode](#decode) for the numbers and the escalation.
- **A stream this broker minted is `brokerOwned`, and the catalog sweep skips
  it.** `reconcileDeviceCatalog` retracts anything registered here and absent
  from two of the provider's `stream-catalog` pulls — and a provider catalog can never
  contain a broker-owned synthetic, so its absence is that stream's PERMANENT
  state, not a removal. Both publishers have now been swept out from under a
  live consumer: the 618 `derived:sub-cropped` bug, and every Alexa egress on
  587, 13 s in, refcount still 2 and ffmpeg still encoding into a sink whose
  broker was gone. The flag is internal — not in the cap-wire schema, so a cap
  caller cannot make its own publication un-sweepable.
- **A PUBLISHED stream is always reattachable.** The push sink resolves its
  broker per packet because the broker is created on demand — which was only
  ever true for the FIRST consumer, since `retractCameraStream` deletes the
  record `ensureBroker` needs. `ensureBrokerForWebrtcSession` now recreates the
  broker of a stream still published here, so an attach never fails with "No
  broker for stream" against a live egress. `derived:*` stays excluded:
  recreating one there yields a push broker with no feeder ("push source
  stalled"). A recreated broker is RE-PRIMED with the audio declaration the
  demuxer makes once at the child's start, and the sink's RESOLVED/DROPPED pair
  re-arms per generation — a recovery nothing announces reads exactly like the
  outage continuing.

**A DERIVED stream's audio is decided by its carrier, and an uncopyable track is
re-encoded — never dropped** ([D155](../decisions/adr-0155.md)). A derived stream
is an MPEG-TS on stdout, so `-an` (`audio: 'passthrough'`, correct for WebRTC)
loses the track; that was fixed in July and the track stayed missing anyway,
because `-c:a copy` clears the MUXER and not the DEMUXER. ffmpeg accepts a
`pcm_mulaw` copy into `-f mpegts`, warns, and writes stream_type `0x06` —
`MpegTsDemux` adopts an audio PID only for `0x0f` (AAC) or `0x03`/`0x04` (MP2),
so the broker is never told it has audio and its probe reads `audio: null`
forever, exactly like a camera with no microphone. The whole fleet speaks G.711,
so **no `derived:*` stream had EVER carried audio**; it surfaced only when camera
618's motion/audio profile was pointed at one. `resolveDerivedAudio` now copies
only an already-AAC source and re-encodes everything else (including an
unobservable codec — the unknown must not resolve to the branch that mutes the
camera) to mono AAC, reported once per feeder spawn with `tags: { deviceId }`.

**The decoded audio-chunk plane carries the SOURCE rate, and the one consumer
that needs more resamples next to itself**
([D450](../decisions/adr-0450-the-audio-plane-carries-the-source-rate-and-the-one-consumer-that-needs-more-resamples-next-to-itself.md)).
`subscribeAudioChunks` / `pullAudioChunks` is the poll-based plane the
ANALYZER drains per camera (the orchestrator did until D461, below) and
windows to ~1 s; it is the only consumer of `AudioRtpDecoder`'s output (the
WebRTC PCMU egress forwards the G.711 RTP payload, the Opus egress decodes
μ-law on its own). Until 2026-09-11 the decoder upsampled the fleet's G.711 to
16 kHz f32le at the source — 8× the source bytes — and the plane crosses
hub-main four times, so 22 cameras cost ~85 MB/min per leg. Now a native
G.711 camera's chunks are 8 kHz (`sampleRate` on every chunk is the
contract), the classifier's `resampleMono16k` brings a window to 16 kHz next
to the model, and the level is metered on the source samples. The codec
session (AAC/Opus) still targets 16 kHz because its PCM also feeds the live
Opus egress.

**And it carries the SOURCE BYTES, to whoever declared it can read them**
([D455](../decisions/adr-0455-the-audio-plane-carries-the-source-bytes-and-only-to-a-consumer-that-declared-it-reads-them.md)).
D450 left one expansion standing in front of the transport: each G.711 byte
still became a 4-byte f32le sample in `AudioRtpDecoder`, so every leg carried
four times the source — 37 KB per one-second window, 49 MB/min on the analyzer
leg alone. `AudioRtpDecoder` now buffers the CODED payload
(`format: 'pcmu' | 'pcma'`, one byte per sample) and the consumer expands.
`format` is optional on the wire and **absent means `f32le`**; a coded window
reaches only a subscription whose `accept` named that format
(`AudioSubscribeOptions.accept`, the D448 negotiation shape), so a consumer
from an older bundle is served exactly what it always was — `AudioChunkPlane`
expands for it, once per fanout, shared by every subscriber that needs it.
`expandAudioChunkToF32le` in `@dominevo/types` is the ONE place a coded window
becomes floats; both addons bundle the bare entry, so the lever ships with
`dominevo deploy`. `AudioWindowAccumulator` declares `accept: ['pcmu','pcma']`
and expands at FLUSH, so the analyzer cap's `AudioChunkInput` is unchanged and
stays f32le — which is what makes this safe while the analyzer runs on three
nodes. Measured: the expansion costs 11.6 µs per one-second window per camera
and is MOVED, not added (the decoder paid 12.3 µs for the same work) —
`scripts/bench-audio-g711-expand.mts`.

**The ANALYZER pulls, and the orchestrator keeps only the policy**
([D461](../decisions/adr-0461-the-analyzer-pulls-its-own-audio-and-the-broker-reaps-a-queue-nobody-drains.md)).
Until 2026-09-11 the plane crossed hub-main FOUR times because
`pipeline-orchestrator` drained it, windowed it and pushed it back out —
a process that neither produced nor consumed the audio. D455 could therefore
only reach the two legs BEFORE the relay: the accumulator, the one consumer
that could declare `accept`, had to expand before forwarding, so legs three and
four stayed on f32le at ~49 MB/min each. Poller, accumulator and the result
event now live in `audio-analyzer`, which opens its own `subscribeAudioChunks`
under an `audioAnalyzer.attachDevice` / `detachDevice` pair pinned to the
analyzer node; the subscriber IS the decoder, so both surviving legs stay
coded and the negotiation needs no third party. Composed with D455 the plane
goes from ~196 MB/min to ~25. The orchestrator still owns every question about
WHETHER and WHERE — the binding gate, `audioMode`, the on-motion window, the
audio-track probe, the node assignment, the settings read — and the watchdog's
`audio` stage is fed from `PipelineAudioInferenceResult` rather than from a
chunk it no longer sees. The poll RATE is now a property of the boundary it
crosses (200 ms same-node, 500 ms across the mesh, both named on the `audio
attached` line), because the loop moved to the consumer's side.

**A queue nobody drains is reclaimed by the broker, not trusted to its owner**
(D461). `AudioChunkPlane.subscriberCount` is what `hasDemand()` reads, so an
abandoned subscription does not merely leak a FIFO — it pins the source dial
and the decode session open for the broker's whole life. Now that the
subscriber is a process the orchestrator does not supervise, a subscription not
pulled for `AUDIO_SUBSCRIPTION_IDLE_MS` (120 s) is released and NAMED
(`audio-chunk subscription REAPED — nobody drained it`) and demand is
re-evaluated. The sweep rides `fanout` on a quarter-lease cadence: the plane
has no clock, and a dead consumer costs something exactly when there is a chunk
to queue for it.

A window whose next chunk carries a different `sampleRate`, `channels` **or
`format`** is DROPPED and named (`audio stream format changed — partial
window dropped`, `droppedMs`); the first format of every subscription is a
line (`audio stream delivering`, now carrying `format`), the plane says what
each subscription is being served and whether it forced an expansion
(`audio-chunk subscription serving`, `expanded`), the analyzer says what it
received and whether it resamples (`audio window format`), and the broker's
`native: audio decoder initialized` carries `planeSampleRate` +
`planeFormat` — the audio decision of a relay is never silent (D427).

**The plane's AMPLITUDE is ITU-T G.711, and the day it became so is named**
([D459](../decisions/adr-0459-one-g711-one-amplitude-and-the-instant-it-changed-is-named.md)).
Until 2026-09-11 the same decoder's tables produced μ-law at exactly 1/4 of the
standard's value (−12.04 dB) and A-law at exactly −1/8 (−18.06 dB, sign
inverted), while `g711-mulaw.ts` — the Opus egress, *what the operator hears* —
decoded the identical bytes correctly. So the audio you heard was right and the
audio the classifier and the dBFS meter measured was 4–8× quieter, on every
native G.711 camera. AAC/Opus sources went through the `audio-codec` cap and
were never affected. `AUDIO_SCALE_EPOCH_MS` and `G711_SCALE_CORRECTION_DB`
(`packages/types/src/audio/audio-scale-epoch.ts`) are the one place the instant
and the two per-law factors live; **they are there to EXPLAIN a step, never to
apply a gain** — nothing rescales a sample and no stored history was rewritten,
because the chunk never carried the codec and a row therefore cannot say which
of the three corrections is its own.

**The re-calibration half is
[D460](../decisions/adr-0460-a-dbfs-constant-says-which-meter-it-was-read-off.md),
and it turns on provenance rather than on which population is bigger.** The
codec census (19 PCMU, 5 AAC, 1 L16, **0 PCMA** — so one live factor, +12.04 dB)
came from `audio: track detected {codec=…}`, a log line that had been there all
along. After the epoch there is only ONE population, so a shared constant no
longer serves two scales; what is left is a question about where each number
came from. A constant that STATES a property of the scale (`-55 dBFS is near
silence`) was correct before and after and is not shifted — the 6 always-correct
cameras are the standing proof — while a constant MEASURED through the old
decoder is restated with `ituDbfsFromPreEpoch`. Exactly one qualifies:
`NC_AUDIO_DB_OFFERED`, −55 → −43. Every dB constant now declares its era
(`@dbfs-era`, enforced by `scripts/check-dbfs-era.ts`).

Still outstanding, and deliberately: the values an OPERATOR authored
(`NcAudioCondition.dbThreshold`, `RecordingTriggers.audioThresholdDbfs`,
per-device `audioMarkerMinDbfs`, the viewer's per-grid `audioDb`) are declared,
not migrated — a rule has no single camera, a migration cannot read a log line,
and +12.04 dB is a hypothesis about what the operator meant. `native: audio
decoder initialized` (now `tags: { deviceId }` + `preD459LevelDeficitDb`) is the
line that says which law a camera speaks, per camera. `classificationMinScore` /
`minConfidence` are NOT re-scalable in any direction and must be measured.

`getStreamWithCodec` is the older, `EncodeProfile`-free sibling and is unchanged;
prefer the primitive for a NEW consumer, because its request has no raw-flag
escape hatch and therefore no way to silently fork the shared child.

Placement is a CALLER-side `nodePin`. `stream-broker` is `placement: "any-node"`
and `classifyCapRoute` serves an unpinned call hub-in-process, so today every
transcode lands on the hub — what still has to be true before one genuinely runs
elsewhere is in D68.

## Clip playback: two paths behind one pointer

A vendor clip (`videoclips`, D549) is another POSITION of the recorded source
pointer — same WebRTC track, same control protocol, file-relative axis
([D575](../decisions/adr-0575-a-clip-is-another-position-of-the-recorded-source-pointer-behind-a-file-backed-feeder-and-a-file-that-cannot-be-indexed-is-refused-by-name.md)).
Since
[D597](../decisions/adr-0597-a-clip-plays-from-a-stream-forward-only-and-the-broker-dials-the-providers-listener-because-the-framework-has-no-addon-to-addon-byte-transport.md)
it has two feeders behind `playClip`, and `recorded/clip-path-choice.ts`
decides which ONCE, logged with its reason:

- **STREAM** (every profile since D599, whenever the broker has a dial): the
  provider's forward-only fMP4 (`/clip-stream/…`, written from the first muxed
  byte) is dialled on a one-shot loopback URL from `videoclips.dialClipStream`,
  demuxed incrementally (`recorded/fmp4-stream-demux.ts`) and PUSHED by
  `recorded/clip-stream-feeder.ts`. First frame at the first fragment
  (183–284 ms measured, flat across clip length); a seek behind the head is
  refused by name; duration is `null` until the stream ends.

  **Sound rides the same stream**
  ([D600](../decisions/adr-0600-a-clip-stream-carries-sound-transcoded-by-the-provider-and-the-broker-only-frames-and-paces-it.md)).
  The camera stores AAC and no WebRTC session speaks it, so the PROVIDER
  transcodes — the one ffmpeg it already runs gains `-f aac -i pipe:3` and
  encodes to the codec the broker named on the dial (`audio`), answering
  `servedAudio` beside `served`. `opus` rides in MP4; `pcmu` rides in **MOV**,
  because ffmpeg's MP4 muxer refuses `pcm_mulaw` outright. Doing it there
  rather than here is what keeps this hop a byte copy: an mp4 Opus sample IS
  an RTP payload, and µ-law is only re-cut into 160-byte frames
  (`recorded/clip-stream-audio.ts`). The broker decodes nothing.

  Three rules, each of which is a bug if it is missing and inaudible in a unit
  test: both tracks are anchored on ONE origin in the demuxer (per-track
  anchoring erases the A/V offset); the feeder runs ONE `MonotonicClock` and
  converts to each track's RTP rate (two clocks re-base on their own last
  output, so each seek leaves them a frame further apart — three seeks
  measured 900 ms); and audio whose moment has passed by more than 120 ms is
  DROPPED and counted, never burst. A clip that plays silent says which of six
  reasons it is, on the `clipAudio` control message and on the log line.
- **FILE** (`high`, or a broker with no dial): one bounded by-handle fetch of
  the whole clip (`videoclips.readClipBytes`), `stbl` indexed, pulled by the
  recorded feeder — free seeking, either twin. First frame after the last
  byte (0.8–3.6 s measured, growing with the clip).

**The stream's SOURCE decides what its controls can promise, and the two
vendors on this fleet are two orders of magnitude apart**
([D616](../decisions/adr-0616-a-hikvision-clip-arrives-at-realtime-so-the-seconds-before-the-first-frame-are-ours-the-rate-ladder-is-declared-and-the-camera-s-one-slot-is-held-by-the-provider.md)).
Reolink's cmd-5 transfer lands a whole clip at 49–62× realtime, so the pacer
has it all in hand and every rate on the ladder is deliverable. A Hikvision
RTSP replay arrives at **1.01×** (176 access units in 14.27 s at 12.5 fps,
1436), so the pacer eats `rate` seconds of media per second while the socket
supplies one and anything above 1 drains a buffer the rest of the clip was
never in. That is why `CLIP_PLAYBACK_OPTIONS` has a THIRD envelope,
`realtimeStream`, whose ladder stops at 1 — the honest answer to a rate a
transport cannot deliver is the declaration (D612), never a pacer that promises
and stalls. A pacer that runs dry now says so once per run
(`clip-stream:starved`); before that, the only evidence was the PROVIDER's
`peer-stalled` ten seconds later, which names the wrong end of the pipe.

A provider whose clips come off a realtime replay also pays its cost in the
FIRST frame, and most of what it paid was ours rather than the camera's: 222 ms
of RTSP handshake against 1 301 ms of holding access units for a rate probe and
2 793 ms inside ffmpeg (its own input probe, `frag_keyframe` waiting out a 4 s
GOP, and the AVIO buffer sitting on the init segment). All three are addressed
in the provider; D616 has the numbers.

Why the broker dials the provider's own listener and not the hub-proxied
route: the data-plane listener is loopback behind a hub-only secret, the hub
proxy takes only user credentials, and `ctx.api.<cap>.subscribe` is refused on
the addon caller. When this was built the framework had no addon→addon byte
transport at all, so the dial is the restream precedent
(`getStreamWithCodec`) one addon over; `ctx.peerBytes` now exists
(see below) and this stream deliberately does not migrate onto it. D9/D18 holds
by shape: compressed bytes, one TCP stream, the backlog bounded at the file
path's ceiling and the socket paused above it (D447 on the consuming hop).

## An addon fronting the user's own backend: `ctx.dataPlane.proxy`

`ctx.dataPlane.proxy({ prefix, access, target: () => url | null, allowLoopback?, idleTimeoutMs? })`
serves a prefix whose handler is a streaming reverse-proxy to an
operator-configured upstream ([D1115](../decisions/adr-1115-an-addon-reaches-a-users-own-backend-through-ctx-dataplane-proxy-the-framework-judges-and-pins-the-target-address.md)).
`target` is read on every request. The framework resolves the hostname, judges
every address (loopback only with `allowLoopback: true`; link-local, unspecified,
metadata and multicast never; private LAN allowed) and connects to the pinned
address with the original `Host`/SNI. Hub credentials and hop-by-hop headers
never reach the upstream; bodies and SSE stream. Errors are typed JSON
(`backend-not-configured` 503, `backend-timeout` 504, `backend-unreachable` 502,
`backend-refused-target` 403). Code: `packages/system/src/http/upstream-proxy.ts`
and `upstream-target-policy.ts`.

The hub also refuses a non-canonical data-plane sub-path (a `.`/`..` segment,
encoded or not, an encoded `/` or `\`, a backslash, a NUL) with 400 before it
judges `access`, and forwards the canonical path
(`server/backend/src/api/data-plane/canonical-path.ts`).

## A request the plane answers before its body ended

A plane may refuse an upload before it has read it (too large, not allowed). The
sender must still be able to read that answer, and a sender that writes its whole
body before it reads gets a connection reset instead if anyone closes on it, or
stops reading it, while it is still sending. Two rules follow, both in
`packages/system/src/http/discard-request-body.ts` (`discardRequestBody`):

- **The body is taken to its end and dropped, never paused and never closed on.**
  Three limits stop it early, and only they cut the connection: silence, total
  time, total bytes. A body that ended leaves the connection clean for the next
  request, and no limit can fire on it afterwards.
- **The hub's proxy does the taking** (`proxyToUpstream`,
  `packages/system/src/http/reverse-proxy.ts`). As soon as the upstream's answer
  has been relayed and the client is still sending, the proxy closes the upstream
  connection and drops the rest itself (`EARLY_ANSWER_DISCARD_LIMITS`: 10 s of
  silence, 2 minutes, 256 MB), then logs `data-plane proxy: cut a request body
  that outlived its answer` if a limit ended it. It cannot leave the rest to the
  upstream: a Node client request whose response has ended is never told its
  socket drained, so the pipe stops for good at the first backpressure. An
  upstream that answers early therefore sees its request aborted, never the
  rest of the body.
- **The answer is ended at once, the body is taken afterwards.** A second kind
  of sender stops at the refusal and waits for the answer to END; an answer
  with no declared length ends with its last chunk, so holding the end back
  until the body is over made that sender wait out the silence limit. The proxy
  ends the answer as soon as the upstream did. On a connection that is kept,
  Node lets the request go on arriving after its response finished. On one that
  is to be closed (the upstream answered `Connection: close`) Node closes at
  once, which resets a sender still writing: for the time of the discard the
  proxy holds that close back and makes it when the body is over. It also keeps
  the server's idle keep-alive clock from closing a body that is still arriving,
  and treats the connection closing as the sender having left (a request whose
  response has finished is no longer told).

**Whose limits govern.** Behind the hub, the hub's: every client request reaches
a plane through the proxy, which closes the upstream connection as soon as the
early answer is relayed, so the plane's own discard ends there and the sender is
bounded by `EARLY_ANSWER_DISCARD_LIMITS`. The artifact plane's own limits
(`ARTIFACT_DISCARD_LIMITS`: 5 s, 1 minute, 64 MB past the refusal) apply to a
sender that reaches its listener directly; there it writes the 413 whole, with
its length declared, and ends the response when the body is over. Its line
`artifact upload refused: the connection closed before the body ended` is
therefore the normal end of every refused upload behind the hub, not a sender
that went away. A plane that answers early and then closes its request by hand
is still covered by the proxy, unless its close reaches the hub before its
answer does.

## WebSocket upgrades on a served data plane

A `ctx.dataPlane.serve` endpoint may declare `websocket: true` together with an
`upgrade(req, socket, head)` handler
([D1133](../decisions/adr-1133-an-addon-data-plane-carries-websocket-upgrades-hub-local-only.md)). The hub's single `upgrade` listener
(`server/backend/src/main.ts`) hands `/addon/<id>/<prefix>/...` to
`api/data-plane/addon-ws-upgrade.ts` after the `/trpc` branch and before the
re-emit fallthrough. The branch applies the same rules as the HTTP path: the
foreign-Origin refusal (D707), the canonical sub-path, `DataPlaneRegistry.match`,
and `authorizeAddonBearer` on the session cookie or `Authorization` header with
the endpoint's `access`. It strips client `x-dominevo-*` headers, injects the
listener secret and the principal headers, and
`proxyUpgradeToUpstream` (`packages/system/src/http/reverse-proxy.ts`) opens
the upstream upgrade: on `101` the raw sockets are piped both ways and either
side's error or close tears down the other; any other answer is relayed as HTTP
and closed. A refusal (401, 403, 404, 400) is a minimal HTTP reply on the raw
socket, always logged with its reason. An endpoint without `websocket: true`
gets 404. Only a hub-local data plane is served: an agent-hosted addon gets no
upgrade path, and `ctx.dataPlane.proxy` keeps stripping `upgrade`.

A page that cannot send the cookie or a header (the desktop viewer, a browser on
another origin) opens the socket with a ticket
([D1184](../decisions/adr-1184-a-web-client-off-the-hub-origin-opens-an-addon-socket-with-a-one-shot-route-bound-ticket.md)):
`auth.mintSocketTicket({ addonId, prefix })` runs the route's own access and
feature check and returns a one-shot, 30-second ticket bound to the caller and
that route (`auth/socket-ticket-store.ts`); the upgrade redeems `?ticket=` in
place of the bearer and strips it before the addon sees the URL.

From origin `null` (a local file) only a ticket counts, on every addon socket. An endpoint that
serves many cameras on one socket declares `mediaReach: { end, offer? }`
([D1292](../decisions/adr-1292-a-socket-for-many-cameras-is-admitted-once-and-every-open-is-judged.md)):
TLS only, a ticket only from another origin, the cameras of the caller stamped on the request
(`mediaConnectionStampOf`), and `end(connectionId, reason)` called when the hub ends it. With `offer`
it also takes a WebRTC data channel, stamped the same way: `auth.openMediaChannel` hands the offer over
(`packages/system/src/http/offer-upstream-connection.ts`).

An endpoint that serves HTML for the hub's own pages to frame sets
`frameable: true`: a data-plane reply bypasses the D425 frame policy, so the
proxy drops the upstream `X-Frame-Options` and CSP `frame-ancestors` and sets
`frame-ancestors 'self'`.

## Addon → addon bytes: `ctx.peerBytes`

Three planes carry media, and until 2026-09-23 only two of them existed for an
ADDON. `dataPlane` lets an addon serve the HUB (loopback listener, per-listener
secret only the hub presents, hub reverse-proxies with user auth in front). A
cap method lets an addon call another addon, but it is a unary envelope — a
base64 payload is held whole (~1.33×) in the producer AND in the caller, which
is why every byte-carrying cap method has had to name a bound and refuse above
it.

`ctx.peerBytes` ([D613](../decisions/adr-0613-an-addon-reaches-another-addons-bytes-through-a-framework-transport-the-producer-offers-one-body-and-a-ticket-never-crosses-a-node.md))
is the third. Read that record before using it; the shape in one paragraph:

- **The producer OFFERS; a consumer cannot address a producer at all.** There is
  no `dial(addonId, path)`. `peerBytes.offer(...)` (or `offerBuffer` /
  `offerFile`) mints a one-shot loopback URL, usually returned as the answer of
  a cap method the producer already gates. Consent is per-request and stays
  with the addon that owns the bytes; the hub's data-plane secret is untouched.
- **One offer is one body and one take**, 30 s TTL, 64 outstanding, `HEAD`
  consumes nothing, a replay is `offer-used`. That bound is also what stops
  this becoming the frame pipe D9/D18 forbid.
- **Same HOST only.** The ticket carries the node it was minted on and `open()`
  refuses `cross-node` by name WITHOUT dialling — a runner's node id is
  `<hostNode>/<runnerId>` and the comparison is on the host part. Device
  providers run on agents, so this is a live branch; widening it means exposing
  an addon listener on a routable interface and is the operator's decision.
- **The producer writes no chunk the socket has not taken** (D447): `write()`'s
  return honoured, `drain` awaited, a peer that takes nothing for 15 s cut,
  every exit logged with `tags: { deviceId }`.
- **The body is handed over PAUSED.** That is the whole reason `open()` is in
  the framework: Node flushes what it already holds on the tick a `data`
  listener attaches, before the consumer's own continuation — the bug that ate
  the head of every clip stream with fourteen green tests (D597).

`videoclips.offerClipBytes` is the first user: the clip export streams a
camera's clip straight into the export file, so the 50 MiB inline refusal on a
long `high` twin no longer applies (the remaining bound,
`VIDEOCLIPS_MAX_OFFER_BYTES`, bounds what the PROVIDER holds — nothing on
Hikvision, one plain copy on Reolink).

The restreams and the clip dial are NOT migrated. They are long-lived streams
with richer per-request contracts; what they should give up, if anyone touches
them, is their private copies of the token/TTL/sweep/bound machinery.

## Node streams between two nodes: `ctx.nodeStreams`

`ctx.peerBytes` is one body and one take, on the SAME host. A long-lived duplex
byte session between two nodes (a terminal to a host an agent reaches) is the
node stream ([D1172](../decisions/adr-1172-a-node-stream-is-a-duplex-byte-session-between-two-nodes-spliced-by-the-hub-and-opened-only-by-an-offer.md)).
Use `peerBytes` for a body that is produced once and read once; use a node stream
for a session that carries bytes both ways until one end ends it.

- **An end OFFERS; the peer opens against the offer.** `nodeStreams.offer(...)` is
  returned from a cap method the addon already gates. `nodeStreams.open(offer)`
  asks hub-main for two one-use tickets, 15 s each, and nothing is reachable that
  was not offered.
- **The hub splices.** Both ends dial the hub's `/_kernel/node-stream` route from
  their own addon process, with the ticket as a bearer token. Hub-main terminates
  both sockets and pipes them. Bytes never ride the mesh socket.
- **Auth is two checks, neither a client certificate on the hub port.** The dialler
  compares the hub certificate's fingerprint, carried in the ticket, before it
  writes a byte. The hub checks a dial proof signed with the dialling node's mesh
  key against the leaf it recorded for that node. A forked addon asks its node's
  main process for that signature over the UDS, and the main process signs only
  what it delivered or what is rate-limited.
- **Bounded and never silent.** Control frames are capped at 1 KiB, binary frames at
  1 MiB, and the bounds table is in D1172. Every session ends with one reason and
  is logged with `tags: { nodeId }`.

Nothing outside the kernel node-streams tree and the hub route names the route or
the `$node-streams` service:
`scripts/check-node-stream-route-single-owner.ts` enforces it.

## A held terminal shell (Net tools)

The Net tools terminal socket does not own its shell
([D1185](../decisions/adr-1185-a-dropped-terminal-socket-detaches-the-shell-and-the-hub-holds-it-for-a-grace-window.md)).
A socket that drops without a `{type:'close'}` control detaches it: the addon holds the
shell for one hour (no idle rule ends a shell while a socket is attached; an attached socket is pinged every 30 s and cut when a ping goes unanswered, so a device that vanished is detached too), keeps the last 256 KiB of output in a ring (oldest dropped, no
backpressure to the pty), and `?sessionId=` re-attaches, replaying the ring as binary
frames then `{type:'attached', replayedBytes, truncated}`. A new shell announces itself
with `{type:'session', sessionId, graceMs, tailBytes, limits}`. One attachment at a time;
a new attach sends the old socket `taken-over`. Limits (3 per host, 4 per user, 8 on the
hub) count held shells too; refusals are `session-gone`, `session-not-yours`,
`too-many-terminals-host`, `-user`, `too-many-terminals` and the existing host-key and sign-in reasons. The owner
lists and ends shells with `net-hosts.listMyShells` / `closeShell`. Nothing is persisted.
Code: `packages/addon-net-tools/src/hub/terminal.ts`, wire protocol
`src/shared/terminal-protocol.ts`.

## Who is watching: `getLiveViewerCounts`

`streamBroker.getLiveViewerCounts` answers "how many people watch this camera
live right now" for every camera in one cheap call (no I/O — it walks live
session maps). The definition is one pure module,
`stream-broker/live-viewers.ts`, and it is a POSITIVE classification, because
most consumers of a broker are the system itself:

- **Counted:** WebRTC sessions of a viewer kind (`webrtc-browser`, `-app`, `-nce`,
  `-whep`, `alexa`, `homekit`) whose track is on the live edge, and RTSP
  restream clients that reached PLAY and are not ours.
- **Not counted:** every other consumer kind (`recording`, `pipeline`,
  `snapshot`, `warmup`, `derived-broker`, `unknown`); a recorded-playback
  WebRTC session; an RTSP dial that declared a purpose (`/muted-detection`, `/muted-relay`,
  `/recording`, `/sentry`), the muted decoder loopback, a `User-Agent` of ours
  (`recorder…`, `decode…`, `dominevo-…`, `prebuffer`), or any peer on the
  loopback (snapshot, grid compositor, the HomeKit ffmpeg leg).
- **No counter to leak:** WebRTC reads `BrokerWebrtcServer.sessions` (the map
  `cleanupSession` empties on every teardown, including the peer vanishing);
  RTSP reads each session's own `playing && !closed`. An unknown RTSP client
  from another host counts as a viewer — add a new internal puller's
  `User-Agent` prefix to `INTERNAL_RESTREAM_AGENT_PREFIXES`.
- One session or connection is one viewer: two tabs on one camera read 2.

## Who is attached: `listDeviceConsumers`

`streamBroker.listDeviceConsumers({ deviceId })` lists EVERY consumer of one
camera, attributed, across the profile and derived brokers, the egress legs and
the planes that hold no broker (Watch JPEG sessions, talk leases). It reads live
state only; there is no registry of consumers.

- **A consumer declares itself at its ONE attach point.** A dialled (RTSP)
  consumer sets `FfmpegInputPlan.consumer`; the one ffmpeg builder writes it as
  `-user_agent consumer/<kind>/<owner>/<label>` (`@dominevo/types`,
  `consumer-declaration.ts`) and the restream server reads it back
  (`rtsp/restream-attribution.ts`). The ONVIF front, which proxies raw RTSP,
  writes the same header. The prefix is not an internal-agent prefix, so
  declaring never changes whether a dial counts as a viewer.
- **Precedence:** the declaration, then the path intent, then the old agent
  prefixes, then `unknown` (shown with its address).
- **WebRTC** is classified hub-side from the request: a phone's device
  credential is `webrtc-nce`, a `Mozilla/` agent `webrtc-browser`, else
  `webrtc-app`; an attribution the caller supplied (Alexa) is kept.
- **Talk is `direction: 'up'`** (towards the camera). Both talk planes take the
  one per-device `TalkLeases`, so reading it covers the Watch talk, intercom and
  WebRTC two-way audio. The header counts viewers and talkers separately.

## Who is at the other end of a WebRTC connection

`stream-broker/webrtc/peer-identity/` checks the peer of every WebRTC connection that the stream broker
makes: the live view, playback and talk (`AdaptiveSession`, whoever offers) and the media data channel.
`guardPeer(pc, refused)` is called right after the peer connection is made and covers every transport
it gets.

| Check | Rule |
| --- | --- |
| Connectivity check (STUN request) | Signed with the password our description gave, on our own sockets and through a relay. Any other is not answered and gives no address. Where it comes from does not matter: a client may be anywhere. The media data channel adds its own rule, home and mesh addresses only |
| Certificate | Its fingerprint is in the peer's description. Lines of the session and of the media count, in upper or lower case. With several hashes the strongest one counts; with several lines of it, one must match |
| Key | The peer signed this handshake with the key of that certificate, as the DTLS server or as the DTLS client. When the hub is the DTLS server it asks for the certificate |

The connectivity check is filtered here. The certificate and the key are checked by the library inside
the handshake (werift 0.29.5), in either role, so before the handshake ends nothing is sent to the peer
and nothing it sends is read; `guardPeer` is told when the library ended a handshake, and turns that
into a reason: `another certificate`, `no proof of the key`, or `a handshake that is not valid` for any
other handshake the hub itself ended. A handshake that the peer ended, or that never finished, is no
refusal.

A refusal closes the session with one line, `WebRTC peer refused — closing session` (device, session and
reason; no descriptions, no fingerprints, no addresses). Checks that were not signed are counted, in one
line when the session closes. Neither line appears for a client that merely cannot reach the hub: that
one has `reportConnectFailure`.

The filter and the listener use structures of werift that are not its public face; they are verified at
run time, and a version without them connects nobody. Bumping werift means running
`webrtc/peer-identity/__tests__/live-view-peer.spec.ts` and
`media-channel/__tests__/channel-door.spec.ts`, which are on the real stack: they are what says that the
library still refuses a peer that is not the one of the description.

## WebRTC gotchas

These are all field-learned; each cost a debugging session.

- **A WebRTC session starts from the latest keyframe once DTLS connects, and
  audio waits for that keyframe too.** A session whose DTLS never completes is
  closed (`DTLS never connected — closing session`) rather than left feeding a
  transport that is not connected.

- **Loss must not be answered with more traffic than the path lost**
  ([D1270](../decisions/adr-1270-a-nack-is-answered-under-a-limit-and-the-limit-lives-in-the-addon.md)).
  werift re-sends whatever a NACK lists, without limit; an Echo that lists
  everything it misses ten times a second got ten times the live rate back and
  froze for good. `webrtc/nack-resend-governor.ts` shortens the list before the
  library sees it. Every consumer: not the same packet within 90 ms, nor more
  than 4 times. Alexa only: one re-send per 4 live packets plus a burst of 150,
  newest first, nothing from before the newest keyframe once the budget is short.
- **An Alexa session's AnnexB / transcode keyframes are paced** over about
  100 ms (`startKeyframePace`), the live one as well as the cached one that
  answers a PLI. Later frames wait behind it, at most 300 ms, then follow in
  order; audio does not wait. When that bound cuts the pacing, the rest of a live
  keyframe still goes out; close, a source change and recorded playback taking
  the track drop it.
  Video forwarded as source RTP is not paced.
- **An Alexa PLI gets a cached keyframe only when it helps**
  (`webrtc/pli-resend-policy.ts`). The first one of a healthy session is
  answered at once, unless a keyframe is draining at that moment. Later ones wait
  while a live keyframe left less than 250 ms ago or is due within 250 ms, with a
  1 → 4 s back-off while the reports show 10 % loss or more. A request that met a
  keyframe is held, not forgotten: if no fresh keyframe starts before the window
  is over, it is answered then (one held request at most; close and recorded
  playback cancel it). Other consumers keep the plain 500 ms cooldown.
- **A transcoding session answers a PLI with the encoder's keyframe, never with
  source packets** (planning#1633). Every RTP camera's session has the source
  pre-buffer accessor, so `answerPli` checks `needsTranscode` as the live
  forwarder does. Before the encoder's first frame there is nothing to send, and
  that first frame is a keyframe.
- **What was refused is in the log.** `egress summary` (Alexa) carries
  `nack.resent`, `nack.suppressed` (`interval` / `count` / `budget` / `stale` /
  `unavailable`), `pli.suppressed` by reason and `pli.answeredLate`; every consumer logs
  `webrtc NACK re-sends limited` (at most every 10 s) and totals at close.

- **A client-offer session answers audio `sendonly` — unless a trusted caller
  asked for talk-back.** `webrtcSession.handleOffer({ talkback: true })` (the
  Alexa export, for an Echo on an intercom camera) answers `sendrecv` when the
  offer lets the peer send audio, and `TalkbackBridge` relays every inbound
  frame to the camera through `intercom.startTalkSession` / `pushTalkAudio` /
  `endTalkSession` — the HomeKit return-audio primitive. The codec comes from
  the negotiated payload type. The hub strips `talkback` from every
  request-bound call, like `relayOnly`: a browser's talk permission is the
  intercom cap's own surface ([D771](../decisions/adr-0771-a-trusted-client-offer-session-may-carry-talk-back-to-the-camera-intercom.md)).

- **Cameras emit SPS/PPS/IDR as separate RTP packets — and a picture as several
  slices.** The access-unit assembler behind `handleDepacketizedNal` merges them
  into ONE access unit per picture (parameter sets first). Without that, Chrome
  cannot decode, and every per-picture consumer counts slices as frames.
- **`isH264IdrAccessUnit` must also check SPS (NAL type 7)**, not just IDR (type 5)
  — some cameras use non-IDR I-frames.
- **Chrome requires an explicit `video.play()`** on a MediaStream. The `autoplay`
  attribute is not enough when the stream has no initial data.
- **H.265 in Chrome needs hardware HEVC** (macOS/Windows). Chromium headless-shell
  has no VideoToolbox, so the test harness must run headed (`headless: false`).
- **The first adaptive picture is the smallest available rung.** Viewport size
  must not promote to `high` before a probe — a phone-sized player used to land
  on high because 1920×1080 was "closer" than 640×360. Cold start omits
  `downlinkMbps`; `pickAdaptiveTier` falls back to `low` then `mid`. The client
  probes `/adaptive-probe` only after the session's FIRST DECODED FRAME, times
  the body from its first byte, and then climbs: 2.5 Mbps → mid, 8 Mbps → high
  ([D635](../decisions/adr-0635-the-adaptive-ladder-judges-delivery-not-an-absolute-rate.md)).
  The climb is the SAME session: the player hands the reading to
  `webrtcSession.applyDownlinkProbe` and the broker moves that session to the
  rung, never a second session — unless the hub does not know the method
  ([D733](../decisions/adr-0733-a-tier-change-stays-on-the-session-the-viewer-already-has.md)).
  The probe blob is 1 MiB of random bytes served `compress: false` — the hub's
  global `@fastify/compress` counts `octet-stream` as compressible, and the old
  one-byte-repeated blob crossed the wire as ~1 KB of brotli, so the probe had
  been timing a round trip. A probe with too little body is unknown, not slow.
  It requires a session (Bearer or cookie; a `file://` host passes
  `probeAuthToken`), is rate-limited per IP, runs single-flight app-wide, and
  a renegotiation reuses the cached value only — it never probes into the link
  that just stalled. Every telemetry report carries the latest probe, whatever
  it read. Tiny tiles (`< 240 px`) still ceiling
  to low even after a fat probe. Live needs the player change (ui-library) AND
  the broker change (addon-pipeline); recorded playback is embed-side
  (`resolvePlaybackEntryProfile` always `'low'`).
- **The adaptive ladder climbs only on MEASURED health, and never off live.**
  Both halves were learned the hard way on 2026-08-03. `AdaptiveController` is
  ticked with `Date.now()`, so any hysteresis field left at `0` reads as "healthy
  since 1970" — a remote session steered to `low` climbed a rung on its first 2s
  tick, every tier switch rebuilt the controller and re-armed the same free
  upgrade, and the remote bias was gone in ~5s (110/110 sessions). "Not failing"
  is also not health: `LossTracker.lossRatio()` is 0 with fewer than two
  in-window samples, so a session with no RTCP at all read as perfect. And since
  [D42](../decisions/adr-0042.md) the track may be carrying the recorded feeder
  rather than the camera — a tier switch there disposes the `TimelineSession`
  and silently drops the viewer back to live.
- **A tier change stays on the session when the codec allows it**
  ([D733](../decisions/adr-0733-a-tier-change-stays-on-the-session-the-viewer-already-has.md)).
  `in-place-tier-switch.ts` judges it (same codec, passthrough source RTP, no
  Baseline transcode for the client's offered profiles, same audio codec) and
  subscribes the new rendition make-before-break; the switch commits on the
  first packet whose broker pre-buffer starts at a keyframe, rebases RTP and
  replays that GOP (`AdaptiveSession.switchLiveSource`). Anything else — a
  different codec (camera 106), a transcode, recorded mode, no keyframe in
  8 s — is the old close-and-recreate re-offer, logged with its `reason`.
- **A burst probe never outranks what the receiver sustains** (planning#1304).
  The viewer's 1 MiB probe only ever raises; a receiver whose REMB stays under
  0.8 × the bitrate the session actually SENT (the delivery-window send rate,
  never the rung's nominal or lifetime rate, so a static scene's low REMB does
  not count) for 10 s is stepped down one rung through the same
  `switchSessionTier` path (cause `remb`, hold `receiver-estimate`; log
  `adaptive: receiver estimate steps the session down a rung`). That rung is
  not re-climbed, and `applyDownlinkProbe` holds (`receiver-estimate-ceiling` /
  `receiver-estimate-below-send`), for 60 s. REMB alone never reduces MTU or
  transcodes at the bottom rung. `getSessionDebug` carries `receiverEstimateKbps`.
- **The ladder judges DELIVERY, never an absolute kbps floor**
  ([D635](../decisions/adr-0635-the-adaptive-ladder-judges-delivery-not-an-absolute-rate.md)).
  A 41 kbps sub stream with a 4 s IDR alternates ~250/~40 kbps in 2 s client
  windows; an absolute 128 kbps climb floor reset the healthy clock on every
  P-only window and the ladder "never moved". The session keeps what it SENT
  (video RTP payload) in 100 ms buckets (`delivery-meter.ts` `SendHistory`);
  each device-scoped client report (Δ bytesReceived over 2 s, hub-stamped) is
  matched to the same 2 s of sends. Partial delivery and climbs are judged
  over `max(2 s, IDR interval)` (≤ 16 s): stall < 25 %, climb ≥ 90 %; a TOTAL
  freeze starts a stall on the newest 2 s report alone (< 10 % of ≥ 16 kbps
  sent), so freeze → downgrade stays 8–10 s at any GOP; recovery is judged on
  the newest report (≥ 50 %). A window not yet covered while the client
  reports refuses a climb. A tier-change session counts no report for the
  8 s change blackout (the player still reads its old PC), and with two
  adaptive sessions of one camera the device-scoped record is nobody's own —
  delivery unknown, no try. Capacity for the next rung
  is EVIDENCE (`climb-capacity.ts`): REMB or the viewer's probe
  (telemetry `downlinkMbps` + age, or `hints.downlinkMbps`; newest wins;
  confirms while fresh 120 s, holds when short until replaced;
  `probe-evidence.ts`) clearing the rung's
  measured bitrate × 1.2 (`rung-bitrate.ts`; unmeasured rung → client
  threshold 2.5/8 Mbps) confirms a climb. REMB is capped by what is sent —
  430–520 kbps on a 41 kbps rung — so it never counts AGAINST a climb; a
  measured probe below the bar does. No evidence ⇒ a TRY on a clean path
  (delivery ≥ 0.95, loss < 1 %, RTT stable), reverted within the rung's first
  window (`try-climb.ts`: two evaluations < 0.9, a stall, or failing loss) and
  retried after 30 s → … → 10 min; the trial state rides the adaptive intent
  across the re-offer and the backoff is kept per device (10 min TTL). Every non-promoting tick sets a named `climbHold`,
  surfaced on `getSessionDebug` and logged `adaptive: climb held` on code
  change. Tuning: `adaptive-config.ts`.
- **Never depacketize H.265 RTP and re-packetize from scratch.** Chrome's HEVC
  depacketizer rejects a synthesized RTP shape. Forward source RTP through
  `H265Repacketizer`, which preserves header layout: RTSP+H.265 goes
  `onVideoRtp` → repacketizer → `videoSender.sendRtp`. Push sources stay on
  AnnexB → `writeVideoNals`.
- **Scrub granularity is P-frame stepping, both directions, against a FIXED
  4 s camera GOP** ([D68](../decisions/adr-0068.md)). The feeder's sweep mode
  pushes the delta frames between drag targets — forward cheap, backward an
  IDR+prefix GOP walk per step (permanent asymmetry). Whether sweep engages at
  all is decided by the CLIENT's px→time mapping
  (`embed/src/scrub/drag-mapping.ts` — velocity-adaptive; the raw zoom mapping
  starved sweep to 3 engagements in 48 h). The scrub read is GOP byte-range
  (`recording.readGopBytes`, mfra-resolved, D31), fragments are cached per
  WebRTC SESSION (they survive feeder rebuilds; a warm tick skips `locate`),
  and the `{t:'warm'}` control message pre-runs the whole chain on timeline
  open without gating live.
- **The scrub read unit is the WHOLE `low` segment**
  ([D163](../decisions/adr-0163.md)). One sequential ~230 KB read per 10 s
  segment, demuxed once and held as access units, replaces three random seeks
  for ~135 KB of it (tail probe for the `mfra` index, `ftyp`+`moov` head, then
  the fragment) — on a spindle absorbing every camera's writes, bytes are nearly
  free and seeks are the whole cost, and the GOP range bought nothing reusable
  because the next tick in the same ten seconds paid all three again. Every tick
  landing inside a read segment is then served from RAM. `high`/`mid` keep the
  targeted GOP range of D31 (a `high` segment is ~5 MB): the fork is the
  profile. Entering scrub warms 15 min back / 5 min forward from the playhead
  (fire-and-forget, never gating a tick) — asymmetric because a drag starting
  at the live edge or a notification's moment is looking for what ALREADY
  happened. Since 2026-08-25 the warm does not stop at commit: every completed
  seek (a timeline tap or a scrub commit) starts a paced **idle fill**, ±15 min
  symmetric around the landing, one read every 250 ms, yielding to any
  in-flight seek/tick — the operator's think-time on a landed frame is the one
  window the spindle is otherwise free, and it is what makes the NEXT drag's
  entry warm mostly redundant. The cache budget is per profile (48 MB for
  `low` ≈ 30 min of timeline — a ±15 min window either warm can fill — 2 MB
  otherwise, shared by both warms and the drag itself), and BOTH the warm and
  the prefetch stand down when the median recent read crosses 600 ms —
  counted as `prefetchSuppressed`, because on a saturated array speculation is
  another seek queued ahead of the read the operator is waiting on.

  **Every one of those behaviours is gated on `deps.profile === 'low'` by exact
  string equality, and NOTHING server-side pins `low`.** The pin lives entirely
  in the embed client, which sends `setProfile low` before `scrubStart` and only
  when its own `lastSentProfile` mirror disagrees — so a server-side profile move
  is unrepairable: the mirror never learns, the re-pin is skipped, and every
  later drag in that session stays degraded. That is not hypothetical. Once
  `seek`/`scrubCommit` began resolving a profile, a momentary `low` GAP at a tap
  instant returned `high` (because `profileSearchOrder` puts `high` first), the
  feeder rebuilt on `high`, and all three pre-cache behaviours silently switched
  off. The requested tier is now searched to exhaustion first — a `nearestEdgeMs`
  on the REQUESTED tier ends the search, since it already proves that tier
  records — and only a tier that records NOTHING is abandoned. If you add a
  behaviour keyed on the profile string, assume the client is the only thing
  holding it there.
- **The scrub tick IS the read, so speculation is the only throughput lever**
  ([D158](../decisions/adr-0158.md)). Measured on hall 104 over `low`:
  `tickMsP50 = 270` of which `readMsP50 = 263` (a cold ~135 KB fragment off the
  HDD array through shfs/FUSE), `locateMsP50 = 1`, `demuxMsP50 = 1`,
  `ackMsP50 = 23` — one read at a time is a ~3.8 push/s ceiling and the network
  is nowhere near it. (Since 2026-08-25 a per-tick deadline —
  `SCRUB_TICK_DEADLINE_MS = 700`, `2500` for the drag's first frame — drops a
  frame that cannot be produced in time rather than waiting on it, and a drag
  may have up to two fragment resolutions in flight
  (`SCRUB_RESOLVE_MAX_INFLIGHT`) so a dropped read cannot cascade into a third;
  a target within `SCRUB_RIDE_WINDOW_MS` of an in-flight read still rides it
  rather than starting a second one, so the steady-state ceiling above is
  largely unchanged — dropping and the ride window are what keep one deadline
  miss from becoming a saturated spindle. See `recorded-feeder.ts`'s
  `SCRUB_TICK_DEADLINE_MS` docblock for the full four-rule design.)
  The coverage tiers cannot help by themselves: at ~8.8 s of
  timeline per CSS pixel a 270 ms tick steps tens of seconds, so consecutive
  targets never share a ~4 s fragment (`coverMemo = 0` over 17 ticks is the
  proof, and it feeds itself — a slower tick makes a bigger step). Prefetch
  therefore probes where the drag is HEADED (`target + dir × max(|step|,
  durMs+1) × horizon`), not the fragment next door, which is where it used to
  probe and which cost 7 wasted cold reads out of 15. Every speculative read is
  on the census (`prefetchReads` / `prefetchBytes` / `prefetchHits`) — it lands
  on the disk the drag is already waiting for.
- **The receiver credit counts PUSHES, and the ack names the push it settles**
  ([D150](../decisions/adr-0150.md)). A sweep puts ~25 access units on the wire
  under ONE position message, so a viewer without `requestVideoFrameCallback`
  can only ever ack it once — charging per push and repaying per FRAME parked
  the drag permanently at the exact moment the operator slowed down enough for
  sweeps to engage. The `position` a push emits carries a `seq`, the viewer
  echoes it, the first ack naming a push settles it and the surplus (rvfc acks
  once per rendered FRAME) is a no-op. An unacknowledged push is written off
  after 2 s — counted as `ackTimeouts`, never silent.
- **A drag reports itself in ONE line** ([D70](../decisions/adr-0070.md)):
  `scrub-feeder:drag-end` carries the whole census — mapping (`mapFine` /
  `mapCoarse` / `mapUnknown`, from the client's optional `scrubTo` hint),
  locate (`coverMemo` / `coverCache` / `coverMiss`, `locateCalls`,
  `locateMs*`), fetch (`gopReads` / `wholeReads` / `readBytes` / `readMs*`),
  demux (`demuxJs` / `demuxFfmpeg` / `demuxFallback` — the worker_threads
  mp4box parse vs the ffmpeg subprocess; D228 keeps this inside stream-broker, push (`jumps` / `jumpsBack` / `sweeps` /
  `backSweeps` / `aus` / `bytes` / `parks` / `ackTimeouts` / `wholeReads` /
  `prefetchReads` / `prefetchHits` / `prefetchBytes` / `prefetchSuppressed`)
  and ack
  (`ackMsMin/P50/Max` — with `SCRUB_CREDIT_CAP = 2` the achievable rate is
  `2 / RTT`). The per-tick
  `scrub-feeder:pushed` line is SAMPLED (first push, then 1/s) and the
  pathological ones (`parked`, `slow-locate`, the ffmpeg-fallback warn) are
  once-per-drag or throttled: at drag rates an unsampled per-tick line is
  ~16/s per camera on a hub already at 70–95% main thread. The viewer half —
  the mapping hint and the render clock — is specified in
  `docs/design/2026-08-07-viewer-scrub-instrumentation-spec.md`.
- **The demux Worker is transient and sized for itself.** The stream-broker
  runner's V8 flags (`--initial-old-space-size=512`, `--max-semi-space-size=8`)
  are process-wide and a `worker_threads` isolate inherits them, so an
  unconstrained demux worker grew to ~144 MB of uncollected garbage. The client
  (`recorded/demux-off-thread.ts`) therefore spawns it with explicit
  `resourceLimits` (`DEMUX_WORKER_RESOURCE_LIMITS`, which replace the inherited
  sizing) and terminates it after `DEMUX_WORKER_IDLE_MS` (60 s) with no parse
  in flight; the next parse respawns it. A parse is never cut by the idle exit,
  and a worker that dies on its limit fails the in-flight parses to the ffmpeg
  fallback (logged with `tags.deviceId`). Spawn and idle exit log once each.

## Decode

> Which ffmpeg BINARY any of this runs through — the pinned build every node
> downloads, the `DOMINEVO_FFMPEG_PATH` override, and how to change the version
> without an image rebuild — is [`ffmpeg.md`](./ffmpeg.md).

The live runner path is the **native session-decode worker** (node-av, in a
forked child of the runner). There is no decoder session cap and no ffmpeg
decoder addon any more (D763). Why RTP sources (rfc4571 / rtsp) decode via the
RTSP restream rather than hand-depacketized AnnexB — the reference rebroadcast
approach — is covered in the design doc, along with the always-on
detection-subscription ordering.

**A session's worker outlives its detach by a bounded drain
([D652](../decisions/adr-0652-the-runner-never-destroys-a-frame-it-admitted.md)).**
A detection frame on the local-frame-ref path is a reference into the decode
worker, so killing the worker kills every frame the runner still holds. A
teardown sends `drain` (decoding stops, held frames stay readable), waits up to
`SESSION_DECODE_DRAIN_BOUND_MS` (1.5 s) for the frames it handed out to be read,
then kills. It waits only on frames a CONSUMER holds: a detection frame parked
for a late crop (the on-demand JPEG fallback) is served while the worker lives
but does not keep it alive
([D656](../decisions/adr-0656-a-drain-waits-only-on-frames-a-consumer-will-read.md)); only addon shutdown and a crashed session kill at once
(`'immediate'`). The node's live-worker slot is returned at the worker's real
exit, so a draining worker still counts against the ceiling. The occupancy recheck completes when its frames are INFERRED,
not when they are enqueued. Details in the design doc § "Teardown drains".
**No worker outlives the runner process**
([D666](../decisions/adr-0666-a-decode-worker-exits-when-its-parent-or-its-stdio-is-lost-and-the-runner-kills-its-workers-on-shutdown.md)):
`onShutdown` SIGKILLs every live worker first, and a `process.exit` hook kills
whatever is left. A worker whose parent is gone exits in the same turn.

One operational fact worth repeating here: for decode on the hub,
**vaapi works** — a silent fall back to software decode there is a flow bug, not a
capability limit.

**That fact does not generalise across processes, and assuming it did produced a
black Echo.** Measured on 101 on 2026-08-07: `-hwaccel vaapi` inside the
*stream-broker* runner fails to create a device — ffmpeg exits `code=244`,
"Device creation failed: -12 … Cannot allocate memory", ~2 s after spawn with
`packetsOut=0` — while the decoder addon does ten concurrent 4K decodes on the
same host.

**Answered on 2026-09-18, and the answer was not a resource at all.** The two
runners were reaching DIFFERENT ffmpeg binaries. The decoder addon's had VAAPI
compiled in; the broker's was the downloaded portable static build, which has
none (`hwaccels: vdpau`). `-12` is what fftools prints when
`av_hwdevice_ctx_alloc` returns NULL because the type is not in the build — the
name parses, so the request looks valid and the device cannot exist. It reads
as a shortage and is a property of the binary. Both halves are now fixed: every
node runs a binary WE provide, the image's VAAPI-capable one
([D536](../decisions/adr-0536-the-ffmpeg-a-node-spawns-is-always-one-we-provided.md)),
and the broker asks `ffmpeg -hwaccels` before resolving a backend, so a device
that cannot exist is never requested. Both egress transports now
retry once with no `-hwaccel`: `TranscodeEgress` always had that retry (which is
why only the PUSH transport was dark), and `EgressTranscodeManager.createPushChild`
gained it. Two properties came with the fix and are the point: the handle reports
the backend that ACTUALLY ran (a handle still claiming vaapi after a fallback is
the silent downgrade [D67](../decisions/adr-0067.md) exists to make loud), and the
broker is told which backend failed so it stops handing the same corpse to every
child that follows.

**Being told once was not enough.** The failure was first written into the broker's
60 s `egressHwAccelCache`, which is a READ-cadence memo — it exists so a per-session
resolve is not a per-session `decoder.getInfo`, so it expires in a minute, the
decoder answers `vaapi` again, and the next cold child re-pays the ~3 s death. That
is measurable: 22:17:07, 22:18:42, 22:28:48, 22:30:52, 22:32:39, 22:34:07, 22:52:07
on 101, one per memo window. The verdict now has its own home,
`stream-broker/stream-broker/dead-decode-backends.ts` — a process-wide quarantine, escalating
30 min → 2 h → 6 h, lifted by a success, keyed by backend so switching the decoder
to qsv is obeyed at once, and instance state so a runner respawn clears it. The
decoder addon remains the authority on what the NODE can decode; the quarantine is
only what THIS process has observed.

### A node whose decode yields no frames (D1207)

The runner journals each session's cold start (`first-frame` / `no-first-frame` /
`no-source-data`, the last when no packet ever arrived and the node is not to
blame) on `getLocalLoad().decodeOutcomes`, under a per-boot `epoch`; the orchestrator folds it on the census,
excludes a node after two distinct cameras fail (2/4/8/16/20 min, capped) and
emits `node-decode-failed` once per episode. The exclusion lives in
`detectionEligibleNodes`, so every placement path respects it; the only runner
is never excluded (cameras stay, the event says so). There is no software fallback.

**A GPU error inside a session** ([D1245](../decisions/adr-1245-a-restream-is-cut-between-pictures-and-a-gpu-error-gets-a-new-device-context.md)):
one failed filter call costs one picture. A run of them, or of libav lines
about the GPU or its driver with no picture between, makes the worker drop its device context and make a new one (250 ms, 1 s,
2.5 s). When that does not help it sends `hardwareFailed` and ends, and the session
is journalled `no-first-frame`, also after a first frame. `first-frame` is
journalled when the first pixels are delivered, not when a picture is decoded.
A scale filter that cannot be CONFIGURED is not a GPU error: the session keeps its
hardware decoder, downloads whole pictures and scales on the CPU. The INFO line
`session-decode: detection first frame` says how a session decodes: `decodeBackend`
(or `software`) and `scalePath` (the GPU filter, or `cpu`). Each worker decodes one
camera with its own context, so a rebuild stops no other camera. The
`session-decode metrics` line carries `missingRefs`, `corruptPictures`,
`hardwareErrors`, `gpuFilterFailures` and `gpuRebuilds`, totals of the worker's
life: libav's ERROR lines are counted and not printed; its FATAL lines are printed
as `libav fatal: …`, one per 10 s with the number left out.
`missingRefs` above zero means pictures were lost before the decoder.
`hardwareErrors` also counts libav's generic `hardware accelerator failed to decode
picture`, which starts no rebuild: VideoToolbox writes it for every picture from a
lost slice to the next keyframe. `hardwareErrors` without `gpuRebuilds` on a Mac
node is therefore usually loss on the camera's network. A dead VideoToolbox session
looks the same, and ends on the pull deadline.

The open episode is persisted ([D1221](../decisions/adr-1221-a-nodes-placement-exclusion-is-a-persisted-episode-and-one-read-names-every-open-placement-issue.md)):
an orchestrator restart keeps the step and sends no second notice; a runner-ready,
an agent coming back or a new journal epoch (read from its start) re-admits the node and
keeps the step; only a first frame or the node's removal ends the episode. A census waits
while the stored episodes cannot be read. `pipelineOrchestrator.getNodePlacementHealth`
lists every node with an open issue (`decode-failed`, `no-eligible-device`):
`[]` is all healthy, `null` is a failed read. The admin home and Nodes page show
it as a badge on the node.
