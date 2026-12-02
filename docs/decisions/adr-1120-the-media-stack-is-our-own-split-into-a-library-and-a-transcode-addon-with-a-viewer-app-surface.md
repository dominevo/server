---
id: D1120
title: The media stack is our own, split into a library addon and a transcode addon, and its client is a viewer app surface
status: accepted
date: 2026-12-02
supersedes:
applies-to:
  - packages/types/src/capabilities/app-source.cap.ts
  - packages/types/src/auth/viewer-access.ts
  - packages/types/src/interfaces/addon-data-plane.ts
---

## Context

The library at `/mnt/user/video` (Series and Films) has to play on iOS, Android and
web, at home and away. Jellyfin was the obvious backend. Its transcode engine is
mature, but it keeps a separate user database that needs a mapping to Dominevo
users, a fixed metadata plugin set, and its own port and auth for remote access.
A P0 census of 4317 files showed that most of the work is already direct play:
86% on iOS, 98.6% on Android, 86% on web. Only 62 files are true transcodes.
The Jellyfin path would have bought a second user system to serve a small tail.

The plan kept a per-item Jellyfin fallback for the transcode tail, and an open
question on whether to keep it after P2. That wording is superseded.

## Decision

Dominevo runs its own media stack. There is no Jellyfin, not even as a fallback
for failing items. The stack is two addons:

- `addon-media-library` owns the catalogue (arr apps plus ffprobe), per-user progress,
  direct play, and the `/media` app source.
- `addon-media-transcode` owns remux, VAAPI/QSV HLS on a node, and trickplay.

The media client lives inside the viewer as its own app surface. `addon-media-library`
declares it through the viewer app-source capability at `/media`. The viewer hardcodes
no media route. It is not mixed into camera views. The per-user `media` viewer feature
gates it.

Subtitles start with OpenSubtitles, behind a `subtitle-provider` capability.

The Media app navigation follows the viewer shell: the HomeBar and the floating bottom
capsule, with the tabs Home, Series, Movies, YouTube and Downloads. Home shows the rows
Continue watching, Next up, Recently added and Downloaded. Offline downloads on the
device are in scope.

The library stores intro and credits markers for each episode, which the player uses for
"Skip intro" and the "Next episode" prompt on the end credits. A library-side detection
job, in `addon-media-library`, produces them per episode and stores them with the item,
so the player reads them and never detects them itself. The detection method is not yet
chosen; it is recorded when the job is built, and until then the markers are absent,
not guessed.

The Media app has its own Settings page, a planned surface whose content is not yet
defined. Its fields are not specified in this record.

**No Jellyfin, not even as a fallback.** This decision of 2026-12-02 supersedes the
per-item Jellyfin fallback and the open question about keeping it after P2 in the plan.

## Consequences

- We own the transcode tail: HDR tone mapping, PGS burn-in and odd audio. The census
  bounds it, but the work is ours.
- The ffmpeg argument primitive has to learn HLS, segments and tone mapping. That is a
  `@dominevo/types` change, shipped through the server closure, not a plain addon deploy.
- Remote media goes over Tailscale or the mesh, not the Cloudflare tunnel.
- Library and transcode stay separate processes (one addon, one process), so ffmpeg
  crashes do not respawn the catalogue.

## Enforcement

Review only. The app-source and viewer-access contracts are typed, so a missing
`/media` declaration or feature shows up in typecheck, but nothing checks that Jellyfin
stays out of the stack.
