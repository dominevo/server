---
title: A film or an episode taken offline on a phone
covers:
  - packages/addon-media-library/src/offline/**
  - packages/addon-media-library/src/converter/offline/**
  - packages/types/src/capabilities/media-offline.ts
  - packages/types/src/ffmpeg/offline-copy.ts
applies-to:
  - packages/addon-media-library/src/offline/**
  - packages/addon-media-library/src/converter/offline/**
last-verified: 2027-01-01
---

# A film taken offline

Why it is like this: [D1346](../decisions/adr-1346-a-film-taken-offline-is-one-finished-file-behind-a-ticket-of-its-own.md).
Live conversion is another thing: [media-conversion.md](./media-conversion.md).

## Who does what

| Step | Where |
| --- | --- |
| The choices, who may, the copies and who holds them | `offline/copies.ts` |
| What the file must be: as it is, or picture copied | `offline/choices.ts`, over `stream-decision.ts` |
| The queue, one at a time, restart, disk limit | `converter/offline/queue.ts`, `job-files.ts`, `run-job.ts` |
| The one ffmpeg child, held and let go | `converter/offline/maker.ts` |
| The files of a ready copy and their tickets | `offline/open.ts` |
| The addresses | `offline/plane.ts` |
| Dropped, expired, swept hourly | `offline/lifecycle.ts` |

## Limits of one person

At most 25 copies and 25 GiB of made files across their devices, one copy always allowed (`offline/limits.ts`); past
it the answer is `person-limit`. At most 10 devices: the one unused longest gives way.

## Addresses

The address of a file is a bearer credential for that one file ([D1346](../decisions/adr-1346-a-film-taken-offline-is-one-finished-file-behind-a-ticket-of-its-own.md)).
Opening a copy again gives new addresses and keeps those a body is being sent for, up to 8 a file and device.

## The methods

The methods are on `mediaLibrary`: `offlineOptions`, `prepareOfflineCopy`, `listOfflineCopies`, `openOfflineCopy`,
`dropOfflineCopy`, `checkOfflineCopies`. The event `media.offline-copy-changed` names a copy and nothing else; the list
is the truth.

## Choices

`original` is the file as it is when the phone plays it, else an MP4 whose picture is copied and whose
sound is copied, or converted to AAC, as the live conversion decides. Its size is exact for the file as it is, and an
estimate for one that has to be made. `good` and `light` are the `720p` and the `480p` of `media-renditions.ts`
([D1347](../decisions/adr-1347-a-smaller-picture-is-one-description-made-in-software-and-automatic-is-chosen-by-the-app.md)):
a smaller picture the converter makes, H.264 with every chosen sound as stereo AAC, HDR mapped to SDR. Each is offered
only for a film larger than it and on a hub that makes smaller pictures (`maxEncodes` above 0; asked for anyway it is
`not-offered`), always has to be prepared, and its size is the most its rate allows for the film's
length (`null` when the length is not known) with one sound track, as a copy has when none is chosen: every track
chosen beyond it adds its own 128 kilobits a second, which the converter counts when it checks the room. A film whose original cannot be given may still offer them. A file nobody probed, or one that only a new picture would serve, offers nothing
and says why. Text subtitles become one WebVTT each. A subtitle inside the film says `mustPrepare`: choosing it makes
the converter read the film, whatever the film itself needs.

## The queue

One job at a time on a node, in the order asked, a smaller picture like a copied one: it is made with two threads each for
the decoder, the filters and the encoder, at the lowest priority, and needs on the disk what its rendition takes, not what the film does. It waits, and the running child is stopped where it is, while a film
holds a conversion slot or the detection guard holds new films back. When detection is slow and only the offline child
loads the node, the guard holds that child and no film is refused for it. A job is made while one of its holders may
have the title. Switching conversion off refuses new files to make. The queue is on disk in the converter's data folder
(`offline/<copyId>/`): a restart finds finished files ready and starts half-made ones again. A job folder that cannot
be read is left and logged; a queue that cannot start makes offline copies unavailable and changes nothing for films.

## Access

`checkOfflineCopies` answers, for each copy a phone holds: `keep`, or `remove` with `no-longer-allowed`, `age-limit`,
or `signed-out-elsewhere` (the person asking never asked for that copy). It is not part of the Media feature: a person
who lost that right is told `remove` for their own copies and `keep` for every other id. A title that left the library,
and an id the hub does not know, are `keep`.

An address answers `403` when its ticket is unknown or past its day, `404` when the person may not have the title or
the file is gone, `412` when the source changed (the copy is then `failed (source-changed)` and its made files are
deleted), `503` when what the person may see cannot be read.
