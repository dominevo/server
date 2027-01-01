---
id: D1351
title: YouTube in Media is a capability of its own, read through the home's key and counted before every call
status: accepted
date: 2027-01-01
supersedes:
applies-to:
  - packages/types/src/capabilities/media-youtube.cap.ts
  - packages/types/src/capabilities/media-link-save.cap.ts
  - packages/addon-media-library/src/youtube/**
---

## Context

The Media app gets a YouTube tab: search, channels, a video page with the official embedded
player, followed channels, and optionally a person's own subscriptions. The hub half reads the
YouTube Data API. Three things forced choices.

**Where it lives.** `media-library` already carries more than a hundred methods about files on
disk. YouTube shares none of its state (no item, no file, no scan) and has rules of its own: a
daily allowance, a 30-day limit on stored data, a per-person Google account. Methods added to
`media-library` would have put those rules next to code that must never follow them.

**What Google gives and forbids** (official pages, read 1 January 2027):

- `search.list` has a bucket of its own, 100 calls a day per project; every other read costs 1 of
  10,000 units; each further page costs again; both reset at midnight Pacific Time.
- Stored API data is refreshed or deleted after 30 days.
- One API project per client; several keys or projects to get more quota are forbidden.
- No way to API data other than the API services. The channel's public Atom feed is documented only
  as a push to a public callback, which a home hub has not, so polling it was rejected although it
  would cost nothing.
- An API client must not download or store YouTube's audiovisual content.
- The device sign-in is refused to every client type but "TVs and Limited Input devices"; the
  ordinary sign-in needs a "Web application" client whose return address is https on a public host
  name, never a raw IP.
- The page for web server applications lists `state` and the client secret among the parameters of
  the sign-in request and of the code exchange.
- A 403 has many meanings, told apart by its reason word: the API switched off in the project, the
  day's quota, a channel, video or list that is not shown to this caller, a sign-in without the
  permission, a restricted key.
- Revoking a token ends the whole grant of that account to the client.

**The first idea that did not hold.** The YouTube settings were first added as two sections of the
library's own settings form. The Media app draws that form page by page and checks that every
section is placed, so a server-side section broke the app's pages. The settings became a form of
their own under the new capability.

## Decision

`media-youtube` is a hub singleton declared by `addon-media-library`, gated by the same
`media.library` feature as the rest of Media; its code lives in `src/youtube/` and the addon only
wires it.

1. **The caller is the person.** Every method takes the person from the session. A person held to
   an age limit is refused `age-limit` on every method, the sign-in and the state of a saved copy
   included, each in its own answer shape; a limit that cannot be read is an error, never "no
   limit".
2. **Counted before it is sent, per key and per Pacific day, in the store.** A call is taken from
   the allowance in one step with the check, so two callers at once cannot both take the last one;
   a call without allowance is not made, and one whose request never left the hub is given back.
   The count is keyed by a hash of the key, so replacing the key starts that key's own day and
   keeps the former key's counts, the followed channels and everything already read. One key is in
   use at a time. **Each person has a share of the day**, half of each allowance (50 searches,
   5,000 other reads), counted the same way: past it the person is refused `share-finished` and
   everybody else goes on, one who had joined the same question included. The scheduled read is nobody's share.
3. **A refusal is a typed answer.** `no-key`, `searches-finished`, `reads-finished` and
   `share-finished` (with the time they come back), `key-refused`, `api-not-enabled`,
   `unreachable`, `not-found`, `invalid-link`, `age-limit`. Never an empty list in their place.
   Google's 403 is read by its reason: only a reason that names the key marks the key refused; the
   API switched off in the project is `api-not-enabled`, which the administrator reads in the key
   check; a channel, video or list Google does not show is `not-found`; only a sign-in Google no
   longer accepts, or one without the read permission, asks the person to sign in again.
4. **Nothing is paid twice.** A search is held a day, a channel a day, a video six hours (two
   minutes while live or announced), an uploads page half an hour. The same question asked while
   its answer is under way waits for that answer. A video, a handle or a channel Google does not
   know is remembered as missing for six hours. A further page is read only with a cursor the hub
   itself handed out for that search or channel. When Google cannot be asked, what is held is
   served up to 30 days old; past 30 days it is deleted by the hourly run.
5. **Followed channels are Media's own**, per person, with no Google account. One hourly run reads
   the uploads list of each followed channel (1 unit), the details of videos not yet known or live
   (1 unit per 50) and the channels once a day (1 unit per 50): about 770 units a day for 30
   channels. It also reads the subscriptions of each linked Google account (1 unit per 50
   subscriptions, at most 6 a run): 24 to 144 units a day per account; the account of a person
   held to an age limit is not read. It reads at most 200 channels a run, the longest unread
   first, and none of its calls takes one of the last 2,000 reads of the day. A channel that cannot
   be read does not end the run; one Google does not know or does not show is read less and less
   often (after 1, 2, 4… hours, up to a day) until it answers again. "Live now" exists only for
   followed channels: finding live streams anywhere is a search.
6. **`madeForKids` is `true`, `false` or `null`.** Absent from Google's answer is unknown, and a
   search asked for made-for-kids videos leaves the unknown out.
7. **A person's own Google account is optional and read-only.** Each home creates its own OAuth
   client. The settings say which client to create and give the exact return address. Tokens are
   hidden addon state in the keychain, one entry per person; disconnect revokes at Google; a
   person absent from two answered reads of the accounts loses follows and tokens. Linking again,
   or another account, first drops what was read of the account linked before.
   - **With a public https address:** a "Web application" client, with `state` (good once, also
     while its first arrival is still being exchanged) and the client secret, the parameters
     Google documents for this client type. **The return from Google links nothing.** The tokens are held in memory for five minutes and the browser is sent to the
     existing result page, which shows the home account the sign-in would be linked to and the
     name of the Google account, and asks. Only the confirmation links; a refusal, the end of the
     five minutes or a newer attempt revokes the tokens at Google. The browser that returned is
     known by a cookie the return itself set (`HttpOnly`, `Secure`, `SameSite=Strict`, its path
     the confirming route, good once): the system browser of a phone holds no hub session, and the
     address of the result page carries a status and nothing else. The confirming request needs a
     header a page of another site cannot send.
   - **Without one:** a "TVs and Limited Input devices" client and the code flow; the hub asks
     Google when the app asks, no faster than Google allows and one request at a time, and a
     person starts at most one such sign-in in 30 seconds (`too-soon`). The person types, on
     Google's page, the code their own app shows. The app shows the name of the linked account;
     disconnecting revokes it.
   - **Before an account is linked**, on either way, the age limit and the right to Media are
     asked again, and the attempt must still be the one held: otherwise nothing is linked and
     what Google gave is revoked. Every call to Google follows a redirect only on the origin it
     was made to.
8. **Saving a video is somebody else's work, and off by default.** Behind an administrator switch
   the hub hands the video's address, a library folder, the quality and the subtitles choice to the
   provider of the new generic singleton `media-link-save`, picked through the binding. Media never
   fetches a video, names no provider, and the request has no field for a key or a sign-in. Switch
   off: the method answers `not-offered` and the app is offered nothing. No provider: nothing is
   offered and the settings say so. Who may ask is decided in one function (`SaveGate`): a person
   held to an age limit is refused unless a check plugged in there accepts their proof, which is
   where a later child surface adds its PIN without a second path; the proof is declared a secret
   of the capability's input and travels in a request body. An album is one folder name on every
   file system a library lives on: no path, no reserved device name, no trailing dot or space, no
   control or bidirectional character. An album hidden from the person does not exist for them:
   nothing of theirs is added to it (`invalid-album`), and one person has at most three saves
   running (`too-many-saves`). Titles are untrusted text: the hub removes control and
   bidirectional characters, and the contract tells the provider so. The path of the file and the
   provider's own words about a failure are told to an administrator only. The existing door a followed
   film uses (`media-library.wanted`, pulled by a downloader) was not extended: it has no provider
   to find missing and no answer to give a person who asked.

## Consequences

- A new capability is a framework change: the server closure ships before the app can call it.
- The hourly run costs quota even when nobody opens the page; the bound and the reserve are the
  price of a feed that opens at no cost.
- A live stream is seen only once it is in the channel's uploads list.
- The subscriptions of a linked account are listed, not polled for new videos, unless the person
  also follows the channel in Media.
- The key check and the refusal reasons reach the administrator in English from the settings
  button; the app words the typed codes itself.
- With the switch on, the home is outside YouTube's terms for API clients. The setting says so.
- A refused or expired return revokes what was given. At Google a revocation covers the whole
  grant of an account to the home's client.
- A single person in a home has half of the day's searches; the other half stays for the rest of
  the home and is not lent.

## Enforcement

Specs over a fake of the API and of Google's sign-in, behind the real fetch helper and the real
SQLite store: `packages/addon-media-library/src/__tests__/youtube-{reads,allowance,follows,accounts,save}.spec.ts`.
They pin the counts per call, the refusals, the shares, the key kept out of addresses and log
lines, the state used once, the return that links nothing until it is confirmed, the person bound
to the attempt, and that `save.ts` imports nothing of the reads. The confirming step of the result
page has its own spec (`packages/addon-admin-ui/src/pages/__tests__/OauthLanding.spec.tsx`).
`check-secret-fields-declared` covers the key, the client secret and the tokens.
