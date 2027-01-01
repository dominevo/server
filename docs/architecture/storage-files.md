---
title: The engine's database files — owned files, serving threads, placement
last-verified: 2026-11-02
applies-to:
  - packages/system/src/kernel/addon-settings-store.ts
  - packages/system/src/kernel/device-settings-resolver.ts
  - packages/system/src/builtins/sqlite-storage/owned-sqlite-file.ts
  - packages/system/src/builtins/sqlite-storage/placement-router.ts
  - packages/system/src/builtins/sqlite-storage/file-host-worker.ts
covers:
  - packages/system/src/builtins/sqlite-storage/owned-sqlite-file.ts
  - packages/system/src/builtins/sqlite-storage/placement-router.ts
  - packages/system/src/builtins/sqlite-storage/placement-errors.ts
  - packages/system/src/builtins/sqlite-storage/file-host-client.ts
  - packages/system/src/builtins/sqlite-storage/file-host-handlers.ts
  - packages/system/src/builtins/sqlite-storage/file-host-protocol.ts
  - packages/system/src/builtins/sqlite-storage/file-host-worker.ts
  - packages/system/src/builtins/sqlite-storage/vector-provider.ts
  - packages/system/src/builtins/sqlite-storage/database-snapshot-provider.ts
---

# The engine's database files

`sqlite-settings` is the ONE relational engine behind the data door (D44). It is
one runner process, and it can own SEVERAL SQLite files, each served by its own
thread (D851):

| `DataStoreDatabase` | File (in `<dataDir>/addons-data/sqlite-settings/`) | Served by |
| --- | --- | --- |
| `settings` | `dominevo.db` | the runner's main thread, exactly as before |
| `events` | `events.db` | a dedicated worker thread (sqlite-vec loadable) |
| `history` | `history.db` | a dedicated worker thread |

Today only `settings` exists on any installation: no collection names another
file, so `events.db` and `history.db` are never created. The layer is inert until
a collection asks for one (the later phases of
(planning repo: superpowers/plans/2026-10-15-lts-device-history-and-events-db.md)).

## The pieces

- **`OwnedSqliteFile`** (`owned-sqlite-file.ts`) — one object per file, owning
  what D447, D452, D679 and D693 already required per file: a serving thread, a
  WAL checkpointer, a `-shm` lock canary, the idle-gated WAL maintenance (plus
  `incremental_vacuum` on a file that was created incremental) and the owner's
  verified snapshot. `InlineOwnedFile` serves `settings` in place;
  `WorkerOwnedFile` hands the connection to a worker.
- **Telling a slow statement from a slow disk** — the checkpoint worker marks
  the start and end of each pass in shared memory (`checkpoint-flight.ts`), so
  `records: slow statement` on `settings` carries `checkpoint`
  (`in-flight | ended-during | none`, `unknown` on a worker-served file, which
  has no view of it yet) and `checkpointMs`. The disk itself is not probed:
  nothing is written beside a database, where it would land in backups.
- **The worker host** (`file-host-worker.ts`, `file-host-client.ts`,
  `file-host-protocol.ts`) — the worker runs the same `SqliteSettingsBackend`
  class (and, when asked, the sqlite-vec index) over its own connection. A
  request is `{ id, kind: 'data' | 'vector' | 'control', op, input }`; the
  answer is `{ id, ok, result | error }`. A typed error keeps its class across
  the thread (`placement-errors.ts`, rebuilt by name). Vector payload buffers are
  TRANSFERRED, data rows are cloned. At most 512 calls are in flight per worker;
  past that a call is refused with `DatabaseBusyError` (logged once a minute),
  never queued. A worker that errors or exits unasked logs ONE error naming the
  database and the last op, then fails the RUNNER (`process.exit(1)` →
  `CrashSupervisor`, D5/D6); there is no in-process thread restart.
  **A thread is never forced down.** `terminate()` or `process.exit` on a live
  file-host thread segfaulted the whole process on macOS arm64 (SIGSEGV in the
  isolate's teardown GC, Node 24.17; with and without tsx, with the connection
  already closed). `stop` therefore closes the connection, answers and closes
  the port, and the client waits for the thread's own `exit`; `terminate()` is
  only the fallback after 5 s. Never add a `terminate()` to a stop path.
- **`PlacementRouter`** (`placement-router.ts`) — the `data-store-provider` the
  door sees. It maps every collection to its file.

Every log line a file produces carries `tags: { database }`. A worker has no
logger: it posts its lines and the main thread writes them through the runner's
logger under the scope `Db/<databaseId>`.

## Placement

A collection's file is declared by its owner on `declareCollection` (`database`,
absent = `settings`) and persisted in THAT file's own `_collection_declarations`.

- At boot the router opens every file that EXISTS and rebuilds
  `collection → file` from those tables. A collection declared in two files is a
  boot error naming both (`DuplicatePlacementError`) — a corrupt layout is not
  served.
- A file that does not exist is created by the FIRST declaration that names it
  (`auto_vacuum = INCREMENTAL` set before the first table). A file that exists is
  never converted at boot: changing the mode of a populated file is a full
  `VACUUM`, the ops script's job.
- `declareCollection({ database: X })` for a table that already lives in file
  `Y ≠ X` — by declaration OR merely by `sqlite_master` — throws
  `CollectionPlacementError` naming the offline split. The engine never moves a
  table (D853); the refusal turns an accidental deploy to an unconverted hub into
  a loud failure of one addon instead of a silent empty file beside the real rows.
- An undeclared collection — the canonical KV set and its
  `<addonId>:<canonical>` variants — is `settings`.
- A `transact` spans one file; ops that resolve to two are refused whole with
  `CrossDatabaseTransactError`, before anything is written.
- The retired-collection purge runs against every open file.

## Door extensions that came with it

Fixed on the door (D44), not worked around:

- `declareCollection` takes `primaryKey: string[]` (composite) and
  `withoutRowid`. A composite-keyed collection has no `id`: it is written with
  `insertMany` / `upsertMany` / `transact`, read with `query` / `count` /
  `aggregate`, trimmed with `deleteWhere`; `get` / `set` / `insert` / `upsert` /
  `update` / `delete` and a `transact` guard refuse it (`CompositeKeyError`). Its
  query records carry `id = JSON.stringify([...keyValues])`.
- `upsertMany({ conflict, records })` and a `transact` op of the same name — one
  transaction, one prepared statement. Every record of a batch names the same
  columns (a record that omitted one would bind NULL over it), and a batch that
  does not is refused whole.

## Backups: one snapshot per file

`database-snapshot` (`DatabaseSnapshotProvider`) lists EVERY file the router has
open, read at call time — a file created at runtime is listed from the moment it
opens, so no backup can leave it out (D693). `writeSnapshot({ databaseId })` copies
one file through its own connection. A second call for the same file joins the
first; different files run one after the other (the disk reserve check is per
copy). Which files an archive carries, and on which cadence: `backups.md`.

## Records (D881)

A kind declared with `database: 'events'` puts its rows in the `records` table of `events.db`; one
declared for `settings` puts them in `dominevo.db`. The same worker protocol carries the calls
(`kind: 'records'`), and the table, `_record_kinds` and `_record_sequences` are created by the first
declaration that reaches the file. `history.db` never hosts records. Everything about the API, the
secret fields and the guards: [records.md](records.md).

- **A kind's file is fixed.** Each file numbers its kinds (`kind_id`) and rows (`rid`) on its own, so
  the same id routinely means two different kinds in the two files. A kind whose release declaration
  moved to the other file is refused at `declare`: the engine never moves data (D853). The offline
  rehome that moved the operator hubs' gallery and event ledgers into `events.db` was deleted with
  the rest of the records migration (D900); a future move is written, and run by hand, for that
  move.
- **A `transactFamily` lives in one file.** The gallery (`identities` + `identity-samples`,
  `vehicles` + `vehicle-samples`) and the four retrain ledgers sit in `events.db`, beside the vec
  indexes; `declare` refuses a family split across files.
- **A declaration reads no legacy table** (D900): the adoption boot guard is gone with the records
  migration.
- **The boot declares the same three tables on every role** (`pa-boot-declare.ts`):
  pipeline-analytics declares `tracks`, `media`, `object-events` and nothing else. An agent's settings store forwards to the hub (D332), so the old agent-only legacy declares
  recreated the shells ON THE HUB. A legacy table is dropped by hand, offline, on the operator's hubs
  (`DROP TABLE` plus its `_collection_declarations` row in the same file).

## The models folder: one location per node (D1322)

`models` is a storage type like the others on the Storage page, with two flags in its declaration.
`perNode`: one row per node, kept by the orchestrator (`per-node-locations.ts`), whose path and node
cannot be changed. A row follows the name of its node until somebody renames it (`namedBySystem`). `whenFull: 'refuse-writes'`: its `minFreeGb` refuses a download and deletes
nothing, so the row never reaches the eviction, retention or drain passes.

What a row says about its disk comes from the node itself (`filesystem-browse.getModelsFolder`):
total, free, the volume, and the bytes the folder holds once they are counted. An offline node has
`capacity: null`. The Storage page reads that with the node list
(`packages/addon-admin-ui/src/components/storage/models-location.ts`): ready, short of space, no data, or node offline,
and offers the name and the limit only. How a download uses the limit: [detection execution](detection-execution.md).

## What is not here

- **P5 (2026-10):** `vector-store` and sqlite-vec tables (`vec_indexes`, …) are
  served from the **events** worker (`loadVectorExtension: true` on `events.db`
  only). Event ledgers declare `database: 'events'`; the operator hubs were split
  offline (P7/P8, D853) and the split tools are gone (D900) — a hub on the old
  layout refuses mismatched placement with `CollectionPlacementError`.
- Migrations run at boot through the engine of D987 (`migrations/`); the hub catalogue is
  `packages/system/src/migrations/hub/index.ts`. Before it, the layout changes of D853 had no migration code.

## A deleted device's data (D865)

`history.db`, the recorder's footage index (`recorder:segment-hours`) and the
analytics collections hold data keyed by device id. When a device is deleted, the
owners remove it through the `device-removal-hook` capability (tombstone-driven, see
`device-model.md`): the recorder evicts the camera's segments through the segment store
(audit reason `orphaned-device`), pipeline-analytics runs its event and track cascades,
device-history deletes the series. Per-device settings do not belong in a collection of
their own: they live in `addon-device-settings` (one row per field, for every process,
D870) and are cleared centrally (`scripts/check-device-settings-standard.ts`). The
per-camera state the broker and the notification centre kept in side collections
(`probeSnapshots`, `brokerProfile`, `rtspTokens`, `notificationMuted`) is a key of that
store too. One table per kind of setting, for every process: per-device
`addon-device-settings`, addon-level `addon-settings` (`<addonId>.<field>`), sections in
`system-settings`; the per-addon scoped blob tables (`<addonId>:addon-settings`,
`:addon-devices`, `:sections`) are retired and dropped on the operator hubs; the one-shot
migration that moved and dropped them was deleted on 2026-10-22.
`storageAdmin.listTables` lists tables (rows, bytes, owner) without creating any, and a
read of an unwritten scoped table answers absent. Modules:
`kernel/device-settings-store.ts`, `addon-settings-store.ts`, `sections-store.ts`.

## Scoped addon settings (D986)

An addon has no addon-level settings: every setting is declared by a capability the addon
provides, in one scope, through a hook of `BaseAddon` (`clusterSettingsSchema(cap)`,
`nodeSettingsSchema(cap)`, `deviceDefaultsSchema(cap)`; the host asks
`getScopedSettingsSchema(scope, cap)`). The form of an instance is the provider's `instanceFormSchema` (D985).
The rows are the existing ones:

| Scope | Table | Row id | Row data |
| --- | --- | --- | --- |
| cluster | `addon-settings` | `<addonId>.<field>` | `{ addonId, key, value }` |
| fleet default | `addon-settings` | `<addonId>.<field>` | unchanged |
| node | `addon-settings` | `<addonId>.<field>@<nodeId>` | `{ addonId, key, value, nodeId }` |
| device override | `addon-device-settings` | `<addonId>:<deviceId>.<field>` | unchanged |

`nodeId` is the only addition and is a JSON field, so there is no DDL and no id rewrite. The
kernel store (`kernel/addon-settings-store.ts`) stamps it on every write (`merge`, `mergeNode`,
and the backend's `setAllAddon`), reads one scope by primary-key prefix range (`readUnscoped`,
`readNode`), and `clearNodeSettings` is the node twin of `clearDeviceSettings`: forgetting a node
(`forgetClusterNode`) runs ONE `deleteWhere({ where: { nodeId } })` over every addon's rows, wired
in `manual-boot.ts` through `clearForgottenNodeSettings`, so no addon needs a handler. The hub
migration `hub/2026-11-02-addon-settings-node-id` stamped `nodeId` on the rows written before.
The cluster, fleet-default and node schemas of one addon declare disjoint keys, and a key never
contains `@` (`scripts/check-scoped-settings-declared.ts`).

A device resolves a field as device row, then fleet-default row, then schema default. ONE kernel
resolver (`kernel/device-settings-resolver.ts`, `resolveDeviceSettings` in `@dominevo/types`)
serves hub-main's view and the runner's (`readResolvedDeviceStore(deviceId, schemaDefaults)`),
and answers per field the value and its source (`device`, `fleet-default`, `schema-default`).
`readDeviceStore` keeps returning the raw overrides. Reset is deleting the device row. A store
that did not answer throws; it never resolves to the schema default.

## The person scope and the settings of an app (D1350)

A fourth scope, `person`, is declared like the others (`personSettingsSchema(cap)` on `BaseAddon`)
and holds nothing in the addon: a person's values are a row of the account preferences (D894,
`local-auth`, kind `user-preferences`), id `<userId>:addon.<addonId>`, one row per person and
addon, `{ key: value }` across the capabilities of that addon. The hub writes it; the addon is
asked only for the schema, and `updateScopedSettings` / `readScopedValues` refuse the scope by
name (`requireHomeSettingsScope`), in-process and in a child.

| What | Where |
| --- | --- |
| Row | `user-preferences`, `<userId>:addon.<addonId>`, with the revision of D894 |
| Who writes | the hub, through `addonSettings.updatePersonSettings`; `preferences.put` / `delete` refuse a namespace that starts with `addon.` (`preferences.reserved-namespace`) |
| Limits | the rows of this family are outside the count of namespaces a client may hold |
| Removal | with the account (`wipeUser`) and by the orphan sweep, like every other row of the kind |
| Field types | `boolean`, `number`, `slider`, `select`, `multiselect`, `text`, `textarea`, `color`; never a secret (`check-scoped-settings-declared`) |

A section names the app whose settings page shows it with `app: '<appId>'`, the id of an app the
same package declares (same guard). Two methods serve that page, both with the caller stamped from
the session and never read from the input:

- `addonSettings.getAppSettings({ appId })` answers the parts of one app in a stable order: the
  person parts first, then the home parts (`cluster`, `device-defaults`, `node`), and inside each
  the addons and sections as declared. The home parts are in the answer of an administrator only.
  A caller that is not a signed-in person (a share link, a device-bound or minted credential) gets
  its person parts as `unavailable: not-a-person`. An addon that did not answer is named in
  `unanswered`; its parts are absent, never empty.
- `addonSettings.updatePersonSettings({ addonId, cap, patch, reset?, baseRevision?, onlyUnset? })`
  checks every key against the declared fields of that capability and every value against the
  field (type, range, options), then writes. A key absent from the patch keeps its value. The
  answer is `saved`, `conflict` (the stored revision moved: the form comes back with every key at
  its current value and nothing is written) or `refused` with the findings.

A value the schema no longer declares or accepts reads as the default and leaves the row with the
next save. Reading or writing the home scopes through a session (`getScopedSettings`,
`listScopedSettings`, `readScopedValues`, `listSettingsIndex`) is an administrator's; an addon
reading its own or another addon's values through `ctx.api` is not a session and is unchanged.

## What the census found, and where each table stands (D871)

- **`notification-center:*` device rows** (liveness, device alerts, system state, snooze
  counters, occupancy, track groups, artifact index) are removed by the notification
  centre's share of the `device-removal-hook`, tombstone-driven. Rows of devices deleted
  before tombstones were pruned once by an operator script (D871; deleted with D900, the
  table is a records kind now). Node rows stay.
- **`pipeline-analytics:stats-5m-v2` / `pipeline-orchestrator:stats-5m-v2`** are the
  composite-key, `WITHOUT ROWID` successors of `stats-5m`: the four key columns ARE the
  key (no TEXT `id`, so no autoindex), written with `upsertMany`. A key cannot change in
  place, so the old tables were copied once by an operator script and dropped by hand on the
  operator hubs (D871; the script left with D900). Read plan proved in
  `lts-composite-key-over-real-sqlite.spec.ts`.
- **`vec_object_clip`** (MobileCLIP) was declared and read by nothing; it was dropped by hand
  on the operator hubs (D871). An empty copy still on a hub, with its shadows and its
  `vec_indexes` row, is dropped at boot by `hub/2026-11-12-drop-retired-vec-object-clip`
  (`events.db`). The three empty `pipeline-analytics:package-background`, `phantom-cells` and
  `stationary-evidence` shells (the kinds live in `records`) are dropped by
  `hub/2026-11-12-drop-retired-settings-shells` (`dominevo.db`). A non-empty table is left and
  named. `vec_object_clip_siglip2_*` is the live index and is not in either step.
- **`device-manager:tombstones`** is declared at device-manager init, not by the first
  delete.
- **`cluster-node-history`, `oauth_sessions`, `backup_schedules`,
  `backup_destination_policies`, `backup_seed_markers`** are records kinds only (D902): their
  settings-store fallbacks are gone, so no boot path can `declareCollection` them again. A
  `cluster-node-history` table a hub re-created in the boot window before D902 holds stale
  snapshots only and is dropped by hand offline. **`device-runtime-state`** stays a canonical
  key/value collection of the settings door (with `system-settings`, `addon-settings`,
  `addon-device-settings`).
- **`pipeline-analytics:ops-log`** gets one retention row per sweep, per-device counts in
  `detail` (see `post-analysis.md`).

## Stale-data audit

The hub finds data an addon left behind (D979). `storage-admin` serves
`staleDataReport`, `scanStaleData`, `dropOrphanedKind` and `unsetStaleSettingsKey`;
the audit lives in `sqlite-storage/stale-data/`. A scan runs at `SystemAddonsReady`,
every 24 h and on demand, reads only, and keeps its report in memory. The engine
remembers which kinds an owner declared since it started (`declaredThisBoot`);
a settings key is judged against `BaseAddon.getDeclaredSettingsKeys`, answered by
the running addon. Verdicts: `orphaned` / `stale` (proof), `unknown` (never
touched). Deletion re-checks the verdict and names the operator.

- **The hub is a record owner too.** `HUB_RECORD_OWNERS` (`@dominevo/types`) names the owners that
  are the hub itself. `AddonRegistryService.hubRecords` opens records for no other name, and the
  audit and the engine read the same list: their kinds are never flagged and `dropKind` refuses them.
  The exception is written out, kind by kind, in `HUB_RETIRED_RECORD_KINDS`: a kind the hub no longer
  declares, which an operator may drop.
- **`orphaned` changes no read and no write.** It only allows the operator's drop. A kind declared
  again is `declared` again, at that same call.
- **A settings key is `stale` only when its addon has listed every key it keeps.** An addon does so in
  `internalSettingsKeys` (`BaseAddon`): a counter, the marker of a pass that runs once, a
  `this.state()` key opened only when first needed. The list is a promise that nothing else is
  written, and the answer carries it as `complete: true`. An addon that has not made it (`null`, the
  default, and every bundle built before the field) gets `unknown` for the keys nothing declares:
  reported by name, never removable. The device manager makes the promise, held by a spec that reads
  the keys it writes from its sources.

## Traps

- **A worker needs its built entry.** `dist/file-host-worker.js` is a top-level
  entry of `packages/system` (`vite.config.ts`), found through the package's own
  `exports["./package.json"]` like the checkpoint and snapshot workers. A spec
  points the host at the TypeScript source with `--import tsx`.
- **The guard sees the new files.** `scripts/check-sqlite-files-not-opened-by-fs.ts`
  matches by suffix and identifier (`events.db`, `historyDbPath`), and the worker
  reaches the driver only through the backend class — it is not a connection file.
- **One query answers a bounded number of rows, and cuts without an error.**
  No `limit` means 2 000 rows, and a `limit` above 20 000 is served 20 000
  (`query-bounds.ts`). A cut answer is logged at WARN
  (`settings-store query truncated by a defensive row cap`, with the limit
  asked and the rows given), once per collection and asked limit until the
  process restarts. A reader that needs the whole set pages over a key range
  with `walkKeyRange` (`@dominevo/types`): the cursor is the last key a page
  reached, read again whole, and the end is an empty page, never a short one.
  Only its `complete` means every row was read. The recorder's hour ledger and
  the device-history reads use it; a `ctx.records` kind pages with the engine's
  own cursor, at most `RECORD_QUERY_MAX` rows per query.
