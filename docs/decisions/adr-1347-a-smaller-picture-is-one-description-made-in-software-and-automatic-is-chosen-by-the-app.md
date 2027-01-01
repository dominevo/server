---
id: D1347
title: A smaller picture is one description, made in software, and Automatic is chosen by the app with one shared rule
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/types/src/capabilities/media-renditions.ts
  - packages/types/src/ffmpeg/rendition.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/converter/sessions.ts
  - packages/addon-media-library/src/converter/runner.ts
---

## Context

A person watching a film chooses Automatic, Original, 720p, 480p or 360p; an offline copy can be the original, 720p or a
light 480p. Until now the hub never made a picture: every quality but the film's own was refused
(`picture-conversion-needed`, cause `quality`), and only `original` was offered offline
([D1261](./adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md),
[D1346](./adr-1346-a-film-taken-offline-is-one-finished-file-behind-a-ticket-of-its-own.md)).

An earlier note wanted hardware encoders only. The build a hub runs has software H.264 and HEVC encoders and the
`zscale` and `tonemap` filters; which video hardware a hub has, and whether detection shares it, differs per hub. So
the speed of the software encoder was measured first, on a build machine with eight threads (a 2023 laptop-class
processor), at the lowest priority, 24 seconds of a noisy synthetic film per run, times real time:

| Source | 720p | 480p | 360p |
| --- | --- | --- | --- |
| 1080p H.264 | 10.1 | 13.7 | 16.5 |
| 2160p H.264 | 7.1 | 9.1 | 10.2 |
| 1080p HEVC 10 bit, HDR mapped to SDR | 4.2 | 6.4 | 8.2 |
| 2160p HEVC 10 bit, HDR mapped to SDR | 3.0 | 3.9 | 4.7 |

At once, to 720p, each: 1080p H.264 7.2 (two), 4.5 (three), 3.6 (four); 2160p HDR 1.7 (two), 1.15 (three), 0.95 (four).
More than four encoder threads added nothing (11.3 against 10.1). An offline copy at the slower, better setting with two
threads: 3.2 (1080p to 720p), 5.6 (to 480p), 2.3 (2160p HDR to 720p).

The encoder's threads are one pool of three: left alone, the decoder and the filters each take a thread a core. On a
generated 2160p HEVC 10 bit HDR film to 720p, on twenty cores beside a live server: a watched film with all three bounded
to four ran at 4.9 against 4.7 to 5.2 unbounded, with 44 threads instead of 80 and 7 cores busy instead of 8.5; with the
decoder at two it fell to 3.1. An offline copy with two each ran at 2.9 against 3.9, with 5 cores busy instead of 8.6.
Deinterlacing only the pictures marked interlaced cost a progressive film nothing that could be measured.

## Decision

- **One description** (`media-renditions.ts`): `720p`, `480p`, `360p` are boxes of 1280x720, 854x480 and 640x360 the
  picture is fitted in, with 4, 2 and 1 megabit a second for picture and sound together (1.8 GB, 900 MB and 450 MB an
  hour). The picture is H.264 High, eight bits, SDR; the sound stereo AAC. A film being watched and an offline copy read
  the same table; offline `good` is `720p` and `light` is `480p`. They differ only in how much time the encoder takes.
- **Never larger.** A rendition is offered only for a picture larger than its box. Asked for a size the film is not
  larger than, the hub answers the film itself. A size that is not known offers none.
- **HDR is mapped to SDR** (HDR10 and HLG), after the scale: on the small picture it costs a quarter. Dolby Vision
  offers no rendition: its colours cannot be mapped safely, and the refusal says `dynamic-range`.
- **Software, bounded.** `maxEncodes` (default 2, of the conversions a hub allows) is how many smaller pictures are
  made at once. One more is refused as `encoder-busy`, with the numbers. At 0 the hub makes none and offers none, for
  watching or for an offline copy. One child has four threads each for its decoder, its filters and its encoder (two
  each for an offline copy): never a thread a core.
- **Slower than the film plays is judged on the latest work.** A stream is ended as `too-slow`, a typed end and never a
  stall, when the film made in its child's latest thirty seconds of work is more than five seconds short of them:
  under about 0.83 times the pace the film plays. Work is counted between two pictures of the same child, so a child's
  start after a seek, the stretch a seek threw away and the wait for the player are not slowness, and an hour of fast
  work does not cover a hub that got slow. A child that gives no picture at all is working for nothing, and ends the
  same way. Between 0.83 and 1 a stream stalls now and then and is not ended. Detection
  still comes first ([D1282](./adr-1282-film-conversions-are-limited-per-node-and-give-way-to-the-cameras-detection.md)).
- **The same cuts from any start.** An encoded stream keeps the playlist of a copied one: the film's own keyframe times.
  The child is told to put a keyframe at each later segment start and begins at the exact picture, so a stream started
  in the middle has the same header and the same segments as one started at 0.
- **The same stream again.** The same film, made the same way, asked again by the same device is the same stream, with
  what it already made.
- **Automatic is chosen by the app, with the hub's rule.** `openStream` answers what the title can be watched as and
  what each takes of the line. `pickAutomaticQuality` (shared code) decides: the film itself when nothing was measured;
  down at once when the line carries less than 1.15 times what is watched; up only with 1.5 times, and not within a
  minute of the last change. The hub uses it for the first choice when the app names a measured line, the app while it
  plays; a change is a new `openStream` at the position, which replaces the stream without a second slot.
- **A film whose own rate is not known is the film itself**, unless the line does not carry the best smaller picture,
  by the same two margins. Not known is not too heavy: at home the hub would otherwise encode a film the line carries
  many times over.
- **Automatic never refuses a film for a picture it chose itself.** When the smaller picture Automatic picked cannot be
  had (no encoder free, conversion off, the converter not answering, the film's keyframes unreadable) the hub decides
  again for the film itself, which is then given or refused on its own merits, and logs why. A quality the person
  named keeps its refusal.
- **Interlaced pictures are deinterlaced when the film marks them so**, one picture for one. A film that is interlaced
  and does not say so is not seen, and is scaled as it is.
- **Offline** copies are made in the queue of D1346: one at a time, held while a film is watched.

## Alternatives rejected

- **Several variants in one playlist, encoding only the one the player reads.** It is what players offer, and it was
  the first choice. Rejected for what was found: a player measures its line by how fast a segment arrives, and a segment
  that is being encoded arrives at the encoder's pace, so a slow hub reads as a slow line and the player steps down,
  which starts another encode; players do not switch between an HDR variant in one codec and an SDR variant in another;
  during a switch two variants are made at once, and encoders are the scarce thing; and at home the original is the file
  itself, outside any playlist.
- **Hardware encoders only.** Not every hub has one, the build's hardware encoders were not there to measure, and on a
  hub whose graphics chip also runs detection a film would take time from the cameras. Software at the lowest priority
  is fast enough for two at once even for the heaviest source measured.
- **A grid of six seconds by the clock** for encoded streams. Two starts would cut at pictures that differ by a rounding;
  the film's own keyframes are exact and already in the playlist.

## Consequences

- The measurement is of one build machine. `too-slow` is what protects a weaker hub; its operator lowers `maxEncodes`.
- A film the player cannot take as it is (a picture it does not decode) is still refused under Automatic and Original,
  though a smaller picture of it could now be made when asked for by name.
