/**
 * The owner's in-memory copy of its own `device-manager:devices` rows.
 *
 * A fleet listing (`deviceManager.listAll` without an owner filter, and every
 * internal `rows.listAll()`) was one `SELECT … ORDER BY "deviceId"` of the whole
 * collection per call: 156–185 calls a minute at ~550 rows and ~0.7 MB each on
 * the live hub (settings door census, 2026-11-30), 60–129 MB a minute through
 * hub-main to answer a question whose answer changes when a device is
 * registered, renamed or removed.
 *
 * Device-manager is the collection's only runtime writer and every write goes
 * through `DeviceRowStore`, so the copy is kept fresh BY the write: the store
 * names the row it touched and the next reader asks the store for THAT row, by
 * id. It is the owner remembering what it stored, not a second registry (D3,
 * D224). The rules that keep it honest:
 *
 *  - **A write is re-read, never replayed.** A registration upsert is a partial
 *    statement whose result depends on what the row already held; the copy
 *    takes what the store answers for that id, not a guess at the merge.
 *  - **A failed read is never remembered** (D49, D393): it rejects to its
 *    caller, the copy and the list of touched rows stay as they were, and the
 *    next caller asks again.
 *  - **A read that started before a write does not hide it.** A touch carries a
 *    sequence number; a read clears only the touches it started after, a full
 *    read in flight stops being joined the moment a row is touched, and a read
 *    that lands after a later-started one is not kept.
 *  - **Concurrent readers of a cold copy share ONE full read, on purpose.**
 *    A read never joins a refresh in flight when someone else may have written
 *    the answer meanwhile (D224). Here only this process writes the rows, and
 *    every one of its writes calls `touched`, which stops the read in flight
 *    from being joined and leaves the touched id to be re-read by whoever
 *    comes next. So a reader that joins has seen no write of ours since the
 *    read began — it gets exactly what its own SELECT would have.
 *  - **It expires, and that window is the bound for a write made elsewhere.**
 *    Device-manager's own migrations write through `DeviceRowStore` and are
 *    seen like any write. A row edited in the ENGINE is not: `rekeyDevice` /
 *    `tombstoneDevice` of another owner's migration plan run inside the
 *    settings store's process (`sqlite-storage/migrations/migration-edits.ts`),
 *    as does a restore. Nothing there can call this process directly; the
 *    addon drops the copy on `migration.applied`, which is telemetry and may
 *    be lost (D8). So a deleted or re-keyed row can be listed for at most
 *    {@link FLEET_ROWS_REVALIDATE_MS} after such an edit — never longer, and
 *    never by `get` / `listByAddon`, which always ask the store.
 *
 * The rows are held exactly as the store answered them, every column: a
 * projection is cut by the reader, in memory.
 */
import type { SettingsRecord } from '@dominevo/types'

/** How long a held fleet answers before the whole collection is read again. */
export const FLEET_ROWS_REVALIDATE_MS = 60_000

/** One stored row, as the settings door answers it. */
export type FleetRowRecord = SettingsRecord<Record<string, unknown>>

/** The two reads the memo may issue; each rejects when the store could not answer. */
export interface FleetRowReader {
  /** Every row, every column. */
  readonly all: () => Promise<readonly FleetRowRecord[]>
  /** The rows of these device ids that exist, every column. */
  readonly byIds: (deviceIds: readonly number[]) => Promise<readonly FleetRowRecord[]>
}

export interface FleetRowMemo {
  /** Is a fleet held and still inside its window? A narrow question is asked of the store otherwise. */
  isWarm(): boolean
  /** Every row, ordered by numeric device id. */
  read(reader: FleetRowReader): Promise<readonly FleetRowRecord[]>
  /** This process wrote, or is writing, the row of `deviceId` (removal included). */
  touched(deviceId: number): void
  /** Forget everything held; the next read asks the store for the whole fleet. */
  invalidate(): void
}

interface HeldFleet {
  readonly rows: Map<number, FleetRowRecord>
  readonly atMs: number
  /** Touch sequence at which the read that last supplied a row started; absent = the full read's. */
  readonly rowAt: Map<number, number>
  /** Touch sequence at which the full read started. */
  readonly loadedAt: number
  /** The latest start among every read applied to this fleet. */
  newestAt: number
  /** The ordered listing, rebuilt after a row changed. */
  ordered: readonly FleetRowRecord[] | null
}

/** The numeric device id of a stored row, or `null` for a row that carries none. */
function deviceIdOf(record: FleetRowRecord): number | null {
  const raw = record.data['deviceId']
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function orderedOf(held: HeldFleet): readonly FleetRowRecord[] {
  held.ordered ??= [...held.rows.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([, record]) => record)
  return held.ordered
}

export function createFleetRowMemo(
  now: () => number = () => Date.now(),
  revalidateMs: number = FLEET_ROWS_REVALIDATE_MS,
): FleetRowMemo {
  let held: HeldFleet | null = null
  let inFlight: Promise<readonly FleetRowRecord[]> | null = null
  /** Bumped by `invalidate`: a read that started before it is not kept. */
  let generation = 0
  /** Touched device id → the sequence number of its latest touch. */
  const touchedAt = new Map<number, number>()
  let sequence = 0

  const fresh = (): HeldFleet | null =>
    held !== null && now() - held.atMs < revalidateMs ? held : null

  /** Clear the touches a read that started at `startedAt` has already seen. */
  const settleTouches = (ids: Iterable<number>, startedAt: number): void => {
    for (const id of ids) {
      const at = touchedAt.get(id)
      if (at !== undefined && at <= startedAt) touchedAt.delete(id)
    }
  }

  const loadAll = (reader: FleetRowReader): Promise<readonly FleetRowRecord[]> => {
    if (inFlight !== null) return inFlight
    const startedIn = generation
    const startedAt = sequence
    const read: Promise<readonly FleetRowRecord[]> = (async () => {
      const records = await reader.all()
      const rows = new Map<number, FleetRowRecord>()
      for (const record of records) {
        const id = deviceIdOf(record)
        if (id !== null) rows.set(id, record)
      }
      const loaded: HeldFleet = {
        rows,
        atMs: now(),
        rowAt: new Map(),
        loadedAt: startedAt,
        newestAt: startedAt,
        ordered: null,
      }
      // Kept only when nothing that started later is already held: two reads
      // may land out of order, and the older one must not replace the newer.
      if (generation === startedIn && (held === null || startedAt >= held.newestAt)) {
        held = loaded
        settleTouches([...touchedAt.keys()], startedAt)
      }
      return orderedOf(loaded)
    })()
    const settled = (): void => {
      if (inFlight === read) inFlight = null
    }
    read.then(settled, settled)
    inFlight = read
    return read
  }

  const read = async (reader: FleetRowReader): Promise<readonly FleetRowRecord[]> => {
    for (;;) {
      const current = fresh()
      if (current === null) return loadAll(reader)
      if (touchedAt.size === 0) return orderedOf(current)
      const ids = [...touchedAt.keys()]
      const startedAt = sequence
      const records = await reader.byIds(ids)
      // A full read or an `invalidate` replaced the fleet while this one was
      // out: what it brought back belongs to a copy that is gone.
      if (held !== current) continue
      // Per row, for the same reason: a slower re-read never undoes a later one.
      const mine = new Set(
        ids.filter((id) => startedAt >= (current.rowAt.get(id) ?? current.loadedAt)),
      )
      for (const id of mine) {
        current.rows.delete(id)
        current.rowAt.set(id, startedAt)
      }
      for (const record of records) {
        const id = deviceIdOf(record)
        if (id !== null && mine.has(id)) current.rows.set(id, record)
      }
      current.newestAt = Math.max(current.newestAt, startedAt)
      current.ordered = null
      settleTouches(ids, startedAt)
      return orderedOf(current)
    }
  }

  return {
    isWarm: () => fresh() !== null,
    read,
    touched(deviceId) {
      sequence += 1
      touchedAt.set(deviceId, sequence)
      // A full read that started before this write must not answer a caller
      // that arrives after it.
      inFlight = null
    },
    invalidate() {
      generation += 1
      held = null
      inFlight = null
      touchedAt.clear()
    },
  }
}
