---
title: Casting library media to a TV — media-cast sessions, the Chromecast and DLNA providers, the LAN origin rule
covers:
  - packages/addon-provider-chromecast/**
  - packages/addon-provider-dlna/**
  - packages/addon-media-library/src/cast/**
  - packages/addon-media-library/src/rn-app/media-cast.ts
  - packages/addon-media-library/src/rn-app/use-media-cast.ts
  - packages/addon-media-library/src/playback-prefs.ts
  - packages/addon-media-library/src/progress-cadence.ts
  - packages/addon-media-library/src/rn-app/media-card-menu.ts
  - packages/addon-media-library/src/rn-app/media-continuity.ts
  - packages/addon-media-library/src/rn-app/media-playback-prefs.ts
  - packages/addon-media-library/src/rn-app/use-playback-prefs.ts
  - packages/addon-media-library/src/rn-app/use-playback-device.ts
  - packages/addon-media-library/src/rn-app/use-title-progress.ts
  - packages/addon-media-library/src/rn-app/media-foreground.ts
  - packages/addon-media-library/src/rn-app/use-series-language.ts
  - packages/addon-media-library/src/rn-app/use-continue-dismiss.ts
  - packages/addon-media-library/src/library-index.ts
  - packages/addon-media-library/src/library-browser.ts
  - packages/addon-media-library/src/browse.ts
  - packages/addon-media-library/src/library-search.ts
  - packages/addon-media-library/src/watch-state.ts
  - packages/addon-media-library/src/language-text.ts
  - packages/addon-media-library/src/rn-app/media-browse.ts
  - packages/addon-media-library/src/rn-app/use-media-browse.ts
  - packages/addon-media-library/src/rn-app/media-home.ts
  - packages/addon-media-library/src/rn-app/use-media-home.ts
  - packages/addon-media-library/src/rn-app/media-frame.tsx
  - packages/addon-media-library/src/rn-app/media-absent.ts
  - packages/addon-media-library/src/rn-app/use-absent-episodes.ts
  - packages/addon-media-library/src/rn-app/media-file-facts.ts
  - packages/addon-media-library/src/rn-app/use-title-facts.ts
  - packages/addon-media-library/src/rn-app/media-start-tracks.ts
  - packages/addon-media-library/src/rn-app/use-start-tracks.ts
  - packages/addon-media-library/src/rn-app/use-kept-scroll.ts
  - packages/types/src/capabilities/media-cast.cap.ts
  - packages/types/src/capabilities/schemas/tv-search.ts
  - packages/system/src/builtins/device-manager/tv-search.ts
  - packages/system/src/builtins/device-manager/tv-providers.ts
last-verified: 2026-12-25
---

# Casting library media to a TV

The hub plays a library item on a TV by driving the receiver itself (CastV2).
The phone is not involved, so the cast survives the phone app closing and the
hub can write the viewer's progress. The decision and its rejected alternatives
are in [D1197](../decisions/adr-1197-the-hub-casts-a-cast-target-is-a-media-player-device.md).

## Who does what

| Part | Where |
| --- | --- |
| `media-cast` capability (the contract) | `packages/types/src/capabilities/media-cast.cap.ts` |
| Sessions, delivery decision, origin, progress writes | `packages/addon-media-library/src/cast/` |
| CastV2 client, mDNS discovery, device adoption | `packages/addon-provider-chromecast/` |
| UPnP client, SSDP discovery, device adoption | `packages/addon-provider-dlna/` |
| The cast target device | a `DeviceType.MediaPlayer` device, through the `media-player` capability |

A cast target is a `media-player` device that declares the accepted-formats
feature. `listTargets` returns exactly those devices.

A target the hub has not read yet (it was just added, or the hub just started) is listed with
`awaitingFirstReading: true` and state `unknown`, never `off`. In the slice this is `lastChangedAt`
equal to `MEDIA_PLAYER_NOT_READ_AT`. It ends with a reading, or with `off` when the receiver does
not answer or is disabled.

## TVs on the network that are not devices yet

`device-manager` serves the search, because it owns discovery, the proposals, identity and adoption.
All three methods are for administrators only.

| Method | What it answers |
| --- | --- |
| `startTvSearch({})` | the search as it stands, at once; one that runs is not started twice |
| `getTvSearch({})` | `state` (`idle`, `searching`, `finished`, `failed`), `providers`, `found`, `notSearched`, `switchedOff` |
| `addFoundTv({ id })` | the device id and `alreadyAdded`, or a `reason` |

- **Who is asked.** Only the providers whose status says `findsOnNetwork: ['video-player']`.
  `providers` is `none` or `off` only when every provider answered; otherwise `unknown`.
- **`found: null` is not an empty list.** It means no search of the last 5 minutes has an answer. A
  failed search keeps the last answer while it is that fresh. A search that some add-ons could not
  do is `finished` and names them in `notSearched`. The ones not asked because they are switched off are
  in `switchedOff` instead; when all are off, `providers` alone says it. An error of the network scan counts as not done
  here; every other discovery still ignores it.
- **What was found is the discovery proposals.** There is no second store. A read takes the ones
  seen since the last finished search began, so a TV that did not answer it is not offered. A
  dismissed proposal is not offered either.
- **A TV that answers to both add-ons is listed twice**, and each row names its add-on. Nothing such
  a TV says proves it is one: a cast receiver tells no MAC (its own information page answers all
  zeros), a renderer at most holds one in its UDN, and the same address proves nothing.
- **When there is proof** (the same MAC and the same IP, the grade a link is made at without asking)
  two finds of different add-ons are one entry, and a TV that is a device through one add-on is not
  offered through the other. Two finds of ONE add-on are always two TVs, so a match with both of them
  proves neither.
- **Speakers.** A cast receiver announces whether it has a screen (`ca`), a renderer lists what it
  takes. One that says it shows no video is left out; one that does not say has `playsVideo: null`.
- **Adding** goes through the same adoption as every other device, with its owner rule
  ([D1256](../decisions/adr-1256-the-hub-decides-the-owning-integration-before-the-device-is-created.md)). Adds run one after the other, so the same find added twice
  is one device.

## Flow

1. `listTargets` — media-player devices that declare the accepted-formats feature.
2. `start({ itemId, deviceId, positionMs, audioTrackIndex?, subtitleId?, takeOver? })`.
3. Probe check — `decideCastDelivery` decides whether the receiver can play the
   file directly, or refuses it (see Refusals).
4. Origin — `resolveCastOrigin` picks the LAN HTTP origin (see the origin rule).
5. One `playMedia` call on the receiver, with an absolute signed link
   `<lan http origin>/addon/media-library/link/file/<id>?u=&exp=&sig=` and the
   WebVTT subtitle link when a subtitle was chosen.
6. The session follower reads the device's media-player slice every 2 s. It
   writes the STARTING user's progress at most every 10 s, and once at the end.
   Taken-over and load-failed sessions write nothing. Each write logs
   `media-cast progress written`.

**A start the receiver did not take never costs the person their place.** Until the receiver was
once seen at the requested start (15 s before it counts: a seek lands on a key frame), its position
is not the person's. Nothing is written, `media-cast progress held` is logged once, and `stop`
answers the requested start, and so does the ended session, which is what "Continue here" opens at. A
requested start past the end of the film means its end. This holds for every kind of receiver and every way a session ends.
Saving resumes when the film gets to the requested start. A seek through the hub before that
replaces the requested start. A film played to its end counts as watched wherever it began. A start
at 0 is saved from its first position. The session still reports the position the receiver really
shows. A place chosen with the TV's own remote before the requested start cannot be told from a
refused start, so it is not saved.

Track selection does not exist yet: the receiver plays the file's default-flagged
audio stream, else the first, and the delivery check judges that stream.
`audioTrackIndex` is the ordinal among the file's audio streams (0 is the first
audio stream), not the container's stream index, and is accepted only when it
names that played stream; any other is refused `audio-track`. A start that asks
for no track passes none to the receiver.

When `start` takes over a receiver held by another session of this hub
(`takeOver`), the old session ends `taken-over` with a final progress write for
its own user, at the last position the receiver reported for the old link. A
take-over by foreign playback writes nothing.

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
- `container` — only mp4 plays directly. webm is refused too (the probe reads
  "matroska,webm" as mkv, so it never reaches the check) until slice 1b remuxes it.
- `video-codec`, `audio-codec`, `resolution` — the receiver cannot play the stream.
  An HDR video stream on a receiver that does not take HDR is `video-codec`; an
  unknown HDR is not refused.
- `audio-track` — `audioTrackIndex` names an audio stream other than the one the
  receiver plays.
- `receiver-unavailable` — the receiver is not connected; nothing was sent and no
  session was created. Any other `playMedia` failure is logged and rethrown.
- `busy` — the receiver holds another session or another app, unless `takeOver` is true.
- `not-found` — unknown item, or the device is not a cast target.
- `no-lan-origin` — see the origin rule.

Transcoding and remuxing for the refused formats are later slices (see Next slices).

## Session end reasons

| Reason | When |
| --- | --- |
| `stopped` | the viewer stopped the cast |
| `finished` | the receiver went idle with `idleReason` finished after showing the session's own link, or went idle after playing at 90 % or more. The final write uses the duration as the position when the receiver said finished |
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
- The address is re-resolved from discovery hits when the receiver moves. With no open connection
  the new address is dialled at once. An open one stays while the new address is dialled beside it,
  and is replaced when the receiver answers there, with no moment offline; a failed dial keeps it and
  is tried again at the next sighting. The comparison is with the address the open connection was
  dialled at, so one that reached another receiver at the old address is left.
- A hit always carries an IP address: the passive listener joins an mDNS answer with an address
  record heard in the same 5 s batch and leaves out one without, so a `.local` name never becomes
  the host.
- A stock receiver speaks only on a state change or when asked, so while a media
  session plays the connection sends a media GET_STATUS to the app every 5 s;
  the slice's position advances from those answers. `positionUpdatedAt` is the
  time the receiver reported the position (null with no position, unchanged by a
  volume-only status). A later status that leaves out `media` keeps the known
  content id and duration of the same media session.
- The receiver's `idleReason` maps to the slice's `idleReason` (`finished`,
  `stopped`, `error`, `interrupted`); it is set only while the player is idle.
- A reconnect to a receiver whose stock media app is running CONNECTs to the app
  and asks for its media status, so the session, the content id and play, pause,
  seek and stop work again. Until that status arrives the previous slice stands
  (volume follows), or `on` when there is none: a reconnect never reads idle and
  never ends a cast session. `connectNow` is a no-op while a link is open or
  connecting.
- Enable and disable follow the `DeviceEnabled` and `DeviceDisabled` events live.

## The DLNA provider

A second kind of cast target behind the same `media-player` capability; the sessions do not know
which one they drive. What differs from the Chromecast provider:

- **Discovery** is SSDP: `getDiscoveryModes` declares a search for `MediaRenderer` versions 1, 2 and
  3, because a loosely built TV answers only for its own version and announces only that one. An
  answer and an announcement carry an address and nothing else, so classification reads the
  description at `LOCATION`, six at a time and at most 25 s per batch. A TV that does not answer is
  logged and dropped until its next sighting. A renderer whose list of formats holds no video (a
  speaker) is dropped and logged.
- **Identity** is the UDN (`dlna:<udn>`), checked on every connection, so a device with another UDN
  that took over the address is never driven.
- **A change of address** is followed by itself, narrowly, because the protocol authenticates nobody
  and home addresses do change. The present address is always asked first, twice when it fails. The
  device moves only when that address no longer leads to the TV, and never while something plays. When
  two addresses answer with the same UDN the present one stays, with one warning that names both. When
  the new address falls silent and the former one answers, the device goes back (remembered until the
  addon restarts; after that the TV's next announcement does it). Every move is logged at info with
  the old and the new address.
- **Accepted risk:** a device on the home network that copies the UDN of a TV that is off can be
  taken for it, and stays in its place while it answers. What it can receive is a film somebody
  starts on that TV: a link to that one title, which expires.
- **Untrusted network.** Descriptions and answers have a size and a time limit, a document type
  declaration is refused, a redirect is an error, and every address asked must be plain HTTP on the
  host that answered discovery. What a TV writes in an error is not logged: it can hold the link.
- **Status is polled.** While nothing plays the core's scheduler looks once a minute
  (`device-state-refresh`), which also shows that another sender began. While something plays or is
  starting the device asks on its own timer, every 1 to 2 s, and every 5 s for a TV that fell silent.
  That timer is an exception to D1062: the scheduler runs a device at one fixed cadence, and a film
  needs a faster one only while it lasts. Asking for the accepted formats reads the TV first, so a
  start on a TV somebody else uses is refused `busy`. A TV silent for 15 s reads as off.
- **Published address.** What a TV names as playing is published only when it is an http(s) address
  of a sane length, and without its query. Anything else reads as `on`: taken, by something unnamed.
- **Accepted formats** come from the TV (`GetProtocolInfo`). H.264 and AAC come with any video
  container it lists; HEVC, AC-3, E-AC-3, MP3 and 4K only when an entry names them; HDR is never
  claimed. A TV that does not say is taken to play mp4 with H.264 and AAC up to 1080p, and the log
  says so.
- **Start position** is a seek once the TV reports playing (25 s for that, 15 s to arrive). Until it
  is over the player reads `buffering` with no position, so the zero of a film that is loading is
  never saved as progress. A TV that refuses the seek plays from the beginning, and the saved place
  is kept (see Flow).
- **The end** has no reason on this protocol. Stopped within 5 s of the end is `finished`, else
  `stopped`, or `error` when the TV says so. An idle TV names no film and no position.
- A TV that does not name the address it plays is taken to play the film it was handed, until it
  stops or shows another length.
- Subtitles are sent only to a TV that lists WebVTT.

## Next slices

- **1b** — copy-only remux through an HLS service, for files the receiver cannot
  play as they are and that need no re-encode.
- **2** — transcoding for the rest.

"Paused on <device>" is built: see [Continuity between devices](#continuity-between-devices).

## The Media app

The viewer's Media app (`packages/addon-media-library/src/rn-app`) is a client of this
capability and holds no state of its own:

- **"Play on"** on the movie page, the series page and in the player opens one sheet
  (`MediaCastSheet`). Each TV reads free, busy, not reachable or cannot play it. Still asking,
  could not ask and none found are three texts (`castTargetsView`): an unanswered `listTargets`
  is never shown as "no TV", and the button is hidden only when the hub answered that it has
  no such capability.
- **An administrator also sees the TVs found on the network** (`useFoundTvs`, `MediaFoundTvs`), under
  the known ones, which stay usable meanwhile. Opening the sheet calls `startTvSearch`; `getTvSearch`
  is read every 1.5 s until the search is over and no longer once the sheet closes. "None found" is
  said only of a search that finished and asked every add-on that is on (`foundNote`): failed, not
  answered, partly done, add-ons off and no add-on each have their own sentence. An add-on in
  `switchedOff` has a line of its own, never the sentence of a search that did not work. Anybody else
  causes no call to the three methods.
- **Adding from the sheet** keeps the row busy until `listTargets` no longer says
  `awaitingFirstReading`; the TV is then in the first list, chosen unless the person picked another
  one before or meanwhile, and nothing starts. An add without an answer in 45 s is said so and can be
  repeated: the hub answers the same device. It may also have worked, so `getTvSearch` is read again
  then and whenever the known TVs change, and a TV that is a device loses its "Not added" row. An added TV that `listTargets` does not have after 30 s is said to
  be late.
- A known TV with `awaitingFirstReading` reads "Checking", not "Not reachable".
- The hub says whether a TV can play a file only when `start` is asked. A file refusal
  (`CAST_REFUSALS`) marks that TV "cannot play it" with the reason in plain words for the rest
  of the sheet; `busy` asks before `takeOver`; the other refusals are a sentence under the list.
- **The remote** (`/cast/<sessionId>`, `MediaCastRemoteScreen`) follows `get` and sends
  `control` and `stop`. "Next episode" is a `start` of the next item with `takeOver`.
  "Continue here" is `stop` followed by the local player at the position `stop` returned; when
  `stop` returns no position the last one the session reported is used, and when that is unknown
  too the player opens without a position and resumes from the saved progress.
- **"Playing on <TV>"** is a bar at the foot of every Media screen while `list` holds a
  session that has not ended (`MediaCastBar`); a title's own page shows a banner in its place.
  Both concern only the signed-in person's sessions (`activeSession`, by `auth.me`): `list`
  shows an administrator everyone's sessions, and another person's session is a busy TV in the
  sheet, with the replace question, never a remote. While the signed-in person is not known,
  no session is treated as theirs.
- **The start position is never a guess.** A `start` carries the player's position once the
  picture reported a duration; before that, the position the player was asked to open at or
  the saved progress. While the saved progress has not answered the sheet says so and keeps
  the start button off, because `positionMs` is required and a `0` would overwrite the progress.
- **"Never begun" and "not known" are two answers.** `getProgress` answers `null` when the person
  never began the title; a failed or unanswered read is `undefined` in the app and is never drawn
  or played as the start. The player opens no picture, and so writes no position, until it knows
  (`startPositionMs`); after a failure it offers Retry or "Start over", the one way to begin at
  zero without an answer. The film page shows Retry in the place of Play, "Next episode" on the
  remote asks again and sends nothing if that fails too. A re-read that fails keeps the last
  answer, so that answer is kept as new as this app's own writes (`media-progress-cache.ts`): the
  hub's answer to `setProgress` is cached when playback stops and at the first position of a title
  that had none, a mark at once, and the later `updatedAt` wins. A stop
  keeps the last write that landed before its own answer, which may never come. A mark on a series
  forgets the position of every other episode, also under an open page, and the cached rows take the
  mark that was asked, except a row newer than it, which the hub keeps too (`media-mark-cache.ts`).
  A mark reloads nothing: the hub's answer is stamped on the episode's row, its season's watched
  count and Continue watching, what cannot be derived is re-read behind the page, the row turns a
  wheel while its mark is on the way (`media-mark-pending.ts`), and of two marks of one item only
  the latest one's answer is applied. The series page holds the season on screen from the first mark, while its Play
  button follows what is left to watch, also into the next season (it keeps what it had until
  that season's episodes answer). The marks of a season are only in the page's one menu.
- **A position counts once the picture went on from its start.** A player reports positions that are
  nobody's: an iPhone opens the top of the file, says 0 and only then jumps to the start. Until the
  picture moved on from the place it was asked to be at (`media-player-wait.ts`), a position far from
  that place is neither shown nor written, whatever ends the wait (Retry after 30 seconds, an error,
  a pause, the way out, the background), and Retry, a subtitle change and a TV go by the place asked
  for (`use-player-progress.ts`). A seek is held the same way. A landing up to 30 seconds past the
  place (a file with few places to start from) is one. A picture that steadily plays on elsewhere for
  3 seconds did not take the start or the seek, and runs there: a film that plays is never given up.
- **A start the player ignored does not cost the saved position.** The film plays from the top, the
  person is told once, and the place it was left at is held: nothing is written until playback
  reaches it, the person goes somewhere themselves (a seek the player takes, "From the beginning") or
  the film ends. An intro skipped by itself is not the person's choice, a Retry keeps what is held,
  and a TV is sent to it. A landing up to 30 seconds early is held the same way, without a word.
- **A place the person chose is written on the way out**, also when the picture never got there
  (paused, dragged, closed).
- **What the hub log has of a wait.** The log of the hub has the waits that say
  something: `playback wait lasts` from 5 seconds, `playback wait ended` when it was long or the person
  closed or paused it, `playback wait given up`, each with `cause` and `loaded`.
- **The remote's bar shows the place asked for until the TV went there**: a report nearer the asked
  place than the old one (`MediaCastSeekBar`), for 5 seconds at most.
- **A title on a TV has no remembered position.** The hub writes it, so the app drops its cached
  copy when a TV takes the title, when this person stops it, when `get` says it ended, and when `get`
  answers `null` (the hub no longer knows the session, so nobody will say where it got to; when the
  app does not know what that session played, every title it sent to a TV is dropped). The
  closing player's last write is not cached either, until this device plays the title again, and a
  position written before a TV took or left the title is never cached after it. The
  app does not hear of an end while no remote is open, nor of a playback another device started:
  there it learns the position from its next read. The film page, the series page and the
  home's top title ask `getProgress` whatever the list says, "not begun" included, and send no
  start position until it answered: the list's copy may be old. The position is tied to its title,
  so a sheet left open while the page moves on to another episode does not start at that one's.
- **Polling** stops when nobody looks: the sheet asks `listTargets` and `list` only while open,
  the bar only while its screen is focused, and a session that ended is no longer asked.
- The capability has no method to change the audio or subtitles of a running session and none
  to ask "can this TV play this item" ahead of `start`; the app offers neither.

## Continuity between devices

What follows a person from one device to the next is kept on the hub by `media-library`, keyed
by the session's user. The caller is never read from the input: the provider and the store pick
named fields only, so a user id written into an input, at any depth, moves nothing. An
administrator reads and writes their own rows like anyone else.

- **Playback preferences** (`getPlaybackPrefs`, `setPlaybackPrefs`): autoplay of the next
  episode, "are you still watching?" and after how many episodes, what to do during a series
  intro, the preferred audio and subtitle language. A field that reads `null` was never chosen
  and the app shows its default; an empty language is the explicit "none". Subtitle size stays
  on the device.
- **The one-time hand-over.** These values used to live on the device. The first time a device
  reads the hub's preferences it sends the values that differ from the defaults with
  `onlyUnset: true`, which writes only the fields the hub does not hold, and then marks itself
  done in the app's per-hub, per-person storage. It is its own step, apart from the read: a
  refused hand-over hides nothing and shows no error, the mark stays unset, and the next open
  tries again. Only fields the hub holds nothing for are handed over.
- **The settings are always usable.** The device keeps a copy of the playback values. While the
  hub's values are not known (not answered yet, or the read failed) the settings screen and the
  player use that copy, one line on the screen says so, and a failed read offers a retry. A
  change made meanwhile is kept on the device and sent when the hub next answers a read (it
  waits in memory: closing the app before then leaves it on the device only). Every value read
  from the hub refreshes the copy, so the player has the latest when the hub is unreachable. A
  refused write puts back only the fields that write named, on the screen and in the device's
  copy (the default, where the hub holds nothing). A change made before the device's stored
  values were read is stored on top of them. The app caches the hub's answer per person
  (`playbackPrefsKey(userId)`): the shell clears its cache on a hub switch, and nothing here
  relies on it doing so when another person signs in. The title says "on all your
  devices" only when the hub keeps the values.
- **The language of a series** (`getSeriesLanguage`, `setSeriesLanguage`): an audio or subtitle
  pick made in the player of an episode is stored for that person and series, and applied when
  any episode of it opens. Each half falls back to the person's preferred language on its own.
  An external subtitle file is remembered by its language like a track of the file; one that
  names no language changes nothing remembered. A series the person may not see answers nothing.
- **The device of a position.** `setProgress` accepts `device: { id, name }` and stores it in
  the same row as the position, under the same rule: the later `updatedAt` wins, so an older
  write replaces neither the position nor the device. The id is minted by the app and kept on
  the device. The name is the one the hub knows the registered phone by; a browser, a desktop
  and an unregistered phone have none and send `null`, which the app shows as "another device".
  An id is never shown. A position written by a cast session carries no device.
- **"Paused on <device> at 41:07"** (`MediaPausedOnCard`, `pausedElsewhere`) is shown on the
  movie and series page when the saved position names another device, the title is not watched,
  there is something to resume and no TV is playing it. The time is the one the page resumes at;
  the page's own resume button is the way on. It steers nothing: no device controls another.
- **"Playing on <device>".** Every stored position also carries `receivedAt`, the hub's clock at
  the moment the write landed. A read reports `recent: true` while a position signed by a device
  arrived within `PROGRESS_PLAYING_WINDOW_MS` (two of the player's own write intervals,
  `PROGRESS_WRITE_INTERVAL_MS`, both in `progress-cadence.ts`), and the same card then reads
  "Playing on <device> · 41:07" with "Continue here", which opens the local player. A watched
  mark, a cast session's write and a row stored before `receivedAt` existed are never recent.
  - **The write says whether playback goes on.** `setProgress` takes an optional `playing`. The
    player sends `true` with a periodic write and `false` with the write it makes on pause, on
    exit, at the end, when it hands over to a TV and when the app goes to the background; a
    position stored with `false` is not recent from that moment, whatever the window. A stop
    is written even when the position did not move since the last write, once, and a restart at
    the next move. A write without the field (an older app) keeps the window rule alone.
  - **The page keeps asking while it is looked at.** `useTitleProgress` re-reads the position
    every `PROGRESS_REREAD_INTERVAL_MS` while the title page is focused and the app is in the
    foreground (`media-foreground.ts`: the app state, and the tab's visibility in a browser),
    and at once when the page comes back with an older answer. Out of focus it asks nothing.
  - **A claim expires on the client.** The page believes an answer for
    `PROGRESS_CLAIM_LIFETIME_MS` (one re-read plus one write interval, so a re-read that is on
    its way does not make the note blink). Past that with no newer answer (the re-read failed,
    or nobody was looking) the card goes back to "Paused on <device>" and "Continue here"
    leaves with it; the position stays.
- **"Remove from Continue watching"** (`dismissContinue`) stores a mark for that person and
  title (the series, for an episode), stamped with the hub's clock. `listContinue` leaves the
  title out while its position reached the hub (`receivedAt`) no later than the mark, so playing
  it again brings it back; both sides are the hub's time, never a device's. A position that
  lands after the mark deletes it. The position and the watched history are not touched. In the
  app the card's menu opens from a long press, the secondary click, the keyboard's menu key and
  a screen reader's action (`media-card-menu.ts`). A touch browser reports one long press both
  as the press and as `contextmenu`: the second report within `CARD_MENU_REPEAT_MS` is the same
  gesture and opens nothing.

**Old and new together.** An app that sends none of this works against a newer hub: every new
field is optional. Against a hub without the new methods the app keeps the device's values in
use and says so on the settings screen, remembers no series language, and answers a removal
with a notice; `useCapClient().query` returning `null` is that signal.

## Browse and search

The Series, Movies and Videos lists and the search are answered by the hub, a page at a time.
The app never holds the library: it sends the section, the filters, the sort and a cursor
(`mediaLibrary.browse`), or a text (`mediaLibrary.searchLibrary`), and shows what comes back.

- **One index, one door.** `LibraryIndexCache` keeps one slim copy of the items in memory
  (ids, kind, folded titles per language, year, genres, people, added time). It is built on the
  first question, by bounded keyset pages, and one build is shared by everyone who asks during
  it. Every write to the items passes through `LibraryDb`, which counts writes per collection;
  an index built at another count is thrown away and rebuilt on the next question. A build
  that was overtaken by a write serves the caller who started it and is not kept over a newer
  one. A build that fails is an error for the caller and is not kept: a library that could not
  be read never looks empty.
- **What a person may see** is one rule, `LibraryBrowser.mayShow(userId)`. Both methods, the
  facet counts and the person pages take it with the index (`viewFor`), My list without it
  (`seenAmong`). The rule holds the hidden titles, the person's age limit and its switch for what has no
  rating (D1255). The user is the caller's; the provider picks named fields from the input and never spreads it.
- **Watched state** (not watched, in progress, watched) is computed from that person's progress
  rows only and cached per person (`WatchStates`); a progress write or a new index drops it.
- **Filters**: state, genre (series and movies) and decade of release. The counts beside each
  value are the hub's and are disjunctive: a group's counts ignore that group's own choice, so
  the other values stay reachable. A group lists every value the section holds, at zero when
  the other filters exclude it: a group never disappears because of another one. `total` is
  what matches, `sectionTotal` what the section
  holds; the app tells "nothing here yet" from "nothing with these filters" by the two.
  The age filter (`ages`) reads the same table of ratings as the limit.
- **Sort**: title, date added, release year, last watched. Titles are ordered with an
  `Intl.Collator` of the asked language, cached per language (`LanguageTexts`).
- **The cursor** is the sort key plus the id of the last item sent, never an offset, so a page
  stays correct while items are added or removed. A page is at most 100 items. The title key
  is cut to `ORDER_KEY_UNITS` where it is built, and titles equal up to there are ordered by
  id, in the list and in the cursor alike: every cursor the hub sends is one it accepts,
  however long the title. With the title sort the answer also names the letters present and a
  cursor for each: the letter rail on a phone restarts the list at that letter. A finger
  sliding on the rail shows the letter under it large and asks for it only when it leaves or
  rests 250 ms, so a fast slide reads one list, not one per letter passed. Titles that
  sort before the alphabet (digits, signs) are the entry `#`, first; those after it (other
  scripts) are the entry `…`, last. A list started at a letter shows a chip that takes it back
  to the start, and any new order, filter or letter puts the list at its top; a next page, a
  refresh and a return from a title leave it where it was.
- **Search** folds case and accents on both sides and matches plain text only (no pattern
  operator reaches a store), word starts first. The answer has three groups, titles, people
  and episodes, each bounded (60 at most) and with its total. The app asks for 12 of each once
  the text has been still for a moment, and offers "Show all" per group, which asks for 60;
  when a group holds more than that it says so and asks to refine the text. A person opens the
  list of their titles (`section: 'titles'` with `personId`); what is chosen there lasts as
  long as the screen and is not stored.
- **Old and new together.** A hub without these methods answers "no such method"; the app then
  falls back to the earlier lists and the earlier search, without filters. Only that answer
  does it (`isMissingMethod`): a deadline, a refusal or any other failure is an error on
  screen with a retry, never the older list. The earlier methods remain for an older app.
- **A watched mark** changes its tile in the pages already read at once. A list that is mounted
  then reads its loaded pages again behind the tiles, so a title leaves a filter or moves in the
  order without a loader; one that is not mounted is only marked as old and read when opened.
- **The choice per section** (filters and sort) is kept on the device, in the app's per-hub,
  per-person storage; the list waits for it, so it does not load once unfiltered and again.

Measured with 5,000 titles and 50,000 episodes on a desktop machine: the build takes about
half a second and about 31 MB, a page 3 to 5 ms, a search 3 to 6 ms. Every write to an item
costs one rebuild on the next question.

## Home and title pages

- **Shelves.** Continue watching, My list and Recently added have their own methods; the films
  and comedies not watched and the series to finish are `mediaLibrary.browse` with a filter, so
  they hold only what the library has and only what the person may see. A shelf is drawn when its
  answer arrives and has titles; the home says it is empty only when every shelf has answered.
  The comedy genre is the one the hub's own facets name (`comedyGenre`).
- **"See all"** opens the browse list with the shelf's filters (`listPreset`), without touching
  the choice kept for the section. Two inputs of `browse` make that list hold what the shelf
  holds: `shelf` (`continue`, `recent`) is the whole of a shelf whatever its kinds, and `playable`
  keeps the titles with something to play. An older hub ignores both and lists the closest
  section.
- **My list** has a page of its own, read 60 at a time. It is read from the list's own rows
  through `LibraryBrowser.seenAmong`: it builds no index and does not fail with it, and what the
  person may see is the same rule as in every other list (`mayShow`). Its green mark reads
  `watchState`, sent on the rows of `browse` and `listWatchlist`; a row without it is not marked.
- **On a computer** (`media-frame.tsx`) the sections stand in a column and the home opens with
  what is being watched, else what was added last. It is chosen only after Continue watching has
  answered, so it never swaps under the pointer.
- **File data** (resolution, audio and subtitle languages) is what the scan stored for the file;
  a page never probes a disk. A file whose probe failed or has not run shows no data. On a series
  page it is the data of the episode the main button opens.
- **Audio and subtitles before the start.** The choice is held in memory for that title and is
  what the player opens with. A browser cannot select a track inside the file, so there only
  subtitle files are offered; subtitles that are pictures are left to the player. A cast does not
  take the choice.
- **Absent episodes.** `mediaLibrary.listAbsentEpisodes` answers `null` when it is not known what
  a series should hold. Only an answer puts a "Missing" or "Out on" row in the list; a failure,
  a `null` and an older hub all show the episodes the library has and nothing more. A number the
  library holds is never listed as absent.
- **Trailer** opens the link outside the app; nothing plays in the page.
- **Back.** A browser forgets the scroll of a page the stack covers; `useKeptScroll` puts the home
  back where it was.
- **Older hub.** Without `browse` the home has the three shelves it had and "See all" on My list
  only.
