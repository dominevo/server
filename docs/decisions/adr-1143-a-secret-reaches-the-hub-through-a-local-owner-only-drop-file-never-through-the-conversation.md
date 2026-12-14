---
id: D1143
title: A secret reaches the hub through a local owner-only drop file the user pastes into, never through the assistant conversation
status: accepted
date: 2026-12-08
supersedes:
applies-to:
  - packages/cli/src/mcp/secret-drop.ts
  - packages/cli/src/mcp/configure-secret-drop.ts
  - packages/cli/src/mcp/configure-support.ts
---

## Context

The public MCP refuses to accept a secret as a tool argument: anything passed
as an argument lands in the model context, the transcript and the audit. That
left a notification target whose webhook URL is a secret field unusable from
the MCP; the operator had to leave the assistant and fill it in the admin UI.
Echoing the value back through the model, or hiding it behind a redaction, was
rejected: the value would still have crossed the conversation.

## Decision

`configure_secret_request` creates a private file on the machine running the
MCP (directory 0700, file 0600, written with the exclusive flag, removed on
expiry, on process exit and on SIGINT / SIGTERM) and opens it in the user's
editor. The user pastes the value below a marker line and saves.
`configure_secret_apply` reads the file and writes the value through the door
the admin UI's instance editor uses (`integrationInstances.updateInstance`,
whose records door stores a secret-typed field as a keychain marker; a spec on
that real code proves no plaintext lands in the row), then overwrites and
deletes the file.

- **Instances only.** A device secret is not offered. `deviceManager.updateConfig`
  is not the admin UI's device door (`updateDeviceField` to `applyGroupPatch` to
  the driver's `persistConfig` to `persistDeviceConfigWithSecrets`, D787), and it
  can refuse a key the device schema does not own. A device request answers
  "set this one in the admin UI: <device page>".
- The drop is bound, in memory, to (hub, entry, field) at request time. Apply
  cannot retarget it. A different hub or session at apply refuses and deletes
  the file.
- The value is a local inside the execute step. A tool result, the audit, an
  error or a log line never carries it, its length or a hash; the answer is
  `set`, `empty`, `unreadable` or `rejected`. A rejected write answers with the
  hub's error code, HTTP status and a fixed sentence, never the hub's message
  (it may repeat or transform the request).
- The path is always returned (a terminal or headless session opens nothing, and
  the user must find the file); `opened` says whether an editor was launched.
  The agent process runs as the same user and could still read the file with its
  own tools. The guarantee is narrower and exact: the MCP never returns the
  value. It is not a defence against an agent that reads local files.
- Reading is hardened: the file is opened without following a link, and the
  descriptor is checked to be a regular file, owned by the current user, closed
  to group and others (POSIX), and small. The directory is `lstat`ed before it is
  chmodded and a link is refused. Discarding zeroes through the same no-follow
  open, so a planted link never has its target overwritten. On Windows the mode
  bits do nothing; the protection is the user profile's ACL.
- Crash leftovers: creating a store removes everything in the drop directory (a
  second MCP process running at that moment loses its open drops and reads
  `unreadable`, the safe failure), and a signal handler removes the live drops
  and raises the signal again.
- Zeroing before unlinking is best effort. An SSD, a copy-on-write filesystem or
  an editor's swap and backup copy can keep what was written; it is not secure
  erasure. The hub-supplied labels in the file header lose their line breaks and
  control characters, so a label cannot fake the marker line. The editor opens
  through `open -t` (macOS), `explorer.exe` (Windows) or `xdg-open` (Linux with
  a display).
- Multi-line is allowed only for a multi-line field schema; otherwise one line,
  trailing newline trimmed. A file still holding only the template is `empty`
  and is kept until it expires.
- Apply is a two-step gated mutation like every other write.
- Secret-required messages of the MCP point to `configure_secret_request`
  first for an instance, with the admin UI as the alternative; a device secret
  points to the admin UI only.

## Consequences

The MCP now touches a local file holding a secret for up to ten minutes. This
is a documented owner-only file case of D783, in the same class as the 0600
temp file for a child process. A machine where another process runs as the same
user is out of scope, as it is for the keychain. A device secret still needs the
admin UI until the device door is reachable from the MCP with a proof of its own.

## Enforcement

`packages/cli/src/__tests__/configure-secret-drop.spec.ts`: file modes, the
binding refusal, expiry, the empty and unreadable outcomes, a hub that
echoes the value in its error without it reaching the result, the audit or any
call log, the code-and-status-only rejection, the sweep, the signal cleanup, the
no-follow read, the link refusal and the sanitised header; and
`packages/types/src/addon/__tests__/record-integration-instances.spec.ts` for the
keychain marker on the instance door.

## Amended

[D1179](adr-1179-a-camera-password-reaches-the-hub-at-creation-through-the-local-drop-file-and-one-confirmation-covers-a-batch.md)
extends the drop to a device that does not exist yet ("instances only" becomes
instances and device creation), makes it TLS-only, and adds a probe that shows
the provider's text after a literal scrub. A secret of an existing device is
still admin-UI only.
