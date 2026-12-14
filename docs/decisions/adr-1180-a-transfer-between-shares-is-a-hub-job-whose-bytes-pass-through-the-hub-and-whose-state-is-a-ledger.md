---
id: D1180
title: A transfer between shares is a hub job whose bytes pass through the hub and whose state is a ledger
status: accepted
date: 2026-12-14
supersedes:
applies-to:
  - packages/addon-net-tools/src/transfers/**
  - packages/types/src/capabilities/net-files.cap.ts
---

## Context

Copying or moving files and folders between two network shares (planning#1182) means a job that
outlives the request, survives a hub restart honestly, and never loads a file into the hub. Two
shares can sit behind different nodes, so no single node holds both ends. A first reading of the
connector wrote a `create` straight to the final name, so a copy that died halfway left a half
file where a finished one belongs, and a concurrent writer could be overwritten.

## Decision

A transfer is a job the hub runs, kept in `ctx.records` (D881) as the ledger kinds `net-transfers`
and `net-transfer-items`, written on transitions only; byte counters live in memory and are merged
into `listTransfers`. The hub is one end of every byte stream and never holds a file: a source
offers through `peerBytes` (hub node) or `nodeStreams` (agent), a sink through the matching write,
source offer first. An abort never sends EOF, so a sink discards the partial. A `create` write
fills `<name>.part` and takes the final name with a no-overwrite rename.

A move removes its source only after a second read (D49): the sink's byte count equals the source
size, the destination listing shows the name at that size, and the source's size and modification
time are unchanged. A same-share move with no namesake is one rename. A restart marks `copying`
items `interrupted` and dispatches nothing until `retryFailed`; there is no auto-resume.

Bounds are named constants: 2 byte lanes hub-wide (round-robin across jobs, one item per job), 3
open jobs per owner, 5000 items per job, 7 days of retention, pressure refusals requeued at
2/4/8/16/32 s then `busy`, one automatic retry for a cut stream only, and an offline node asked
before each item (D60) with a breaker after three answers.

Progress is `listTransfers`, polled; the hint event `net-tools.transfer.changed` carries `{jobId,
rev}` only and may be lost. Exception to D1177: a transfer is owner-private (D1170), so it stays
out of the shared progressive-alert feed.

## Consequences

Agent-to-agent copies hairpin through the hub (two sessions, shared with terminals and downloads
under the per-node session bound). A job never resumes by itself after a hub restart. A leftover
`.part` is cleared by the next write of that name.

## Enforcement

`transfer-pipe`, `transfer-job`, `transfer-bounds`, `transfer-lifecycle` and `transfer-logging`
specs in `packages/addon-net-tools`, with each gate disarmed once; `reach-writes.spec.ts` for the
staged create; `check-method-tiers` for the six new methods.
