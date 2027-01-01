---
id: D1261
title: A film a player cannot take is copied into a whole-film playlist, on the film's own clock, behind a token in its path
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/addon-media-library/src/converter/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/keyframe-index.ts
  - packages/types/src/capabilities/media-transcode.cap.ts
---

## Context

One film in eight of a real library is refused by a phone for its container alone: picture and sound
are ones it plays. [D1121](./adr-1121-remux-and-transcode-are-delivered-as-hls-cut-at-keyframes-from-a-stored-index.md)
chose segments cut at keyframes from an index made by one pass over each file, with ffmpeg writing
the segments. [D1123](./adr-1123-media-requests-are-authenticated-by-the-session-header-with-a-scoped-token-as-fallback.md)
left open whether a session header reaches the requests a player makes by itself.

What fails in such a design is time. Started in the middle of a film, ffmpeg's fragmented output by
default begins at 0; with the source timestamps kept, it is late by the reorder delay of the picture
(83 to 125 ms measured), an encoder's priming before 0 wraps to a huge number, and copied AC-3 is
refused by the early header. Each of these shows as a wrong position, a jump at a seek, or a file
that does not start.

## Decision

- **The library decides, the converter executes.** The library names the film, the streams, the
  segment starts and the cause. The converter never decides who may see a title and never receives a
  path in the plan: it asks for it (`conversionSource`).
- **The picture is copied, never encoded** here. A film whose picture the player cannot take is
  refused by name (`picture-conversion-needed`).
- **The playlist is the whole film, written before anything is converted**, with the real length of
  every segment. Its boundaries are keyframes read from the file's own tables (Matroska cues, MP4
  sample tables), in a few reads. No stored index and no pass over the file: the tables cost less to
  read again than to keep. A file without tables is refused as `no-keyframe-index`.
- **Every run is on the film's own clock.** ffmpeg writes ONE fragmented stream and the addon puts
  each fragment in its segment by the time in its boxes; a segment has its name only when it is
  whole. The flags that make this exact are one sink option (`timeline: 'source'`), not a recipe to
  copy: `-copyts`, `-avoid_negative_ts disabled`, `frag_discont`, `negative_cts_offsets`,
  `delay_moov`, and packets before 0 dropped.
- **One child per stream.** It is not read while 60 s are ready ahead of the player, so it waits. A
  request up to 15 s ahead of it waits; any other moves it, after 300 ms without a newer one.
- **The token in the playlist's path is the authority, on every player** (192 random bits, in memory,
  bound to person, title and device). This settles the open point of D1123: one way for all, no
  dependence on what a player does with headers.
- **The library is asked again while a stream is read, and its answer serves for ten seconds at
  most.** A title hidden, an account disabled or the Media right withdrawn ends the stream; no answer
  is `503`, never a segment. A hidden title is refused within ten seconds, an account or a right within
  about fifteen: the library itself reads those at most five seconds late. This relaxes
  [D1254](./adr-1254-a-playback-link-is-served-as-the-person-it-was-minted-for-and-judged-again-on-every-request.md)
  by those ten seconds, for this plane only: the judge is another process and a player asks every few
  seconds.
- **A segment that is not ready is held, then `503`, never `404`.** The hub counts `404` on public
  planes as a failure of whoever asks.
- **Four streams convert at once, three of them for one person at most.** A device names itself, so the
  limit per device alone would let one person take every slot.
- **The converter opens files only** (`-protocol_whitelist file`): a file of the library can name
  addresses and other protocols for ffmpeg to open.
- **Nothing survives a restart.** The temporary folders are emptied before the plane is served: the one
  in use, and every one chosen earlier that may still hold files. In a chosen folder each hub has a
  folder of its own, by a random id, so two hubs may share it. The id counts only in the data folder it
  was made in, where a mark names it too. A backup made while the addon is loaded leaves the mark out, so a restored
  hub takes a new one; a raw copy of the volume, or a backup made while the addon was not loaded, keeps
  the id. The cost is then the other hub's temporary films, never anything else.
- **Nothing remembered is a path to delete.** The store keeps what was chosen; the path is built from it
  and the id. At start nothing in a chosen folder is deleted recursively: a link, or one name this addon does not
  write, and the whole folder is left alone with a warning. While running, a stream removes only the folder it made itself.
- **A disk that refuses ends the stream** (`converter-failed`, with the error): a deletion that failed is
  not retried, and the stream's folder is deleted as it ends.

## Consequences

- Positions, chapters, markers and progress need no translation: a converted film has the original's
  times.
- At the place a child enters an HEVC film with open groups, the pictures shown before the keyframe
  may be one frame off. A decoder that jumps there drops them; a player that runs across the seam of
  two children can show one of them late.
- Two starts must give byte-identical headers. A difference ends the stream (`format-changed`).
- A failed reading of the free space refuses the start (`disk-unknown`): it is neither full nor enough.
- A TV's own player page is another origin and is still refused by
  [D707](./adr-0707-a-browser-origin-reads-the-hub-only-from-an-allowlist-and-never-with-the-session-cookie.md).
  A narrow exception for public planes comes with conversion for TVs; it is not made here.
- The hub logs no request, and two lines that named a request's address now stop at the plane.

## Enforcement

Specs run the real ffmpeg: times of every picture against the original across two children, the
header of two starts, the seek storm, backpressure, sleep, shutdown. Access is specified through the
hub's own proxy, with a scan of every log line for the token. `no-request-log.spec.ts` fails when the
hub's web server gets a request logger. No spec can say how a real phone behaves at a seam, with a
locked screen, or after a `503`.
