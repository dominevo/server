---
id: D1221
title: A node's placement exclusion is a persisted episode, and one read names every open placement issue
status: accepted
date: 2026-12-23
supersedes:
applies-to:
  - packages/addon-pipeline-orchestrator/src/node-placement-health.ts
  - packages/addon-pipeline-orchestrator/src/node-decode-failure-ledger.ts
  - packages/addon-admin-ui/src/components/cluster/NodePlacementBadge.tsx
---

## Context

D1207 excludes a node whose decode produces no frames, on a 2/4/8/16/20 minute
backoff held in the orchestrator's memory. Two things followed from "in memory":

- An orchestrator restart forgot the step, so the node came back at the first
  window and the operator got the notification a second time.
- A runner that flaps (ready, fails, ready) went through the same "forget on
  runner-ready", which reset the step to the first window and notified again on
  every flap.

The operator also had no place to SEE a node's placement state: an exclusion
or a node with no usable inference device was visible only in logs and in the
one notification.

## Decision

The OPEN episode of a node's decode exclusion is stored in orchestrator-owned
settings (`placementEpisodes`, keyed by node id): reason, since, backoff step,
until, the cameras moved, and the journal epoch and sequence it had reached. A
restart restores it, keeps the step and sends no second notification. It is
removed when the node's runner restarts (a different journal epoch) or when a
first frame decodes. A runner-ready or a reconnect clears only the excluded-until
time and keeps the step.

One read, `pipelineOrchestrator.getNodePlacementHealth`, lists per node every
open issue: `decode-failed` (the episode above) and `no-eligible-device` (the
reason a pinned camera's pending placement already names, sourced from
`isNodeInferenceUsable`). Only nodes with an open issue are listed, so `[]` is
"every node healthy" and `null` is "the read failed": a failed read is never
shown as healthy. The admin home and the Nodes page show a badge on the node
and the detail on click; the viewer shows nothing.

## Consequences

- The persisted field set is `.optional()` per field, so an episode written by an
  older build still parses.
- A blob that fails to parse falls back to "no episode" (the durable-state
  primitive); only a thrown read makes the health read `null`.
- The `no-eligible-device` since-time is kept in memory and is re-derived within
  seconds of a restart; only the decode episode is persisted.
- Removing a node removes its episode (`placement-episodes` in the removal counts).

## Enforcement

Specs: `node-placement-health.spec.ts` (persistence shape, restart, first-frame
and epoch removal, null on a failed read), `node-decode-exclusion.spec.ts` (the
step survives runner-ready), `node-placement-badge.spec.tsx` (unknown is not healthy).
