---
id: D1253
title: An update is one message, its facts are read back, and a restart is not news about devices
status: accepted
date: 2026-12-25
supersedes:
applies-to:
  - packages/addon-post-analysis/src/notification-center/update-rollout.ts
  - packages/addon-post-analysis/src/notification-center/update-rollout-store.ts
  - packages/addon-post-analysis/src/notification-center/update-rollout-message.ts
  - packages/addon-post-analysis/src/notification-center/quiet-night.ts
  - packages/addon-post-analysis/src/notification-center/recording-episodes.ts
  - packages/addon-post-analysis/src/notification-center/presumed-online.ts
---

Amends [D723](adr-0723-a-node-announces-its-own-restart-and-a-stale-updating-is-dropped-once-the-update-landed.md):
"updating" is no longer a message of its own, so there is no stale one to drop.

## Context

Updating a hub and a few agents sent the operator a dozen notifications: the
version was available, each node was updating, each node had updated, each addon
had updated, and after the hub's restart devices were "back online" and cameras
"not recording" although nothing about them had changed. At night, with sound.

Every one of those was correct for the event it came from. Nothing knew that
they were one thing.

## Decision

**A rollout is one version reaching the nodes, plus the addon updates landing
meanwhile, and it is one message, sent when it settled**: no node still
updating, its cluster-update job (if any) over, and five minutes of quiet. The
rollout is a durable ledger, because the hub restarts in the middle of its own.
Another version is another rollout.

**Its facts are read back, not only heard.** An event may be lost (D8), so a node
still "updating" is asked which version it runs, and the job is read by RPC. A
failed read changes nothing (D49); only the deadline fails a node.

**A failure is never grouped.** A node that returns on another version, that
nothing confirms in time, or at which the job stopped, is announced at once, by
name, and the final message names it again as left behind.

**"Available" is held for the same quiet time**, dropped for what the rollout
installed and released for the rest.

**A successful update makes no sound between 22:00 and 07:00 in the hub's zone.**
The ceiling is on the notification priority, which every notifier already maps to
a silent delivery. Failures keep the priority of their rule.

**After a restart a device's first state is a baseline.** An online the driver has
not confirmed, over a stored offline, is marked `presumed` on the slice and is no
recovery. A recording stall the recorder cannot date is news only if none was
announced before.

The message keeps the kind `server-updated` (or `addon-updated`) and also matches
rules that name the other kinds it replaces (`alsoKinds`). No rule was changed.

Rejected:

- **An operator quiet-hours setting.** There is none today, the need is one
  message, and a rule already has its schedule and its priority. A setting would
  be a second authority over loudness.
- **A longer grouping window in RAM** (what the addon-update batch did). The hub's
  own restart empties it, which is exactly the case that matters.
- **An event for the end of a cluster-update job.** It would be telemetry, and the
  failure it carries is the one message that must not be lost. The job is durable
  and already readable.

## Consequences

- A successful update is announced about five minutes after the last node, not
  after each. An "available" is announced about five minutes later than before.
- A failure the job reports is announced within one 30 s read.
- The desktop shell stays as it was: nothing reports its landing, so a rollout
  could only time it out.
- A node updated on its own whose update is refused before it restarts produces no
  notification: the caller got the error, and nothing else knows of the attempt.
- Two rules that name different kinds of one update each get the one message.
- A driver that never confirms a device leaves it `presumed`; after 30 minutes the
  assumption becomes the baseline, silently, so the next outage is announced.

## Enforcement

`update-rollout.spec.ts` (one hub and three agents, a restart in the middle, a node
that fails, two rollouts close together, availability, the night),
`restart-baseline.spec.ts`, `durable-gate.spec.ts`, `quiet-night.spec.ts`,
`device-presumed-online.spec.ts`, `recording-stall-monitor.spec.ts` and
`post-boot-restart.spec.ts` (the landing says which version really runs).
