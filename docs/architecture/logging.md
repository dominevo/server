---
title: Logging — where a line goes, and how history is read back
last-verified: 2026-11-26
applies-to:
  - packages/system/src/logging/log-manager.ts
  - packages/system/src/logging/log-read-filter.ts
  - packages/system/src/builtins/winston-logging/log-file-index.ts
  - packages/system/src/builtins/winston-logging/log-file-reader.ts
  - packages/system/src/builtins/loki-logging/loki-read.ts
  - server/backend/src/core/logging/log-history.ts
  - server/backend/src/api/core/logs.router.ts
  - packages/addon-pipeline/src/stream-broker/client-log-ingest.ts
covers:
  - packages/system/src/logging/**
  - packages/system/src/builtins/winston-logging/**
  - packages/system/src/builtins/loki-logging/**
  - packages/system/src/builtins/console-logging/**
  - packages/system/src/builtins/hub-forwarder/**
  - packages/types/src/capabilities/log-destination.cap.ts
  - server/backend/src/core/logging/**
  - packages/ui-library/src/composites/log-stream.tsx
  - packages/ui-library/src/hooks/use-log-history.ts
---

# Logging

## Where a line goes

Every line enters a process's `LogManager` (`createLogger` → `ScopedLogger`).
The manager redacts it, stamps its **id** (`<bootId>.<seq>`, D898) and hands
the same object to three places:

1. the in-memory buffer (`PartitionedLogBuffer`, per-addon rings);
2. every `log-destination` provider the operator has enabled — `console-logging`
   (stdout), `winston-logging` (rotated files), `loki-logging` (push to Loki),
   `hub-forwarder` (agents only);
3. live subscribers (`logs.subscribe`).

Loki's connection (URL, credentials, labels) is a `destinations` record edited in place on the
Logging page, not listed on the Integrations page ([D996](../decisions/adr-0996-connection-holding-addons-are-integration-instances.md));
every node reads it, and the destination's on/off switch stays the per-destination toggle.

An agent forwards every line to the hub (`hub-forwarder`), where it is
re-emitted through the hub's own `LogManager` (`writeFromWorker`) and gets a
hub id. So **the hub's files hold the whole cluster's log**, and nothing on an
agent needs to be read.

## The files

`winston-logging` writes `<nodeDataDir>/logs/dominevo-YYYY-MM-DD.log`: one JSON
object per line, keys sorted by `format.json()`, so the top-level `timestamp`
is always the last key. Retention is the addon's `retentionDays` (30), level
floor its `level` (info).

Next to each file the reader keeps a **sidecar index**, `<file>.idx`
(`log-file-index.ts`): JSON lines, a header (`v`, the file's inode, the block
size) then one line per completed ~1 MiB block — byte range, time range, the
device ids / bare addon ids / origin nodes seen in it (each a superset, read off
the raw text by pattern; more than 256 distinct values ⇒ `null`, "anything"),
and the highest level. The open block is never written. A sidecar whose inode
does not match, or whose blocks do not tile the file from byte 0, is rebuilt;
it is a cache, never a source of truth.

## Reading history

`logs.query` (admin) reads ONE page from the source the client picks
(`source`, default `winston-logging`; `ring` = the tail only) and returns
`{ entries (newest first), nextBefore, nextAfter, scannedBytes, done, source }`.
`logs.sources` lists every hub-local destination with `describeRead()`; the
UI offers the readable ones.

- **The contract is the cap's** (`log-destination`: `describeRead`, `read`,
  `cancelRead`, all `optionalMethod`). A destination without them ships only.
  The filter fields are `deviceId`, `fromAddonId`, `fromNodeId` (not
  `addonId`/`nodeId`, which a cap router reads as provider routing), `tags`,
  `level` (floor), `text`, `since`/`until`.
- **One filter definition** — `lineMatches` in `log-read-filter.ts`, used by
  the file reader, the Loki reader and the hub tail.
- **A read is a bounded slice.** It stops at `budgetMs` (default 1 s) or on
  `cancelRead`, at a line boundary, and returns the cursor it reached:
  `done: false` with a short page means "still searching". The client keeps
  asking with `before: nextBefore` and shows the bytes scanned; aborting the
  request makes the router call `cancelRead`.
- **Files** (`log-file-reader.ts`), in a worker thread
  (`dist/log-file-read-worker.js`): newest file first, newest block first; a
  block the index rules out is never read; inside a block a raw byte search
  for the device / addon finds the candidate lines and only those are
  decoded and parsed. The cursor is `{file, byte offset}` — stable while the
  file grows. On the hub the thread starts at boot and indexes every file in
  the background (newest first, every 60 s); a read never waits for a large
  unindexed gap, it scans it unskipped.
- **Loki** (`loki-read.ts`): `query_range` backward in 6 h windows over 30
  days; labels `job`/`node`/`level` select, `|=` / `|~` line filters narrow,
  `lineMatches` decides. The cursor is the oldest nanosecond returned plus the
  hashes of the lines already returned at it (siblings share a millisecond).

## Export

`GET /api/logs/export` streams the chosen history as NDJSON; `zip=1` streams
one `.zip` holding that NDJSON, written by a single-entry streaming ZIP writer
over `node:zlib` (no new dependency). An empty component and device selection
exports every source over the range, which defaults to 6 h
(`LOG_EXPORT_DEFAULT_WINDOW_MS`). The admin dialog has an "Export as ZIP"
checkbox; the develop package's hub logs-export tool takes `zip: true`.

## The tail

Once `winston-logging` has registered on the hub — and received the boot
replay, so the file starts with the first boot line — the hub's buffer shrinks
to a **tail** of 2000 entries (`eventBus.logTailSize`; info and below pruned
first). It serves the instant first page (merged with the file page by id, so
the lines the file stream has not flushed yet still show) and replays to a
destination that registers late. A hub without winston keeps the larger buffer.

## Measured (synthetic 1 GB day, 3.47 M lines, warm page cache, M-series Mac)

| | |
| --- | --- |
| index build, once per file, in the thread | 10.4 s; sidecar 327 KB |
| first page, busy device | 19 ms (1.2 MB read) |
| first page, rare device (21 lines in the day), indexed | 59 ms (22 MB read) |
| the same, no index | 1.7 s (1.07 GB read) |
| text search, one 1 s slice | ~500 MB scanned |

`DOMINEVO_HEAVY_SPECS=1 npx vitest run packages/system/src/builtins/winston-logging/__tests__/log-file-reader-1gb.heavy.spec.ts`
reproduces it.

## The viewer app's own log

The viewer batches its in-app log and POSTs it to `/addon/stream-broker/clientlog/`
(`access: authenticated`). The ingest (`client-log-ingest.ts`) logs each entry as
`[app:<level>:<scope>] msg` through the stream-broker logger, tagged:

| Tag | Comes from | Absent when |
| --- | --- | --- |
| `source` = `viewer` | the ingest | never |
| `user` | the hub's gate, via `x-dominevo-user` (`CALLER_USERNAME_HEADER`, percent-encoded; whatever the client sent under that name is dropped) | the request was not authenticated as a person |
| `platform`, `appVersion`, `clientSessionId` | the batch's optional `client` object | an old viewer, or a value that is not a short token (`[\w.+:@/-]{1,64}`) |
| `deviceId` | the entry's own `data.deviceId` | the entry names no camera |

The user is never read from the body. A tag filter (`source=viewer`, the System
Logs page's Origin select, MCP `client_logs`) replaces the old text grep on
`[app:`; an older hub's lines carry no tag, which `client_logs` reports as
`match: text-legacy`. The viewer's `debug` is logged at `info` (the winston
destination drops `debug`), so the viewer level lives in the message, not the
line's level.

The batch the viewer sends:

```json
{ "source": "app",
  "client": { "platform": "ios|android|web", "appVersion": "1.4.2", "sessionId": "<id minted once per app launch>" },
  "entries": [{ "ts": 1730000000000, "level": "warn", "scope": "live", "msg": "…", "data": { "deviceId": 7 } }] }
```

### Limits and answers

The ingest is bounded (`CLIENT_LOG_LIMITS` in `client-log-ingest.ts`) and a
batch it does not take is answered with a status and `{ "ok": false, "reason" }`,
never a silent `200`:

| Status | `reason` | When | What the viewer does |
| --- | --- | --- | --- |
| `200` | none (`{ ok: true, ingested, rejected }`) | at least one valid entry; `rejected` counts entries with no valid `level` | nothing |
| `400` | `invalid-json`, `invalid-batch`, `empty-batch`, `no-valid-entries` | the body is not JSON, not `{ entries: [] }` / a bare array, has no entry, or none with a valid `level` | drop the batch (a retry cannot succeed) |
| `413` | `body-too-large` | the body is over 512 KiB: by `content-length` before a byte is read, else when the running count passes the cap | split the batch |
| `405` | `method-not-allowed` | not a `POST` | nothing |
| `413` | `too-many-entries` | more than 500 entries | split the batch |
| `429` | `rate-limited` (+ `retry-after` seconds) | the user spent its budget: a burst of 30 batches, one back every 2 s | keep the batch, retry after the delay |
| `500` | `ingest-failed` | forwarding to the logger threw | retry later |

Inside an accepted batch an entry is trimmed, not refused: `msg` over 4000
characters is cut and ends with `…[truncated N chars]`; `scope` is cut at 64
characters; `data` over 8 KiB serialized is replaced by
`{ truncated: true, bytes, deviceId? }` (the camera tag survives). The batch's
`source` is free-form: trimmed, cut at 64 characters, `app` when absent or empty.

An oversize body is never read to its end: the `413` is sent, then the request
is cut. A request refused early (`405`, `429`) is drained only up to the cap.

The rate limit is per user (the gate's `x-dominevo-user`; requests attributed
to no person share one bucket), an in-memory token bucket in the stream-broker
process (`client-log-rate-limit.ts`; the least recently used key is evicted
at 1000 users). Every refusal, and the rejected entries
of an accepted batch, are logged as `client-log ingest dropped a viewer batch`
(`warn`, tags `source=viewer` + `user`, meta `reason`, `status`,
`droppedEntries`, `suppressed`), at most once per reason and user per minute,
`suppressed` carrying how many were kept quiet.

## Viewer client: what it does with each answer

The shipper lives in the viewer (`src/lib/logger.ts`); the verdict per answer is
a pure table in `src/lib/log-ship-policy.ts`. It ships every 4 s, at most 200
entries per request, and never sends a body it knows is over 512 KiB.

| Answer | The viewer |
| --- | --- |
| 2xx | done; the batch limit returns to 200 and any wait is cleared. A `rejected` count in the answer is added to the drop counter |
| 400 | drops the batch and counts it — resending the same lines cannot help |
| 413 | requeues the lines and halves the batch for the next attempt; a single entry that still does not fit is dropped and counted |
| no answer right after a 413 | treated as that 413, once — the hub closes the request it refused, so the next attempt can die on that socket |
| 429 | keeps the batch and waits at least `retry-after` (seconds; capped at 1 h). Not even a fatal-error flush goes through |
| 500 / anything else | keeps the batch and backs off: 8 s, doubling per consecutive refusal, capped at 5 min |
| no answer otherwise | requeues (bounded); the ship interval is the retry cadence |

Every dropped line is counted, and the totals are logged at most once a minute.

What is captured beyond the app's own `log.*` calls (`src/lib/log-capture.ts`):
`console.warn` / `console.error`, at most 60 lines per minute (the suppressed
count is logged), and unhandled promise rejections through the Hermes rejection
tracker (release builds only).

On iOS and Android every kept entry also goes to a file sink
(`src/lib/log-file-sink.ts`, wired by `src/lib/log-file-native.ts`): segments of
256 KiB, 4 MiB in total, the oldest closed segment pruned first. Settings → Logs
offers Share (the files, as one export) and Clear.

The shipper's and the file sink's own scopes (`log-ship`, `log-file`) are never
shipped to the hub: a line about a failed ship must not become the next batch.
