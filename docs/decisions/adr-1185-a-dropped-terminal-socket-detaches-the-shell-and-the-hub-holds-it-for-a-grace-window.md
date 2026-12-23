---
id: D1185
title: A dropped terminal socket detaches the shell; the hub holds it for a grace window and a re-attach replays its tail
status: proposed
date: 2026-12-14
supersedes:
applies-to:
  - packages/addon-net-tools/src/hub/terminal.ts
  - packages/addon-net-tools/src/hub/terminal-ring.ts
  - packages/addon-net-tools/src/shared/terminal-protocol.ts
---

## Context

The Net tools terminal (D1133) tied a shell to its socket: any close ended the
shell. A phone that locks, a tab that sleeps or a Wi-Fi handover killed a running
build or an editor session. Keeping the shell alive on the host side
(a multiplexer) needs software on the target; the hub already owns the SSH
channel, so it can keep the channel and let the client come back.

Rejected: persisting sessions to disk (a shell cannot survive an addon restart
anyway, and a stored tail is shell output at rest); an unbounded hold (a shell is
a root-equivalent door, and the limits would stop meaning anything).

Rejected for planning#1516, when the fifteen-minute idle rule was removed:

- Keeping the idle rule. It ended a shell somebody was looking at (a long build
  with no output, an editor left open) and could not tell that from a device that
  had gone: both are silence on the channel.
- No idle rule and no liveness check. The hub splices the client socket raw, and an
  idle prompt writes nothing, so a device that vanished without a close is never
  noticed: the shell stays "attached" for ever, its hour never starts, and it holds
  one of its owner's slots until the addon restarts.
- TCP keepalive on the spliced socket. It sits in the kernel's transport, outside
  the addon, and its timing is the host's, not ours.

## Decision

A socket that closes WITHOUT a client `{type:'close'}` control DETACHES the shell
instead of ending it. The hub holds it for a grace window (one hour, planning#1516;
ten minutes before) and keeps
the last 256 KiB of its output in a ring that drops the oldest bytes; a held shell
gives the pty no backpressure. A new shell's first text frame is
`{type:'session', sessionId, graceMs, tailBytes, limits}`; the id is 192 random
bits. A re-attach (`?sessionId=`) replays the ring as binary frames, then
`{type:'attached', replayedBytes, truncated}`, and resizes the pty. One
attachment at a time: a new attach takes over and the old socket gets
`{type:'error', reason:'taken-over'}`. A shell that exits while detached is held
until its tail was replayed once, then the replay is followed by `exit` and the
close. Refusals are named: `session-gone`, `session-not-yours` (an administrator
gets no exception), `too-many-terminals-host`, `too-many-terminals-user`, `too-many-terminals` (3 per host, 4 per user
administrators included, 8 on the hub). A held shell counts against every limit.
There is no idle rule (planning#1516): silence never ends a shell somebody is attached
to, and a detached one lives exactly its grace window. Whether somebody IS attached is
asked, not assumed: every attached socket gets a WebSocket ping each 30 seconds, and
one still unanswered at the next ping is cut and its shell detached like any dropped
socket. A socket the hub has paused (the shell is still opening, or the pty is not
taking input) reads no pong, so it is not judged while paused. The ping stops with the
attachment: at the end of the shell, at a detach and at a take-over. A dial and a re-attach may name
their device (`&device=`, at most 64 code points, with control, format and half-surrogate
characters removed); the shell carries the name of the
last one, and `listMyShells` returns it as `deviceName`. Nothing is persisted: grace passed, an
exit already replayed or an addon restart all answer `session-gone`.
`net-hosts.listMyShells` and `closeShell` let the owner see and end their shells.

## Consequences

A closed laptop leaves up to four live shells on a hub for one hour. A device that
vanishes without closing its socket is noticed within a minute, and its shells then
wait that same hour. Logs name
a session by a six-character prefix only and never carry output. The Viewer must
send `close` when the person ends a shell on purpose.

## Enforcement

`packages/addon-net-tools/src/__tests__/terminal.spec.ts` (fake clock): detach and
replay with the truncation flag, grace expiry, ownership, each limit, take-over,
exit while detached, explicit close, and no session id or output in any log line;
a socket that keeps answering the ping is never cut, one that stops is cut and its
shell held, and the ping is cancelled at the end, at a detach and at a take-over.
