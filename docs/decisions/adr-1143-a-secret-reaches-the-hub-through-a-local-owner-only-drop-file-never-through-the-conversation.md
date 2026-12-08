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
expiry and on process exit) and opens it in the user's editor. The user pastes
the value below a marker line and saves. `configure_secret_apply` reads the file
and writes the value through the door the admin UI uses for that field
(`integrationInstances.updateInstance`, `deviceManager.updateConfig`), then
overwrites and deletes the file.

- The drop is bound, in memory, to (hub, entry, field) at request time. Apply
  cannot retarget it. A different hub or session at apply refuses and deletes
  the file.
- The value is a local inside the execute step. A tool result, the audit, an
  error or a log line never carries it, its length or a hash; the answer is
  `set`, `empty`, `unreadable` or `rejected`. A hub error message that repeats
  the value is withheld whole.
- Multi-line is allowed only for a multi-line field schema; otherwise one line,
  trailing newline trimmed. A file still holding only the template is `empty`
  and is kept until it expires.
- Apply is a two-step gated mutation like every other write.
- Secret-required messages of the MCP point to `configure_secret_request`
  first, with the admin UI as the alternative.

## Consequences

The MCP now touches a local file holding a secret for up to ten minutes. This
is a documented owner-only file case of D783, in the same class as the 0600
temp file for a child process. A machine where another process runs as the same
user is out of scope, as it is for the keychain.

## Enforcement

`packages/cli/src/__tests__/configure-secret-drop.spec.ts`: file modes, the
binding refusal, expiry, the empty and unreadable outcomes, and a hub that
echoes the value in its error without it reaching the result, the audit or any
call log.
