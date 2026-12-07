---
id: D1139
title: The admin UI plays recordings and clips only over the WebRTC session; HLS stays a server-side export format
status: accepted
date: 2026-12-07
supersedes:
applies-to:
  - packages/ui-library/src/contexts/recorded-playback.tsx
  - packages/ui-library/src/hooks/use-recorded-command.ts
  - packages/ui-library/src/composites/cap-settings/RecordingTimeline.tsx
  - packages/ui-library/src/composites/clips/ClipPanel.tsx
  - packages/addon-admin-ui/src/components/detection-intelligence/ClipPlayerDialog.tsx
---

## Context

The admin UI had two ways to play footage: frame-push over the hero player's
`dominevo-control` WebRTC channel, and an HLS player (`HlsVideo`, hls.js,
`VodPlaybackProvider`, `recording.getPlayback` → `vod.play`). The timeline fell
back to HLS silently whenever the channel was closed (a stopped player), clips
played through HLS or a progressive MP4, and the event detail opened the clip
in a new browser tab. Operators got two behaviours for one click, an HLS path
nobody supports operationally, and a second player stack to keep correct.

## Decision

Recordings and clips play in the admin UI only over the WebRTC session of the
hero player. A timeline click, an event click or a clip while the player is
stopped starts the session, holds the intent until the control channel opens
and sends it there; the newest intent on the page wins; a session that cannot
open is named to the operator and logged. Clips use the broker's `playClip` and
stop at the clip's last frame; the event detail opens them in a dialog with a
WebRTC player. HLS stays what it is on the server (the export engine, the
recorder's `videoclips` wiring) and is never a playback path in the admin UI.

## Consequences

`HlsVideo`, `hls-quality`, `VodPlaybackProvider`, the StreamPanel VOD branch and
the `hls.js` dependency are gone from ui-library and admin-ui. A vendor clip the
broker cannot play shows the broker's `error` state as a message instead of
falling back to another player. The admin control codec in ui-library
re-declares the broker's wire schema, so a spec feeds the serialized commands to
the broker's `parseControlMessage`.

## Enforcement

`packages/addon-pipeline/src/stream-broker/recorded/__tests__/admin-control-protocol.spec.ts`
(wire format), `use-recorded-command.test.tsx` (hold, latest wins, named
failure) and `ClipPlayerDialog.spec.tsx`; otherwise review.
