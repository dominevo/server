---
id: D1252
title: A saved text names the content it replaces, and each protocol keeps the identity of the file its own way
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/addon-net-tools/src/hub/edit-plane.ts
  - packages/addon-net-tools/src/reach/save-text.ts
  - packages/addon-net-tools/src/reach/sftp-save.ts
  - packages/addon-net-tools/python/smb_worker.py
---

## Context

Net tools can open a text on a machine and save it back. Between the two, another person or the
machine's own program can change the file. A size and a time cannot decide that: an SFTP time counts
whole seconds, so two edits of the same length in one second look equal. The write that uploads use
puts a new file in the place of the old one under a fixed `.part` name: it loses the owner and the
mode, it replaces a symbolic link with a file, and a `.part` left by a cut write refuses the next one.

## Decision

A save carries the SHA-256 of the content it replaces. Any other content is answered `changed`, with
what is there now, and nothing is written. There is no "force": overwriting after a warning names the
content the person was warned about. The file keeps its identity. Over SFTP the link is followed, a
private copy with a random name takes the target's mode (or the save is refused) and its owner (where
the account may), the content is compared again, and the copy is renamed over the target. Over SMB
the file is written in place while it is held exclusively, with the complete text beside it until the
write is done, because a rename there would lose the owner, the access list and a link that only the
server sees.

## Consequences

Over SFTP one rename is left in which another writer can still lose; the protocol has no compare and
swap. Access lists and extended attributes are not carried over SFTP. A torn SMB write can leave a cut
file, and then the refusal names the complete copy. A file can be writable and still not be savable,
when its folder takes no new file. A protocol added later must say which way it keeps these promises,
or refuse.

## Enforcement

`text-saving.spec.ts` (over a real SSH server) and `Saves` in `test_smb_worker.py`. How a real SMB
server treats the exclusive handle is checked by hand with `scripts/net-tools/smb-live-check.ts`.
