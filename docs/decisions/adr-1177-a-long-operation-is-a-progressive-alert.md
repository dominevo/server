---
id: D1177
title: A long operation is a progressive alert
status: accepted
date: 2026-12-13
supersedes: D1105
applies-to:
  - packages/system/src/builtins/alerts/alerts.addon.ts
  - packages/system/src/builtins/alerts/operation-alerts.ts
  - packages/system/src/builtins/device-manager/adoption-job-engine.ts
  - packages/addon-pipeline/src/recorder/addon/export-reconcile.ts
  - packages/addon-pipeline/src/recorder/addon/export-engine.ts
---

## Context

D1105 gave every long operation a row in a per-user jobs ledger: a producer
registered a job, a `job-source` provider answered the ledger's questions, and a
Jobs tab, an admin Activity page and a Home card showed the result. In practice
the model download already lived in the alert feed as one in-progress alert, the
adoption engine was the ledger's only producer, and the operator had two places
to look for "what is running" that disagreed. The bell now pins running
operations at the top and announces only what needs the operator (D1175), which
is the whole job the ledger was meant to do.

What was missing for the ledger to go away: a tracked export had no card, and an
in-progress card whose producer died with a hub restart stayed in progress
forever (nothing ever closes a download that no process is running).

## Decision

A long operation is one alert with a stable id, in progress while it runs:
`model-download:<modelId>`, `export:<exportId>`. It ends `completed`
(informational, listed in the Notifications tab) or `failed` (severity error:
the bell announces it and Notification Center sends `alert-error`). It is fed by
the events its producer already emits, never by a second registry. A card that
leads somewhere (the model download links to Model Studio) drops its link on
completion, because an alert that carries an action is important.

The producer owns the operation. After a restart it re-asserts what it still
runs (the recorder reports a re-queued export live and reports an abandoned one
failed). A card's silence proves nothing, so the alert centre never infers death
from the alert: once an in-progress operation alert has been silent for five minutes
(a floor) it asks the producer through `ctx.api` (`recordingExport.listExports`,
`pipelineExecutor.getActiveModelDownloads`) on every reconcile beat. It closes the
alert as an error saying "interrupted by a restart" only when the producer ANSWERED
that the operation is not running, twice, one beat apart; "running" forgets the first
answer, and an unreachable producer or a failed read changes nothing and is logged
(unknown is never dead). Each closing is read again inside the write and applies only
to a still in-progress alert (D49).

Adoption is not an alert: it is a page-local progress indicator the engine keeps
in memory (`adoptionStartJob` / `adoptionListJobs` / `adoptionCancelJob`), and it
registers nowhere.

## Consequences

The `jobs` and `job-source` capabilities and `EventCategory.JobChanged` have no
producer left; they are removed once the viewer stops reading them. Until then
the ledger is simply empty. An operation whose producer dies WITHOUT a restart of
the alert centre (a runner crash alone) is swept the same way, once its producer answers that it is not running. A
new long operation joins by emitting progress, completion and failure events and
mapping them to an alert id in the alert centre.

## Enforcement

`alerts.addon.heavy.spec.ts` (export lifecycle, the model download link, the sweep and
its timer), `export-reconcile.spec.ts` (re-assert and abandon),
`adoption-job-no-registry.spec.ts` (adoption calls no ledger and offers no
`job-source`).
