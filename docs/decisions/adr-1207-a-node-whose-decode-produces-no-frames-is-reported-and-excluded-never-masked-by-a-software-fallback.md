---
id: D1207
title: A node whose decode produces no frames is reported and excluded on a capped backoff, never masked by a software fallback
status: accepted
date: 2026-12-21
supersedes:
applies-to:
  - packages/addon-pipeline-orchestrator/src/node-decode-failure-ledger.ts
  - packages/addon-pipeline/src/session-decode/decode-outcome-journal.ts
---

## Context

A Mac agent's hardware video decoder wedged and five cameras on it ended every
session `no-first-frame` for about eight hours. The device, the stream, the node
and the pipeline watchdog all stayed green, and nothing notified the operator.
The first plan had the runner judge this itself and emit the event; but a
runner that fails to decode is the wrong place to decide anything, and a bus
event alone may be dropped (D8, D11).

## Decision

The runner only REPORTS how each session's cold start ended, as a bounded
journal with a monotonic `seq` on `getLocalLoad().decodeOutcomes`, which the
orchestrator already polls. The orchestrator judges: two distinct cameras on one
node ending `no-first-frame` with no first frame between them put the node in
failure. The node is then excluded from placement for 2, 4, 8, 16, then 20
minutes (capped), its cameras move through the existing failover path, and a
placement that ends `no-first-frame` again starts the next, longer window. A
first frame resets the step. The `node-decode-failed` system event is emitted
once per episode, with the window in its body. There is no software decode
fallback: it would hide a broken accelerator behind a node that looks healthy.

## Consequences

An absent or dropped report never excludes a node. The ledger is in memory, so
an orchestrator restart forgets an episode and the next two failures rebuild it.
Placement keeps its fail-open rule: it never excludes the last candidate set.

## Enforcement

`node-decode-failure-ledger.spec.ts` (backoff, once per episode, reset,
journal folding) and `system-event-node-decode-failed.spec.ts`.
