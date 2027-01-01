---
title: Films a player cannot take as they are — the decision, the converter, the stream
covers:
  - packages/addon-media-library/src/converter/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/stream-subtitles.ts
  - packages/types/src/media/subtitle-convert.ts
  - packages/types/src/ffmpeg/subtitle-extract.ts
  - packages/addon-media-library/src/rn-app/use-player-stream.ts
  - packages/addon-media-library/src/rn-app/use-player-tracks.ts
  - packages/addon-media-library/src/rn-app/media-stream.ts
  - packages/addon-media-library/src/rn-app/use-player-source.ts
  - packages/addon-media-library/src/keyframe-index.ts
  - packages/types/src/capabilities/media-transcode.cap.ts
  - packages/types/src/capabilities/media-renditions.ts
  - packages/types/src/ffmpeg/rendition.ts
applies-to:
  - packages/addon-media-library/src/converter/**
  - packages/addon-media-library/src/stream-session.ts
  - packages/addon-media-library/src/stream-decision.ts
  - packages/addon-media-library/src/stream-subtitles.ts
last-verified: 2027-01-01
---

# Films a player cannot take as they are

A film or an episode taken offline is another thing: [media-offline.md](./media-offline.md).

Why it is like this: [D1261](../decisions/adr-1261-a-film-a-player-cannot-take-is-copied-into-a-whole-film-playlist-behind-a-token-in-its-path.md);
the limit and the guard: [D1282](../decisions/adr-1282-film-conversions-are-limited-per-node-and-give-way-to-the-cameras-detection.md);
smaller pictures and Automatic: [D1347](../decisions/adr-1347-a-smaller-picture-is-one-description-made-in-software-and-automatic-is-chosen-by-the-app.md).

## One package, one runner

The library and the converter are two addons of one package, `@dominevo/addon-media-library`
([D1342](../decisions/adr-1342-media-and-its-converter-are-one-package-and-one-runner-and-a-package-whose-addons-moved-into-a-bundle-is-superseded.md)):
`media-library` (sources in `src/`) and `media-transcode` (sources in `src/converter/`), both in the
runner `media` (`execution.group`). They are installed, updated and removed together. ffmpeg stays a
child process of the converter; a fault that ends the runner ends both addons, and the respawn brings
both back. A runner leaves on any error thrown out of a member's start, so the converter's start
throws nothing: when it cannot prepare (the ffmpeg binary, its folders, the address of its streams)
it logs `media-transcode started degraded` at error with the `step` and the error, registers its
provider all the same, and answers a start by throwing that reason, which the library reports as
`converter-unavailable`. The preparation is tried again at each start, and `media-transcode is ready
again` marks the one that worked. The catalogue keeps running meanwhile. Each addon keeps its own id, and with it its settings, its data folder
(`addons-data/media-transcode`) and its capability: they still talk only through `ctx.api`.

The converter was a package of its own until 0.1.5. A hub that still holds
`@dominevo/addon-media-transcode` does not load it once this package declares `media-transcode`
(`package-superseded` in the log), and removes its folder when the converter runs from here: see
"Retiring a published package" in [update-and-release.md](./update-and-release.md).

## Who does what

| Step | Where |
| --- | --- |
| The app names its player and asks `mediaLibrary.openStream` | the app |
| Original, stream, or refused, and why | `stream-decision.ts` (library) |
| What a smaller picture is: box, bit rate, sound | `media-renditions.ts` (`@dominevo/types`) |
| Its filter and encoder settings | `ffmpeg/rendition.ts` (`@dominevo/types`) |
| Segment starts from the file's own tables | `keyframe-index.ts` (library) |
| The plan goes to `mediaTranscode.start` | `stream-session.ts` (library) |
| Slot, disk, token, lease, one end reason | `sessions.ts` (converter) |
| Whether the cameras' detection has room for it | `detection-guard.ts` (converter) |
| Which stretch is being copied, seeks, waiting | `conversion.ts` (converter) |
| One ffmpeg child, read at the player's pace | `runner.ts` (converter) |
| What the player reads | `stream-plane.ts` (converter) |
| Which subtitles the stream offers, and their names | `stream-subtitles.ts` (library) |
| The text of a piece of a rendition | `subtitle-renditions.ts`, `subtitle-runner.ts` (converter) |

`original` means: play the file as today. The library never tells the app the path, and the converter
never judges a person: it asks `conversionSource`, and uses an answer for ten seconds. The library reads
accounts and the Media right at most five seconds late, so a title hidden stops a film within ten
seconds, a disabled account or a withdrawn right within about fifteen.

## The app

`use-player-stream.ts` asks by itself for a file the device never plays, and once with `failed:
'original'` after the player gave up on a file; a file that plays is never asked about. The playlist
covers the whole film, so positions on the stream are the film's own. Another sound track is another
stream. The app renews, closes on leaving or on a hand-over to a TV, and opens again where the picture
was when a stream ended or sleeps (once, until the new one loads). A browser that cannot play a
segmented playlist by itself does not ask. A player error while a renewal is in flight is answered
by that renewal: a new stream, or the failure page. A file that plays on the device and then fails is
told as that failure when the hub has no stream of it: the converter is named only for a file the
device cannot play.

On a stream the sheet lists the renditions the player reports, a file's among them, and loads nothing
beside the video. The preferred language, "off", the choice the series remembers, the pick made on the
title's page and the size apply as for direct play; the page's pick holds until subtitles are picked
in the player, whatever sound is picked. There is no delay: a rendition cannot be shifted, so it is
not offered. A subtitle found online while a stream plays is added by opening the stream again at the
same position.

The player library reports no text track in a browser, so no rendition is listed there. The subtitle
files beside a film are loaded beside the stream instead, as for direct play, with their delay; the
tracks inside the film cannot be chosen there.

## The names of tracks

The probe reads the `title` in the metadata block of each sound and subtitle stream (never an
attachment's, the container's or a chapter's) and whether it is marked for the hearing impaired.
A file probed before that is served with no title and probed again by the scanner, 50 files per
scan, the one asked longest ago first, so a library catches up over its scans. The app names a list
of tracks together (`trackLabels`): language and title; on a Chinese track `chs` / `zh-hans` / `sc`
and `cht` / `zh-hant` / `tc` read "Chinese (simplified)" / "(traditional)", keeping the rest of the
title only when two would read the same. What still reads the same is told apart by the forced and
hearing-impaired flags, then the format, then a number. On a stream the hub answers each rendition's
title beside its name. A track direct play reports is named from what the player itself says. The
choice a series remembers is still a language, and a pick on a title's page a language and which
track of it.

## Subtitles

With at least one text subtitle `index.m3u8` is a master: one `EXT-X-MEDIA:TYPE=SUBTITLES` for each
text track inside the film (ASS, SSA, SubRip, MOV text, WebVTT) and each subtitle file beside it, and
one `EXT-X-STREAM-INF` for the picture (`video.m3u8`). That line states `BANDWIDTH`, and what the probe
read: `RESOLUTION`, and `VIDEO-RANGE` (`PQ` for HDR10, `HLG`, `SDR` for eight bits with no transfer
named). `CODECS` and `FRAME-RATE` are not stated: the probe keeps neither the codec level nor an
exact frame rate, and a guess could keep a player from a film it can play. Without one it is the film's own playlist, as
before. Each has a name of its own (`Italian`, `Italian (forced)`, `Italian (file)`, `Italian 2`; a
track inside the film that has a title of its own carries it, `Chinese · chs[AAA]`, with quotes, line
breaks and anything past 60 characters taken out), its
language, `FORCED` where the track is forced, and no default. The language is the language subtag of
what the file says (`en` for `en-sdh`); a tag that names none leaves the track without one. Picture subtitles (PGS, VobSub) are not
text and are not in it.

A rendition (`sub<k>.m3u8`) is the whole film in pieces of one minute, and a piece is made when it is
asked for. A piece, not one file for the film: a track inside a film is spread over all of it, so the
whole text would mean reading the whole film a second time, and the player would wait for that. A
piece reads its minute, and 30 seconds before it for a line that began there, once, for every track
inside the film (`buildSubtitleExtractArgv`); one child at a time, at low priority, none before the
first request. The minute wanted last is read first and at most four wait; a minute nobody waits for any
more, or of a stream that sleeps, is given up. The picture's own playlist and segments wait for no text. The text goes through the
converter the library answers subtitle files with (`toWebVtt`, now in `@dominevo/types`); a file
beside the film is read once per stream and cut the same way. Times are the film's own, mapped to the
pictures by `X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000`.

The pieces stand under the same token as the segments, and every request asks the library again. The
paths of the subtitle files reach the converter only in `conversionSource`, for a person who may see
the title, and are in no playlist, name or log line. A read that fails, or a list of files that could
not be made, is tried once more within the request; then the piece is empty, with a warning
(`subtitles not read`: the track's number, the piece, the error code), and it is read again when asked
again. A list that failed reaches the converter as unknown, never as empty, and is not kept for the
ten seconds.

Two limits come from reading a stretch: a line that began more than 30 seconds before a piece is not
in it, and a file whose text is written far from its time (not laid out in order) can miss lines.

## The life of a stream

One per person and device; a new one replaces the old. `renewStream` every 15 s, or a segment asked
for, holds one of the slots: two, unless the setting says otherwise. From three up, one person never holds the last. After 45 s of silence the stream sleeps: no child, no files, the
address still works and a segment asked for wakes it if a slot is free. After 15 more minutes it
ends. Switching conversion off refuses new streams and lets the open ones end by themselves. End reasons are `MEDIA_STREAM_END_REASONS`; each stream logs `conversion ended` once.

## Giving way to detection

Every ten seconds the converter reads the counters of the cameras of its own node from the pipeline
runner, and judges what happened since the reading before. With no conversion for a minute, that is
the normal, for each camera and each set of active cameras: they share the engine, so more of them,
or heavier ones, are slower with no film to blame. While films are converted, three readings in a row over 1.5 times the
normal, or with 20 % more frames lost than those cameras normally lose, refuse new conversions as
`detection-busy`; three more end the newest stream with that reason, and so on. An engine that answers
nothing, with no normal known, only refuses new ones: after a restart it may still be loading. Three calm readings (1.2 times, 10 %) let
conversions start again. A sleeping stream that is asked for meanwhile stays asleep, and
`renewStream` says `waitingFor`. A reading that failed, had no new frames or other cameras than the one
before changes nothing; five minutes of them end a hold. Nothing is read while conversion is switched
off and no film is open. Without detection on the node, or with a pipeline too old to count, there is no guard.
The judging is `DetectionLoadWatch` (`packages/types/src/pipeline/detection-load.ts`), shared with the brake of the
[live conversions](data-planes.md) (D1293), which starts them reduced and refuses nobody. That one reads
every two seconds and goes by lost frames (D1309). The guard of the films pauses none: it refuses new ones, then ends the newest.

## Reading the logs

Every line has `itemId` and `sessionId`. `conversion started` says why and what happens to the sound;
`conversion first segment` how long the person waited; `conversion restarted` a seek; `conversion
refused` the numbers behind a refusal. The token is in no line, by a spec.

| The person sees | Look for |
| --- | --- |
| "Cannot play", at once | `conversion refused` with its `reason` |
| It starts and stops | `conversion ended`: `converter-failed` carries ffmpeg's own words, or the disk's error |
| "Busy" with few people watching | `conversion refused` with `of: person`: that person holds all they may, `ownLimit` |
| Refused or stopped for the cameras | `new conversions wait: detection is slower than normal` (`timesNormal`, `lost` against `normallyLost`), then `conversions may start again` |
| Detection slow, and nothing waits | `the load of the detection cannot be read` says why there is no guard |
| Every seek is slow | many `conversion restarted`; `conversion first segment` for the disk |
| A reduced quality stops after half a minute | `conversion ended` with `too-slow`: `recentSpeed` is the film made per second of work over the latest `recentMs`, `speed` over the whole stream; lower `maxEncodes` |
| Automatic plays the film itself on a slow line | `automatic: no smaller picture, decided again` with the `reason` the smaller picture could not be had |
| A reduced quality is refused with few people watching | `conversion refused` with `encoder-busy`: `used` of `limit` smaller pictures |
| `503` on every segment | `stream not served`: the library does not answer |

## A smaller picture

`openStream` takes `quality`: `automatic`, `original`, `720p`, `480p`, `360p`. The three sizes are the renditions of
`media-renditions.ts`: a box the picture is fitted in and never enlarged to (1280x720, 854x480, 640x360), 4, 2 and
1 megabit a second for picture and sound, H.264 High in eight bits, stereo AAC. An offline copy reads the same table.

- A size is offered only for a film larger than its box. Asked for another, the hub answers the film itself
  (`original`, or the copied stream), and the answer's `quality` says what it carries. Every answer but a refusal
  lists `qualities`: what this title can be watched as, best first, with the kilobits a second each takes.
- HDR10 and HLG are mapped to SDR. Dolby Vision offers no smaller picture (`picture-conversion-needed`, cause
  `dynamic-range`). A film nobody probed is refused (`not-probed`, cause `quality`): its size is not known.
- The sound beside a smaller picture is always made again; the track and the subtitles are chosen as for the original.
- The playlist is the one of a copied stream: the film's own keyframe times. The child puts a keyframe at each later
  segment start and begins at the exact picture (`exactStart`), so a seek starts a child whose segments and header are
  those of any other. Nothing but about three minutes of film is on the disk, as for a copy, counted at the
  rendition's rate.
- `maxEncodes` (settings, default 2) of the conversion slots may make a smaller picture at once. One more
  is refused as `encoder-busy` with the numbers; a sleeping one that cannot wake says the same in `waitingFor`. At 0
  the hub makes none: the library asks the converter (`limits`) and offers no smaller size in `qualities`, and no
  `good` or `light` offline copy. A converter that does not answer is not "none": the offers stay.
- A hub that makes the picture slower than the film plays ends the stream as `too-slow`. It is judged on the child's
  latest thirty seconds of work (`SLOW_AFTER_MS`), picture by picture (`pace.ts`): ended when the film made in them
  is more than five seconds short (`SLOW_SLACK_SEC`), under about 0.83 times the film's pace. Work is counted between
  two pictures of the same child: its start after a seek, the stretch a seek threw away and the time it waits for its
  player are not counted, and a child that gives no picture at all counts as work for nothing.
- One child has four threads each for the decoder, the filters and the encoder (`RENDITION_THREADS`), whatever the
  number of cores.
- A picture the film marks as interlaced is deinterlaced, one picture for one; a progressive one passes untouched.
- The same film, made the same way, asked again by the same device is the same stream (`conversion reused` in the
  log): same address, and what it made is still there.

**Automatic** is the film itself unless the app names a line (`bandwidthKbps`) that does not carry it; the hub then
starts with what `pickAutomaticQuality` picks from `qualities`. A film whose own rate is not known (no length) is the
film itself unless the line does not carry the best smaller picture. When the smaller picture Automatic picked cannot
be had (`encoder-busy`, `conversion-off`, the converter not answering, no keyframe index) the hub decides again for
the film itself and gives it, or the ordinary copied stream, or that one's own refusal; a quality the person named
keeps its refusal. While it plays, the app calls the same function with
what it measures, the quality in use and the time since the last change, and opens the stream again at the position
when the answer differs. Down at once below 1.15 times the rate in use; up only with 1.5 times, and not within a
minute of a change. Why not several variants in one playlist: D1347.

Measured speeds and how the limits follow: D1347.

## Limits

5 GB for all streams together, and no start that would leave less than 10 % of the disk free. About
three minutes of film per stream are on the disk. The folder can be moved in the settings, to a full path;
the addon writes in, and at start empties, only `dominevo-conversion/<id of this hub>` inside it. Two hubs
may share a folder; a hub restored from a backup takes a new id (`hub-id.ts`), and what the old id left
there stays. A copy of the whole volume keeps the id: do not let such a copy share the folder. A folder
chosen earlier is emptied at the next start; if its disk is not there then, it is forgotten and what it
holds stays: delete it by hand. A folder with
anything in it that the addon did not write is left alone: `a folder for temporary films was left alone`
says which, and why; delete it by hand.

A shutdown waits 1.5 s: a child stuck in a read of a dead disk cannot be killed, and what it leaves goes
at the next start.

A smaller picture names the time of every later segment on the child's command line, at most 10 000 of them. A hub
on Windows takes 32 767 characters on one line, which is about 3 500 times: a smaller picture of a film of some six
hours or more cannot start there. Not handled.

A film that is interlaced and does not mark its pictures so is scaled as it is: only the mark is read.

## Not built yet

A picture made at the film's own size (for a player that does not decode it), hardware encoders, picture subtitles, a delay of a stream's subtitles, TVs, files
without keyframe tables.
