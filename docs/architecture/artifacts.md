---
title: The protected artifact store
last-verified: 2026-12-30
applies-to:
  - packages/system/src/builtins/artifacts/artifact-plane.ts
  - packages/system/src/builtins/artifacts/artifact-service.ts
  - packages/types/src/capabilities/artifacts.cap.ts
  - packages/system/src/builtins/artifacts/artifact-reservations.ts
covers:
  - packages/system/src/builtins/artifacts/artifacts.addon.ts
  - packages/system/src/builtins/artifacts/artifact-provider.ts
  - packages/system/src/builtins/artifacts/artifact-store.ts
  - packages/system/src/builtins/artifacts/artifact-records.ts
  - packages/system/src/builtins/artifacts/artifact-tickets.ts
  - packages/system/src/builtins/artifacts/artifact-image.ts
  - packages/system/src/builtins/artifacts/artifact-url-import.ts
  - packages/types/src/artifacts/artifact.ts
  - packages/system/src/http/upstream-target-policy.ts
---

# The protected artifact store

An artifact is an immutable image body the hub keeps for an addon's record (a notification
group's icon is the first customer, planning#1259). The store is the `artifacts` capability, a
hub-only system builtin in its own process (`packages/system/src/builtins/artifacts/`). Decision
and rejected alternatives: [D1187](../decisions/adr-1187-an-image-an-addon-keeps-is-an-immutable-artifact-read-through-one-signed-in-route.md).

## The model

One row per body, in the `artifacts` record kind (settings database, through `ctx.records`; the
store never opens SQLite):

| Field | Meaning |
| --- | --- |
| `id` | `art_` + 22 base64url characters (128 random bits). The pattern is checked BEFORE an id is joined to a path. |
| `owner` | `{ addonId, kind, recordId }`: the record the artifact belongs to. At most 8 artifacts per owner record. |
| `mime`, `sizeBytes`, `sha256`, `width`, `height` | What was stored. PNG, JPEG or WebP, up to 5 MB, metadata stripped. |
| `read` | `{ kind: 'signed-in' }` or `{ kind: 'users', userIds }`. An administrator always reads. |
| `state` | `staged` (just stored) or `committed` (an owner kept it). |
| `createdBy`, `createdAt` | Who it was stored for, and when. |

A body never changes. A new crop is a new id, so the bytes are cached for a year
(`cache-control: private, max-age=31536000, immutable`, `etag: "<id>"`, `304` on a matching
`if-none-match`, one `Range`, `x-content-type-options: nosniff`). Bytes live under
`<addon data dir>/bytes/<id>` (`addons-data/artifacts/bytes/`), written to a temp file and
renamed. Rows are immutable until this process deletes them, so a row is cached in the process
once seen.

A push or a record refers to an artifact as `artifact:<id>` (`artifactPushRef(id)`).

## The one read route

`GET /addon/artifacts/a/<id>` on the hub's data plane (`access: 'viewer'`, `deviceExtension:
true`): a person's session, an administrator, or a phone's device credential (planning#1285).

- The hub gate writes the caller headers from the verified credential; the plane trusts only
  those. A `signed-in` row is served to any of them, a `users` row to the listed users and to an
  administrator.
- An id that does not exist, one that is malformed and one the caller may not read all answer the
  same `404 {"reason":"unknown"}`. The real reason is logged (`artifact read refused`), with
  `tags: { deviceId }` when the request carried a device binding. A failed read is a `503`, never
  an "unknown".
- A device credential reads and never writes: `PUT` with one is a `403`.

## An id before its body

`artifacts.reserve({ owner, read, createdBy, deviceId, mime, readyAtMs, giveUpAtMs })` hands out the id
of a `media` body that is still being made, so a message can name it now
([D1334](../decisions/adr-1334-an-event-is-told-at-once-and-its-picture-says-when-it-was-taken.md)).
The reservation is a stored row (`artifact-reservations`), at most ten minutes ahead. The same route
answers for it, with `?w=` and on `HEAD` too:

| State | Answer |
| --- | --- |
| still being made | `425 {"state":"making","readyAtMs","giveUpAtMs"}`, `Retry-After: 1`, `no-store` |
| the body arrived | the body, as any other; `Content-Type` says what it became |
| given up | `410 {"state":"gone","reason":"not-made"}`, `no-store` |
| never reserved, malformed, or not for this caller | `404 {"reason":"unknown"}` |

The `425` and the `410` carry a `Date` header, so a phone whose clock is wrong reads the
times against the hub's.

The body arrives through `importTicket` with `reservedId`, once, for the same owner record; it is
readable by whom the reservation named, whatever the import says. Only the owner it was reserved for
fills it or gives it up, and the body must be of the device it was reserved for; anything else is
refused `reservation-closed`. `giveUp({ id, owner })` ends the wait, and past `giveUpAtMs` the clock does: a reservation a restart left behind never says "making" again, and a
body that comes later is refused `reservation-closed`. The row is dropped a day after its last change;
the id then answers 404. No link is minted for an id without a body.

## Who may call the cap, and who the owner is

The writing methods (`openUpload`, `importUrl`, `derive`, `setOwned`) are `protected` and take the
hub-stamped caller (`caller: 'required'`, `systemCaller`): any signed-in person may call them from
the app, and an addon's own call (it holds no session) is served as the system administrator.
`importTicket`, `describe` and `listOwned` stay `admin`.

**Owner or admin.** Every row records its creator (`createdBy`: the ticket's person, or the
caller; a caller never supplies it). Changing or deleting an artifact is allowed only to its
creator or an administrator, decided from the caller the hub stamped, never from a field of the
call: another person's `setOwned` neither commits nor deletes the artifact (it is `skipped` when
listed), and `derive` from it is refused `not-yours`. A non-admin may attach (`openUpload`, `importUrl`, a ticket upload, `derive`) only to an owner
record that holds no artifact created by someone else, staged or committed: otherwise `not-yours`
(an administrator is exempt). A non-admin's `openUpload` is always for
themselves; an administrator or an addon names the person (`user-required` when it names none). A
device credential reads and never changes: the call is refused. Reading is the row's policy alone.

**The owner is claimed, not proven.** A cap provider learns a `CapCaller` (`userId`, `isAdmin`,
`features`, `deviceBinding`) and never WHICH ADDON called: addon-to-addon calls carry no addon
identity (`transport.md`: tRPC auth is not a boundary between addons). `owner.addonId` is the
caller's own statement, trusted in the cluster like every other cross-addon argument. It scopes
the lifecycle (`setOwned` touches only the named owner record) and nothing else; reading is
decided by the row's read policy alone.

## Lifecycle

- A body enters `staged` from `openUpload` + `PUT`, `importUrl`, `importTicket` or `derive`.
- `setOwned({ owner, ids })` commits the listed ids that belong to `owner` and deletes every OTHER
  artifact of that owner record (a group delete is `setOwned([])`). Idempotent. An id of another
  record is skipped and never touched.
- A staged artifact nobody committed is swept after one hour, by the store, at start and every
  ten minutes, on its own rows.
- A caller that keeps an artifact id in its own record reconciles it with `setOwned` at its boot,
  after a read it has confirmed (D49): the store never deletes an owner's artifact because the
  owner's record is absent from a list it was not asked about.

## Getting bytes in

| Method | What it does |
| --- | --- |
| `openUpload({ owner, read, userId? })` | Mints a one-shot, 60 s ticket bound to the caller (an administrator or addon names `userId`). The person `PUT`s the raw image to `/addon/artifacts/a/upload/<ticket>` (not a device credential; 413 while streaming past 5 MB); the answer is the staged row's summary. |
| `importUrl({ owner, read, url })` | https only, port 443, no credentials in the URL. The target is resolved, every address judged (`judgeTarget` with `denyPrivate`: loopback, RFC 1918, link-local, CGNAT, unique-local, 6to4, Teredo, metadata, multicast are refused) and the connection goes to the pinned address. At most three redirects, each judged again; 10 s; 5 MB counted while streaming; `image/*` only. The URL is never stored. |
| `importTicket({ owner, read, createdBy, ticket })` | Takes a body another addon offered over `ctx.peerBytes`. The ticket is a bearer for one body on this host; a ticket from another node is refused by name (`cross-node`). |
| `derive({ sourceId, transform })` | A square PNG (`outputSize` 256, at most 512 KB) cut from a stored image by a normalised crop: `x`, `y` are fractions of the width and height, `size` a fraction of the shorter side. A NEW id; the source is untouched. |

## Media placement (GIF, MP4, M4A)

A row has a `placement`: `config` (absent means this; a still of at most 5 MB, bytes in the data dir, served from memory) or `media` (a GIF, an MP4 clip or an M4A track, bytes on the hub `artifacts` storage class, one `deviceId` per row). A media body lives at `<root>/<deviceId>/store/<id>`, with the root asked of the storage cap (`storage.resolve`, location `artifacts`) and never derived from the data dir. The class is a shared singleton (the recorder's `<deviceId>/exports/`, the gallery and the retrain bundles live under the same root), so `store/` is deliberately NOT a registered subtree of the class: registering it would turn every other tenant "foreign" on a repoint or drain. `location-class-paths.spec.ts` pins that.

- **Bounds per mime**: GIF 20 MiB, MP4 and M4A the named constants in `@dominevo/types` (`ARTIFACT_VIDEO_MAX_BYTES`, `ARTIFACT_AUDIO_MAX_BYTES`; estimates, to be checked against production timelapse sizes). At most 16 artifacts per owner.
- **Writing**: `importTicket({ placement: 'media', deviceId })` streams the offered body to a temp file in the store dir, hashes it, sniffs the first 16 bytes (a GIF declared with PNG bytes is `mime-mismatch`), applies the bound as the bytes arrive and renames into place. A ticket from another node is refused by name (`ticket-refused`, detail `cross-node`); there is no cross-node stream import in this slice.
- **Reading**: `GET`/`HEAD /addon/artifacts/a/<id>` streams a media body with one `Range` (206, 416 past the end); HEAD answers from `stat` and never opens the file. The pump is `pumpBody` (shared with `peerBytes.offerFile`): it honours `write()`'s return, cuts a reader that never drains and logs every exit. `?w=<px>` serves a ladder width of a still or a GIF and is ignored for a clip. Every refusal is the same 404 `unknown`. `openRead({ id })` (administrator) returns a `peerBytes` ticket for the body instead.
- **Links**: `mintLink({ id, ttlMs?, maxUses? })` returns `<publicEndpoint>/addon/artifacts/t/<ticket>` (the `local-network` `publicEndpoint` role, never loopback). The ticket is 128 random bits; only its sha256 is stored (record kind `artifact-links`). At most 24 h and 20 uses; a use is EVERY GET that streams body bytes, a `Range` request too, and it is spent only after the file has opened (a body that cannot be read costs nothing); a HEAD is free; the links die with their artifact. A single-use link therefore survives one plain download only: a consumer that hands a clip to a player which seeks (P2/P3 notification and personal-device callers) mints with `maxUses` 5-10, a still or a one-shot download with 1-2. The plane `t` is public and answers `private, no-store`.
- **Late import**: `importTicket` with `placement: 'media'` refuses a device that device-manager holds a tombstone for (`device-removed`), so a late import cannot recreate `<deviceId>/store/`.
- **Removal**: the addon provides `device-removal-hook`: a removed device loses its media rows, bodies and links, and no other device's.

## Backups

The store's data dir is `addons-data/artifacts`, inside the `addons-data` backup location with the
default `always` policy (`backups.md`): the bodies are archived with it, and the rows travel in
the settings database snapshot. The manifest still declares `bytes` as `always` so the intent is
written down and a later broad `never` cannot drop it by accident; a spec pins both the path
(`ctx.dataDir` is `<node>/addons-data/artifacts`) and the declaration.

## What this slice does not do

No consumer yet: the group image (S2.3c) and the notification-groups cap (S2.3b) land on it. A
body whose row is gone (a crash between the row delete and the file delete) is left on disk;
there is no orphan sweep.
