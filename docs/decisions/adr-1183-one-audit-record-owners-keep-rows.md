---
id: D1183
title: One audit record: each owner keeps its rows, the hub audit cap merges them on read
status: accepted
date: 2026-12-14
supersedes:
applies-to:
  - packages/types/src/capabilities/audit.cap.ts
  - packages/types/src/capabilities/audit-source.cap.ts
  - packages/system/src/builtins/local-auth/audit-aggregator.ts
  - packages/system/src/builtins/local-auth/audit-provider.ts
  - packages/addon-media-library/src/audit-ledger.ts
---

## Context

"Who did what" lived in three unrelated places: the auth ledger (`auth_audit`), the
keychain's own audit list, and the jobs ledger. The jobs ledger (D1105) records work
that ran and is notified; a job vanishes quickly and a refused or skipped action never
becomes one, so it cannot answer "who changed this, and did it fail". The media library
had no record at all.

A central table that every addon writes into would give one query, but it copies rows
that an owner already holds (D679: one owner per row set) and it needs a second write
path that can drift from the owner's own state (D3: no shadow registry).

## Decision

An addon that acts keeps its own audit rows, in a durable ledger class kind of its own,
written at the action (never assembled from events, D8/D11) and never throwing. It
offers them through the `audit-source` collection cap (`listAudit`, a page ordered by
`at` then `id`, newest first). The hub singleton cap `audit` (`list`, admin) fans out
over the `audit-source` providers with `ctx.api`, merges by `at`, keeps one cursor per
source, and names every source that did not answer in `unanswered` (D315, D393): an
unanswered source is never read as "no rows". The aggregator keeps no copy and no cache.

The aggregator is a builtin of `local-auth`, the existing owner of the auth ledger and of
admin-only reads; no new addon was created for it. An accepted action that produces
nothing still writes a row, with outcome `skipped` or `failed` and a reason (D391).

## Consequences

Adding a source is one provider plus a manifest line. A source that is down shows as
`unanswered`, not as missing history. A cursor is per source, so paging stays stable when
sources hold rows at the same time. Retention stays each owner's (media library: 90 days,
engine TTL on `at`). The jobs ledger is unchanged and is not an audit source.

## Enforcement

Specs: the aggregator merge, paging and unanswered source; the auth and keychain adapters
over real rows; the media writer never throws and writes on a failed action; a scan writes
exactly one finish row. `check-durable-state-declared` covers the `@durable` ledger.
