---
id: D1121
title: Remux and transcode are delivered as HLS cut at keyframes from a stored index, not over WebRTC or the recorded feeder
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/ffmpeg/invocation.ts
  - packages/types/src/ffmpeg/binary-capabilities.ts
  - packages/types/src/interfaces/addon-data-plane.ts
---

## Context

A file that the client cannot direct-play needs a remux (copy) or a hardware
transcode. Two existing paths could technically play a file. WebRTC is one
session per camera (D42). The recorded feeder over `clip-file-source.ts` demuxes MP4
only, carries one track and Opus audio, has no subtitles or alternate audio, cannot be
stored offline, and costs a feeder per viewer on the server. Neither gives the native
player its own picture-in-picture or background audio. Scrub packs built on the server
were removed for camera footage (D31, D41, see `adr-0031.md` and `adr-0041.md`).

## Decision

Remux and transcode sessions are delivered as HLS fMP4 playlists on the native player.
The playlist is cut at keyframe-index boundaries. The index is one ffprobe keyframe
pass per file, stored and keyed by path, size and mtime, so a seek reads a pointer
through the index and never a bulk transfer. A remux segment is `-c:v copy`, cut at
keyframes, with audio copied or re-encoded to AAC when the client cannot decode it.
A transcode segment is about 6 s, at forced IDR boundaries. ffmpeg runs ahead of the
playhead and restarts on a seek outside the produced window. ffmpeg writes its segments
into the transcode addon's own scratch directory, and that addon's data plane serves them.

## Consequences

- No WebRTC and no recorded feeder for media. Offline download reuses the same mp4 render.
- ffmpeg reads local paths only. A transcode node reads files from its own mount and never
  relays bytes through the library addon, because a ticket is same-host only (D613).
- Scratch sits on a cache disk, not the array. Concurrent transcodes are capped per node
  and the cap is reported, not guessed.
- A software encode is logged as an error with its reason (D538).

## Enforcement

Review only. The ffmpeg argument construction is confined to `invocation.ts`, so a
second construction site is visible in review. Playlist correctness is checked by the
P2 acceptance run, a seek and a remux on a real MKV file.

> **Amended by [D1261](./adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md), 2026-12-25:** the index is read from the file's own tables and not stored, and ffmpeg writes one fragmented stream that the addon cuts into segments.
