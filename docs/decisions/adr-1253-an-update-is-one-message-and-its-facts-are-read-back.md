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
  - packages/addon-post-analysis/src/notification-center/update-rollout-sender.ts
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
failed read changes nothing (D49); only the deadline fails a node, and while the job
cannot be read the deadline is the longer one a job gives a server. A node whose failure
still stands is read again every ten minutes, so a late arrival nobody heard ends it; not
one the job stopped at, whose version was not what failed. A
job that reads as running keeps its rollout open, however long it takes.

**A failure is never grouped, and is named for what it is.** A node that returns on
another version, that nothing confirms in time, or at which the job stopped, is
announced at once, by name, and the final message names it again as left behind. A
job that stopped at its backup or its addons is announced as that step, blames no
node, and stays in the final message too.

**A message that names a failure is worded by the catalogue, never by a rule's
template.** It shares the kind `server-updated` with the success, so
"{{nodeName}} updated to {{toVersion}}" would report a failed node as updated. A
template keeps its use on every success, where the node and version variables name
all the nodes. The same holds for "did not come back after the update", which also
reaches the rules on `server-updated`; a rule on `node-offline` gets the catalogue's
words for that one message too.

**A message is forgotten only when the outbox has it.** It is a durable row first;
the same event id makes the same outbox row, so offering it again is no second one.
After a day of refusals it is given up, and logged.

**A rule that only sends a summary keeps its silence**, and its summary reports the
failure for as long as it stands.

**"Available" is held for the same quiet time**, dropped for what the rollout
installed and released for the rest. An addon that arrives with an agent's server update
is announced by nobody, so before the release the node is asked which versions it has.
While it does not answer the news is neither sent nor dropped: it waits for the answer,
or for the removal of the node. A scheduled summary does not wait: it lists the addon as
available until the node proves otherwise, which the end of a rollout asks it to do.

**A successful update makes no sound between 22:00 and 07:00 in the hub's zone.**
The ceiling is on the notification priority, which every notifier already maps to
a silent delivery. A failure is announced with the priority of its rule. The final
message is silent at night even when it repeats a failure: that one was already
announced aloud, and the repeat is not worth waking anybody.

**After a restart a device's first state is a baseline.** An online the driver has
not confirmed, over a stored offline, is marked `presumed` on the slice and is no
recovery. A recording stall the recorder cannot date is news only if none was
announced before.

The message keeps the kind `server-updated` (or `addon-updated`) and also matches
rules that name the other kinds it replaces (`alsoKinds`). No rule was changed.

Rejected:

- **A kind of its own for a failed update.** No existing rule names it, so every
  rule would have to be edited before its owner heard of a failure again.
- **A template variable that says "failed".** Only a template that uses it would be
  honest; the ones already written would not.
- **An operator quiet-hours setting.** There is none today, the need is one
  message, and a rule already has its schedule and its priority. A setting would
  be a second authority over loudness.
- **A longer grouping window in RAM** (what the addon-update batch did). The hub's
  own restart empties it, which is exactly the case that matters.
- **Asking `addons.listUpdates` before the release.** It leaves out a package whose
  registry lookup failed, so an outage would read as "nothing available". The installed
  version needs no registry.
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
`update-rollout-failures.spec.ts` (overlapping versions, a job step, an unreadable
job, operator templates, a stop before the write, the default grouping, a summary-only
rule), `update-rollout-sender.spec.ts`, `update-rollout-addons.spec.ts`,
`restart-baseline.spec.ts`, `durable-gate.spec.ts`, `quiet-night.spec.ts`,
`device-presumed-online.spec.ts`, `recording-stall-monitor.spec.ts` and
`post-boot-restart.spec.ts` (the landing says which version really runs).
