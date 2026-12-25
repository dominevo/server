---
title: Net-tools share backends (SFTP, SMB)
covers:
  - packages/addon-net-tools/src/reach/share-backend.ts
  - packages/addon-net-tools/src/reach/smb.ts
  - packages/addon-net-tools/src/reach/smb-worker.ts
  - packages/addon-net-tools/src/reach/smb-prepare.ts
  - packages/addon-net-tools/src/reach/swap-over.ts
  - packages/addon-net-tools/src/reach/read-offers.ts
  - packages/addon-net-tools/src/reach/save-offers.ts
  - packages/addon-net-tools/src/reach/save-text.ts
  - packages/addon-net-tools/src/reach/sftp-save.ts
  - packages/addon-net-tools/src/reach/sftp-bounded.ts
  - packages/addon-net-tools/src/reach/save-progress.ts
  - packages/addon-net-tools/src/hub/download-plane.ts
  - packages/addon-net-tools/src/hub/edit-plane.ts
  - packages/addon-net-tools/python/**
---

# Net-tools share backends

Read this page when a share "does not browse", or before adding a share protocol. Why SMB runs
as a Python worker: D1181.

## Routing

A share carries a `protocol`; every neutral `share*` method of `net-reach` takes a route
(`NetShareRoute`) tagged by it. The hub (`hub/files-provider.ts`) builds the route (SFTP: the
pinned host key; SMB: port 445 by default, the share name, signing, encryption, minimum
dialect, no pin) and asks the host's reach node. The node resolves a backend from its own
registry; a node that serves no backend for the protocol refuses `kind-not-supported`, and the
detail names the protocol, the node and the cause. The hub never judges a protocol with its own
registry, and never reroutes to another node.

## What a node serves

`net-reach.shareBackends` answers one row per protocol: `ready | preparing | unavailable`, and
for `unavailable` the cause. SFTP is built in. SMB is prepared off the init path
(`smb-prepare.ts`): embedded Python, the pinned `requirements-smb.txt`, an import self-check;
the backend is registered only when that passed, and `retryShareBackend` starts it again. A
node that did not answer is unknown, never "not installed" (D315): `listReachNodes`
marks it `known: false`. An agent that predates the method is taken to serve SFTP only.

## The SMB worker

One short-lived child per operation (`python/smb_worker.py`, `smbprotocol`). The first stdin
line is a JSON request carrying the sign-in; argv holds only the script path and nothing secret
is in the environment. Short operations answer one JSON line on stdout; transfers move raw bytes
(stdout for a read, stdin for a write) with `@@ <json>` events on stderr. The password is
scrubbed from anything the child prints. Signing defaults to required; SMB1 and guest sign-in
are never used.

A write is staged in `<name>.part`. `create` commits by a rename that never replaces; `replace`
commits with an atomic replace and, for ACCESS_DENIED or SHARING_VIOLATION only, falls back to
the aside swap in `swap-over.ts` (shared with SFTP).

Over SFTP a `replace` gives the new file the owner, group and mode of the old one before its first byte
(`reach/sftp-identity.ts`, the same step the editor uses). An account that may not give a file away gets a
file of its own, never with set-uid or set-gid bits. It replaces the file while its old owner, its old group or
everybody can still read it: a `bob:users 0660` replaced by another member of `users` stays readable by
`users`. When none of them could, the upload is **refused** `denied` and nothing changes.

An accepted replace can still take the file from one of them: an `alice:web 0640` uploaded by `alice`, who is
not in `web`, is no longer read by `web`. That is told, not refused: the answer carries `lostAccess` (`owner`,
`group`, or `owner-and-group` for a save) and a warning names the host. It is absent when everybody could read
the file anyway, for an owner that is the administrator, and over SMB, where nothing is asked. `owner` means
that the old owner reads the file now only as a member of its group. It is on the answer of an upload
(ticket and node stream: `shared/upload-answer.ts`), on a saved text and on the item of a transfer.

The mode is set on the open file. For a server that knows only the call by path, the path must name a regular
file, and the open file must show the mode afterwards. Otherwise the answer is `failed` and nothing changes,
unless the new file already has the mode (0600).

The browser gets the reason of a refused upload and, for these two, a closed `cause` (`owner-not-kept`,
`mode-not-kept`). It never gets the `detail`, which can name a temporary copy on the machine.

## Reading a file, whole or in part

`GET /download/...` (`hub/download-plane.ts`) asks the node through `net-reach.shareOfferRead`. The
node looks at the file, resolves the range against the size it sees and offers exactly those bytes, as
a peer-bytes ticket or a node stream; the hub answers `206`, `416` or a whole `200`. A file that
shrinks meanwhile ends in a cut connection. A node that predates the method offers the whole file, and
the answer says `200` with `accept-ranges: none`. `&view=1` serves a real type for images, video,
audio and PDF only (`shared/media-type.ts`); HTML, SVG and XML are always bytes to save.

`net-files.info` gives the size, the time and a stamp made of the two. Whether the file can be written
is asked only with `checkWrite`, because that opens it, and a program that watches the file may react.

`denied` means the machine refused the account that file or folder; `sign-in-failed` that it refused
the account; `read-only` that the share is marked so here.

## Saving an edited text

`GET` and `PUT /edit/...` (`hub/edit-plane.ts`), at most `NET_EDIT_MAX_BYTES`, checked by the hub and
again by the node. The rule is D1252: a save names the hash of the content it replaces, and a file
that holds anything else is answered `changed` and left alone.

- **SFTP** (`reach/sftp-save.ts`): links are followed first. The text goes to a private temporary copy
  with a random name beside the target, takes the target's owner and mode, the content is compared once
  more, and the copy is renamed over. What is left of the race is one rename. A file the account may not
  write is `denied`, although the rename would work. Access lists and extended attributes are not carried,
  and a hard link is detached: the other names keep the old text. A save and a listing have 60 seconds
  (`SFTP_DEADLINE_MS`) after the sign-in, because the next save of that file waits for it.
- **SMB** (`op_save` in the worker): the file is held so that nobody else can open it, compared, and
  written in place. The complete text is put beside it first; if the write breaks and the old text
  cannot be put back, that copy is kept and the refusal names it. The worker tells its stages on stderr
  (`staging`, `staged`, `clear`, then `written` and `placed` once the text is whole in its place), so the
  copy is named also when the worker is killed, and a worker lost after the write is a `saved`. A new file, a copy
  included, takes the access list of its folder: a copy can be more readable than the original.

The hub announces the length and the SHA-256 of the text, and the node compares them before it reaches the
machine: a node stream that is cut ends its reader like a whole one.

Every refusal means that the file is as it was, except `outcome-unknown`: the machine, the worker or the
node was lost while the file could be changing, and `detail` names where the texts may be. A temporary copy
that could not be removed is named in the answer, in `leftover` when the text was saved and in `detail` when it
was refused. The log has the machine and the part of the name we made up (`*.1a2b3c4d.part`,
`*.bak-1a2b3c4d`), never the person's folder or file name. Nobody removes it later, because after a torn
write it can be the only whole copy.

Both need permission to create a file in the folder.

## Manual check

`scripts/net-tools/smb-live-check.ts` runs the worker against a throwaway Samba container; it
is not part of CI.
