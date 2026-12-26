/**
 * The per-user grid presets of the hub (planning#1431), kept in the `grid-presets` records kind of
 * owner `device-tiles`: one row per preset, owned by one user, visible and editable only by them.
 *
 * Every write runs one at a time (the count bound and the version check read before they write).
 * A removed device is dropped from every cell by the `device-removal-hook` (D865), driven by the
 * tombstone: the cell is emptied and the version rises. A device the user merely cannot see any
 * more stays in its cell.
 */
import {
  GRID_PRESETS_MAX,
  gridPresetViolation,
  type DeviceDataEntry,
  type DeviceRemovedInput,
  type DeviceRemovedResult,
  type GridPreset,
  type GridPresetInput,
  type GridPresetRefusal,
  type IScopedLogger,
  type RecordKindHandle,
  type TombstoneSource,
} from '@dominevo/types'
import { randomBytes } from 'node:crypto'
import type { GridPresetRecord } from './record-kinds.js'

export type GridPresetSaveOutcome =
  | { readonly status: 'ok'; readonly preset: GridPreset }
  | { readonly status: 'refused'; readonly reason: GridPresetRefusal; readonly slot?: number }

export interface GridPresetsDeps {
  /** Resolved per call; `null` = the records are not bound yet. */
  readonly kind: () => RecordKindHandle<GridPresetRecord> | null
  readonly logger: IScopedLogger
  readonly now?: () => number
  /** The 16 random bytes of an id; a spec pins them. */
  readonly randomId?: () => Buffer
}

export interface GridPresets {
  list(userId: string): Promise<readonly GridPreset[]>
  get(userId: string, id: string): Promise<GridPreset | null>
  /**
   * `mayView` judges a device the save ADDS (not in the stored version); one already stored is
   * never judged. A store that cannot be read or written throws.
   */
  save(
    userId: string,
    input: GridPresetInput,
    mayView: (deviceId: number) => boolean,
  ): Promise<GridPresetSaveOutcome>
  remove(userId: string, id: string): Promise<boolean>
  /** Drops `deviceId` from every cell of every user; empties the cell, rises the version. */
  removeDevice(deviceId: number): Promise<DeviceRemovedResult>
  /** The cells per device across every user, for the admin view of stored device data. */
  listDeviceData(): Promise<readonly DeviceDataEntry[]>
}

const PAGE = 500
const STORE_PRESETS = 'gridPresets'
const STORE_CELLS = 'gridPresetCells'

const toPreset = ({ userId: _userId, ...preset }: GridPresetRecord): GridPreset => preset

export function createGridPresets(deps: GridPresetsDeps): GridPresets {
  const now = deps.now ?? Date.now
  const randomId = deps.randomId ?? ((): Buffer => randomBytes(16))
  let tail: Promise<unknown> = Promise.resolve()
  const serialised = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work, work)
    tail = run.catch(() => undefined)
    return run
  }
  const kindOrThrow = (): RecordKindHandle<GridPresetRecord> => {
    const kind = deps.kind()
    if (kind === null) throw new Error('grid presets are not available')
    return kind
  }

  async function everyRecord(
    kind: RecordKindHandle<GridPresetRecord>,
    where?: { readonly userId: string },
  ): Promise<readonly GridPresetRecord[]> {
    const out: GridPresetRecord[] = []
    let cursor: string | undefined
    do {
      const page = await kind.query({
        ...(where !== undefined ? { where } : {}),
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) out.push(row.data)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  return {
    async list(userId) {
      const records = await everyRecord(kindOrThrow(), { userId })
      return records
        .map(toPreset)
        .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    },

    async get(userId, id) {
      const row = await kindOrThrow().get(id)
      return row === null || row.data.userId !== userId ? null : toPreset(row.data)
    },

    save: (userId, input, mayView) =>
      serialised(async (): Promise<GridPresetSaveOutcome> => {
        const kind = kindOrThrow()
        const hidden = (stored: ReadonlySet<number>): GridPresetSaveOutcome | null => {
          const cell = input.cells.find((c) => !stored.has(c.deviceId) && !mayView(c.deviceId))
          if (cell === undefined) return null
          deps.logger.info(
            'grid preset save refused — a new cell names a device the caller cannot view',
            {
              tags: { deviceId: cell.deviceId },
              meta: { userId, slot: cell.slot },
            },
          )
          return { status: 'refused', reason: 'device-not-visible', slot: cell.slot }
        }
        const violation = gridPresetViolation(input)
        if (violation !== null) {
          deps.logger.info('grid preset save refused — the cells break the grid', {
            meta: { userId, reason: violation },
          })
          return { status: 'refused', reason: violation }
        }
        // Absent = an app that does not know titles, or does not touch it: the stored one stays.
        const titled = (stored: string | undefined): Pick<GridPreset, 'title'> => {
          const title = input.title ?? stored ?? ''
          return title === '' ? {} : { title }
        }
        const body = {
          name: input.name,
          family: input.family,
          density: input.density,
          cells: input.cells,
        }
        if (input.id !== undefined) {
          const existing = await kind.get(input.id)
          if (existing === null || existing.data.userId !== userId) {
            return { status: 'refused', reason: 'not-found' }
          }
          if (input.version !== existing.data.version) {
            deps.logger.info('grid preset save refused — stale version', {
              meta: {
                userId,
                presetId: input.id,
                sent: input.version,
                stored: existing.data.version,
              },
            })
            return { status: 'refused', reason: 'stale' }
          }
          const refused = hidden(new Set(existing.data.cells.map((c) => c.deviceId)))
          if (refused !== null) return refused
          const record: GridPresetRecord = {
            ...body,
            ...titled(existing.data.title),
            id: input.id,
            userId,
            version: existing.data.version + 1,
            updatedAt: now(),
          }
          await kind.put({ id: record.id, data: record })
          return { status: 'ok', preset: toPreset(record) }
        }
        if ((await kind.count({ where: { userId } })) >= GRID_PRESETS_MAX) {
          deps.logger.info('grid preset save refused — the user is at the limit', {
            meta: { userId, max: GRID_PRESETS_MAX },
          })
          return { status: 'refused', reason: 'limit' }
        }
        const refused = hidden(new Set())
        if (refused !== null) return refused
        const record: GridPresetRecord = {
          ...body,
          ...titled(undefined),
          id: `grp_${randomId().toString('base64url')}`,
          userId,
          version: 1,
          updatedAt: now(),
        }
        await kind.put({ id: record.id, data: record })
        return { status: 'ok', preset: toPreset(record) }
      }),

    remove: (userId, id) =>
      serialised(async () => {
        const kind = kindOrThrow()
        const row = await kind.get(id)
        if (row === null || row.data.userId !== userId) return false
        return kind.delete(id)
      }),

    removeDevice: (deviceId) =>
      serialised(async () => {
        const kind = kindOrThrow()
        let presets = 0
        let cells = 0
        for (const record of await everyRecord(kind)) {
          const kept = record.cells.filter((c) => c.deviceId !== deviceId)
          if (kept.length === record.cells.length) continue
          const next: GridPresetRecord = {
            ...record,
            cells: kept,
            version: record.version + 1,
            updatedAt: now(),
          }
          await kind.put({ id: next.id, data: next })
          presets += 1
          cells += record.cells.length - kept.length
        }
        if (cells > 0) {
          deps.logger.info('removed device dropped from grid presets', {
            tags: { deviceId },
            meta: { presets, cells },
          })
        }
        return { counts: { [STORE_PRESETS]: presets, [STORE_CELLS]: cells } }
      }),

    async listDeviceData() {
      const perDevice = new Map<number, number>()
      for (const record of await everyRecord(kindOrThrow())) {
        for (const cell of record.cells) {
          perDevice.set(cell.deviceId, (perDevice.get(cell.deviceId) ?? 0) + 1)
        }
      }
      return [...perDevice.entries()]
        .toSorted(([a], [b]) => a - b)
        .map(([deviceId, count]) => ({ store: STORE_CELLS, deviceId, count }))
    },
  }
}

/** The `device-removal-hook` over the store: the same idempotent removal for the call and the reconcile. */
export function gridPresetRemovalHook(presets: GridPresets): {
  readonly onDeviceRemoved: (input: DeviceRemovedInput) => Promise<DeviceRemovedResult>
  readonly listDeviceData: () => Promise<readonly DeviceDataEntry[]>
} {
  return {
    onDeviceRemoved: (input) => presets.removeDevice(input.deviceId),
    listDeviceData: () => presets.listDeviceData(),
  }
}

/** The slice of the device-manager provider the tombstone reconcile reads. */
export interface TombstoneManager {
  listDeletedSince(input: {
    sinceMs: number
  }): ReturnType<TombstoneSource['deviceManager']['listDeletedSince']['query']>
}

/**
 * The reconcile's tombstone source over a device-manager resolved per call. Armed only once the
 * hub is ready (device-manager registered, the records kind bound): a manager that is not there
 * is an error, so a pass reads nothing and deletes nothing (D49).
 */
export function tombstoneSourceOf(
  manager: () => TombstoneManager | null | undefined,
): TombstoneSource {
  return {
    deviceManager: {
      listDeletedSince: {
        query: async (input) => {
          const resolved = manager()
          if (resolved === null || resolved === undefined)
            throw new Error('device-manager is not up')
          return resolved.listDeletedSince(input)
        },
      },
    },
  }
}
