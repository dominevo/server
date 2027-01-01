---
title: YouTube in the Media app — the hub half: counted reads, followed channels, a person's Google account, handing a video over to be saved
covers:
  - packages/addon-media-library/src/youtube/**
  - packages/types/src/capabilities/media-youtube.cap.ts
  - packages/types/src/capabilities/media-link-save.cap.ts
last-verified: 2027-01-01
---

# YouTube in the Media app: the hub half

The app plays YouTube in the official embedded player. The hub only READS: search, channels,
videos, followed channels, a person's subscriptions. Decision record:
[D1351](../decisions/adr-1351-youtube-in-media-is-a-capability-of-its-own-read-through-the-homes-key-and-counted.md).

## Where things are

| What | File (`packages/addon-media-library/src/youtube/`) |
| --- | --- |
| The Data API client, answers parsed with Zod, failures classified | `api.ts` |
| The key looked up, the allowance checked and counted, answers kept | `reads.ts` |
| Counts per key and Pacific day | `quota.ts` |
| What was read, with the 30-day limit | `cache.ts` |
| What a person asks; the age-limit refusal | `service.ts` |
| Follows per person | `follows.ts` |
| The hourly read, its bound, the removal of people who are gone | `schedule.ts` |
| Google's two sign-ins | `oauth.ts` |
| Accounts per person, attempts, subscriptions, disconnect | `accounts.ts` |
| Handing a video to `media-link-save`; who may ask | `save.ts` |
| The settings form and the key check in words | `settings-section.ts` |
| The factory and the return route | `index.ts`, `wiring.ts` |

The capability is `media-youtube` (`packages/types/src/capabilities/media-youtube.cap.ts`). Its
settings are a cluster form of their own under that capability, not sections of the library's form.

## What a call costs

| Method | Searches | Other reads |
| --- | --- | --- |
| `getOverview`, `listFollowed`, `getFeed`, `getSetup` | 0 | 0 |
| `search` | 1 (0 when the same text was asked in the last day) | 1 for the videos, 1 for the channels, when not held |
| `openLink` | 0 | 1 (2 for a `@handle` seen the first time) |
| `getChannel` | 0 | up to 3: the channel, one page of uploads, its videos |
| `getVideo` | 0 | 1 when not held |
| `follow` | 0 | up to 3, so the feed is filled at once |
| `listSubscriptions` | 0 | 1 per 50 subscriptions, at most 6, once an hour per person |
| linking a Google account | 0 | 1, for the name of the account |
| `checkKey` | 0 | 1 |
| the hourly run | 0 | 1 per followed channel, 1 per 50 new or live videos, 1 per 50 channels once a day, 1 per 50 subscriptions of each linked account |

Every call is taken from the allowance BEFORE it is sent and stays counted once it was sent:
Google counts a call it refuses. A request that never left the hub (no name resolution, no
connection) is given back. When Google itself answers `quotaExceeded`, the day is closed for that
key whatever was counted here.

Each person has a share of the day (`PERSON_SEARCHES_PER_DAY`, `PERSON_READS_PER_DAY` in
`quota.ts`, collection `media-library:youtube-shares`): past it the answer is `share-finished`
with the next Pacific midnight, and what the hub holds is still served. The hourly run is counted
in nobody's share and takes none of the reads kept for people (`READS_KEPT_FOR_PEOPLE`).

The same question asked while its answer is under way joins it; a person whose share is used up is
refused alone, and whoever joined them asks for themselves. What Google did not know (a video,
a handle, a channel) is remembered for `GONE_FRESH_MS`. A `pageToken` is accepted only when the hub
handed it out for that search text or that channel; any other is `not-found` and costs nothing.

## Answers that are not data

Every read answers `{ ok: true, … }` or `{ ok: false, reason, until }`. `until` is the next
midnight Pacific Time for `searches-finished`, `reads-finished` and `share-finished`. The app shows
the reason; an empty list always means "Google found nothing".

`api.ts` reads Google's 403 by its reason word (`classifyFailure`): the API switched off in the
project is `api-not-enabled` (the key check says so in words); a reason that names the key is
`key-refused`, the only one that marks the key refused in `getOverview`; a channel, video or list
that is not shown is `not-found`; a sign-in Google no longer accepts, or one without the read
permission, is the only case that turns the account to `needs-sign-in`.

Every title, channel name and account name is untrusted text: `text.ts` removes control and
bidirectional characters before it is kept, shown or handed on.

## A person's Google account

`startSignIn` answers one of three modes. `getSetup` tells the administrator which client type
this hub can use and the exact return address.

`redirect`: the app opens the address; Google returns to
`/addon/media-library/youtube/oauth/callback` on the hub's public address (`local-network`, role
`publicEndpoint`). That return links nothing. It exchanges the code, holds the tokens in memory
(`CONFIRM_MS`), sets the cookie `RETURN_COOKIE` and sends the browser to the result page with
`status=confirm` (`oauthLandingUrl`). The page asks `GET …/youtube/oauth/confirm` whose home
account this would be linked to, shows it with the name of the Google account, and sends the choice
with `POST` (`oauthConfirmPath`, `OAUTH_CONFIRM_HEADER` in `@dominevo/types`). Only an accepted
choice stores the tokens; a refusal, the end of the time or a newer attempt revokes them at
Google. Meanwhile `getSignIn` answers `confirming`. The three routes are public, limited per client
address, and never cached.

`code`: the app copies `userCode`, opens `verificationUrl` and asks `getSignIn` every `pollSec`
seconds. A person starts at most one such sign-in every `CODE_SIGN_IN_INTERVAL_MS` (`too-soon`).
Once `connected`, `getSignIn` and `getOverview` carry `accountName`: the app shows the name of the
linked account; disconnecting revokes it.

On either way the age limit and the right to Media are asked again before the account is linked,
and the attempt must still be the one held; else nothing is linked and what Google gave is revoked.
Every call to Google follows a redirect only on the origin it was made to
(`sameOriginRedirects` of the fetch helper).

`refused`: with the reason.

Tokens live in the addon's hidden state `youtubeAccounts`, one entry per person, both token paths
listed in `secretStatePaths`.

## Saving a video to the library

Off unless the administrator turns it on. `saveToLibrary` builds one `media-link-save` request:
the video's public address, a folder under the first Videos folder of the library, the quality, the
subtitles choice, who asked. The provider is whoever is bound to `media-link-save`; a provider
implements `describe`, `save` and `status` of that capability and writes the file into the folder
it is given, where the library's scan finds it.

`SaveGate.mayAsk` is the one place that decides who may ask, for `saveToLibrary` and for `getSave`
alike. `proof` is a secret of both inputs. The album is one folder name (`isFolderName` in
`text.ts`); one hidden from the person is `invalid-album` (`hasHiddenAlbum`). One person has at
most `MAX_RUNNING_SAVES` saves running (`too-many-saves`). `getSave` gives the file's path and the provider's words to an administrator only.

## The hourly run

`schedule.ts`: at most `CHANNELS_PER_RUN` channels, the longest unread first. A channel that cannot
be read is skipped and the others are read; one that is refused is tried again after
`refusedChannelWaitMs` (1, 2, 4… hours, up to a day) and every hour again once it answers. Three
channels in a row that Google does not answer for end the run. The subscriptions of a linked
account are read unless its person is held to an age limit.

## Traps

- A provider method named `getStatus` is taken by the generators for a device's status method: a
  system capability names its summary otherwise (`getOverview`).
- The fetch helper refuses anything but https on a public address: a spec fakes Google at the
  `fetchImpl` level (`__tests__/youtube-fake.ts`), not with a local server.
- A cursor field named `…Token` trips `check-secret-fields-declared`; the hub's own stored shapes
  call it `nextPage`.
- Method options in a `*.cap.ts` must be object literals: codegen reads `kind` from the source.
