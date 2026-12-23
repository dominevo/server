/**
 * The persisted rows a provider restores at boot, read so that ONE failed read
 * costs ONE row (planning#1508, D1232).
 *
 * Both boot paths — the forked runner (`worker-device-restore.ts`) and the
 * in-process registry (`addon-registry.service.ts`) — list the addon's rows
 * through `deviceManager.listPersistedByAddon` and read each row's config
 * through `deviceManager.loadConfig`. They share this module so neither can
 * drift:
 *
 *  - every config read is SETTLED on its own; the rows that failed are read
 *    again after 1, 2 and 5 s, and only those. An answer of `null` / not an
 *    object is unread, like a throw (`{}` is an answer, a missing row is not).
 *  - a row still unread goes to the addon marked `configUnread: true` next to
 *    `config: {}`; a row that was read carries no marker. An addon that does
 *    not advertise `acceptsUnreadConfigRows` (built before the marker) never
 *    gets such a row: it would take `{}` for the row's config.
 *  - a LIST that failed is retried the same way (1, 2, 5 s, inline), then at
 *    10, 30 and 90 s in the background — the boot that awaits this call is
 *    never held for the slow rounds — and an ERROR naming the addon follows.
 */
import type { IScopedLogger } from '@dominevo/types'

/** Pause before each re-read of the rows (and the list) that failed, inline. */
export const PERSISTED_ROWS_FAST_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 5_000]

/**
 * The inline retries stop once this much time has passed since the first
 * attempt: a call that timed out already held the boot for its full timeout,
 * and the boot (the runner's registration, an in-process addon's start) must
 * not wait for three more. What is left goes to the background / the provider.
 */
export const PERSISTED_ROWS_FAST_RETRY_BUDGET_MS = 10_000

/** Pause before each background re-list of a list that stayed unreachable. */
export const PERSISTED_ROWS_SLOW_RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000, 90_000]

/** A persisted row as `listPersistedByAddon` answers it. */
export interface PersistedDeviceRow {
  readonly id: number
  readonly stableId: string
  readonly type: string
  readonly name: string
  readonly location?: string | null
  readonly disabled?: boolean
  readonly parentDeviceId: number | null
}

/** A persisted row with the config read (or the marker that it was not). */
export interface PersistedRowRead {
  readonly row: PersistedDeviceRow
  readonly config: Record<string, unknown>
  /** `true` when the config could not be read: `config` is then `{}`. */
  readonly unread: boolean
}

export type RestoreLogger = Pick<IScopedLogger, 'info' | 'warn' | 'error'>

export type Sleep = (ms: number) => Promise<void>

export const realSleep: Sleep = (ms) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref()
  })

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPersistedDeviceRow(value: unknown): value is PersistedDeviceRow {
  return (
    isRecord(value) &&
    typeof value['id'] === 'number' &&
    typeof value['stableId'] === 'string' &&
    typeof value['type'] === 'string' &&
    typeof value['name'] === 'string' &&
    (value['parentDeviceId'] === null || typeof value['parentDeviceId'] === 'number')
  )
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Dependencies of {@link restoreFromPersistedRows}. */
export interface PersistedRowsRestoreDeps<TSaved> {
  readonly addonId: string
  readonly logger: RestoreLogger
  /** `deviceManager.listPersistedByAddon` for this addon. */
  readonly listRows: () => Promise<unknown>
  /** `deviceManager.loadConfig` for one device. */
  readonly loadConfig: (deviceId: number) => Promise<unknown>
  /** The addon's `acceptsUnreadConfigRows`: may it be handed an unread row? */
  readonly acceptsUnreadRows: boolean
  /** Shape one row as the addon's `SavedDevice`; `null` leaves the row out (the caller logs why). */
  readonly toSaved: (read: PersistedRowRead) => TSaved | null
  /** The addon's `restoreDevices`. */
  readonly deliver: (saved: readonly TSaved[]) => Promise<void>
  /** Called once the rows were handed over; the number of rows delivered. */
  readonly onDelivered?: (count: number) => void
  readonly sleep?: Sleep
  readonly now?: () => number
}

/** One read of a list of rows' configs, each settled on its own. */
async function readConfigsOnce(
  rows: readonly PersistedDeviceRow[],
  loadConfig: (deviceId: number) => Promise<unknown>,
): Promise<ReadonlyMap<number, Record<string, unknown>>> {
  const settled = await Promise.allSettled(rows.map((row) => loadConfig(row.id)))
  const answered = new Map<number, Record<string, unknown>>()
  settled.forEach((result, index) => {
    const row = rows[index]
    if (row !== undefined && result.status === 'fulfilled' && isRecord(result.value)) {
      answered.set(row.id, result.value)
    }
  })
  return answered
}

/**
 * Read every row's config; the rows that did not answer are read again after
 * each fast delay, and only those. The result keeps the row order.
 */
export async function readPersistedRowConfigs(
  rows: readonly PersistedDeviceRow[],
  loadConfig: (deviceId: number) => Promise<unknown>,
  sleep: Sleep = realSleep,
  now: () => number = Date.now,
  delaysMs: readonly number[] = PERSISTED_ROWS_FAST_RETRY_DELAYS_MS,
): Promise<readonly PersistedRowRead[]> {
  const startedAt = now()
  const configs = new Map<number, Record<string, unknown>>()
  let pending = rows
  for (let round = 0; pending.length > 0; round += 1) {
    const answered = await readConfigsOnce(pending, loadConfig)
    answered.forEach((config, id) => configs.set(id, config))
    pending = pending.filter((row) => !answered.has(row.id))
    const delay = delaysMs[round]
    if (pending.length === 0 || delay === undefined) break
    if (now() - startedAt >= PERSISTED_ROWS_FAST_RETRY_BUDGET_MS) break
    await sleep(delay)
  }
  return rows.map((row) => {
    const config = configs.get(row.id)
    return config === undefined ? { row, config: {}, unread: true } : { row, config, unread: false }
  })
}

/** The list, retried inline after each fast delay; `null` when it never answered. */
async function listWithFastRetry(
  listRows: () => Promise<unknown>,
  sleep: Sleep,
  now: () => number,
): Promise<{ rows: unknown } | { error: string }> {
  const startedAt = now()
  let error = ''
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { rows: await listRows() }
    } catch (err) {
      error = errorMessage(err)
    }
    const delay = PERSISTED_ROWS_FAST_RETRY_DELAYS_MS[attempt]
    if (delay === undefined || now() - startedAt >= PERSISTED_ROWS_FAST_RETRY_BUDGET_MS) {
      return { error }
    }
    await sleep(delay)
  }
}

/** One restore pass over a list that answered. */
async function restoreListedRows<TSaved>(
  listed: unknown,
  deps: PersistedRowsRestoreDeps<TSaved>,
  sleep: Sleep,
  now: () => number,
): Promise<void> {
  const rows = Array.isArray(listed) ? listed.filter(isPersistedDeviceRow) : []
  if (rows.length === 0) return
  const reads = await readPersistedRowConfigs(rows, deps.loadConfig, sleep, now)
  const handed = reads.filter((read) => {
    if (!read.unread || deps.acceptsUnreadRows) return true
    deps.logger.warn(
      'Persisted device config could not be read and the addon predates the unread marker — row left out of this restore, restart the addon to retry',
      {
        tags: { deviceId: read.row.id, addonId: deps.addonId },
        meta: { stableId: read.row.stableId },
      },
    )
    return false
  })
  const unread = handed.filter((read) => read.unread).length
  if (unread > 0) {
    deps.logger.warn(
      'Persisted device configs could not be read — those rows retry inside the addon',
      {
        tags: { addonId: deps.addonId },
        meta: { unread, total: rows.length },
      },
    )
  }
  const saved = handed.flatMap((read) => {
    const shaped = deps.toSaved(read)
    return shaped === null ? [] : [shaped]
  })
  await deps.deliver(saved)
  deps.onDelivered?.(saved.length)
}

/**
 * List the addon's persisted rows, read their configs and hand them to the
 * addon's restore. Resolves once the fast stage is over: a list that stays
 * unreachable is retried in the background and never holds the caller.
 */
export async function restoreFromPersistedRows<TSaved>(
  deps: PersistedRowsRestoreDeps<TSaved>,
): Promise<void> {
  const sleep = deps.sleep ?? realSleep
  const now = deps.now ?? Date.now
  const first = await listWithFastRetry(deps.listRows, sleep, now)
  if ('rows' in first) {
    await restoreListedRows(first.rows, deps, sleep, now)
    return
  }
  deps.logger.warn('Persisted device list unreachable — retrying in the background', {
    tags: { addonId: deps.addonId },
    meta: { error: first.error },
  })
  void retryListInBackground(deps, sleep, now, first.error)
}

async function retryListInBackground<TSaved>(
  deps: PersistedRowsRestoreDeps<TSaved>,
  sleep: Sleep,
  now: () => number,
  firstError: string,
): Promise<void> {
  let lastError = firstError
  for (const delay of PERSISTED_ROWS_SLOW_RETRY_DELAYS_MS) {
    await sleep(delay)
    let listed: unknown
    try {
      listed = await deps.listRows()
    } catch (err) {
      lastError = errorMessage(err)
      continue
    }
    try {
      await restoreListedRows(listed, deps, sleep, now)
      deps.logger.info('Persisted device list answered after a retry — restore ran', {
        tags: { addonId: deps.addonId },
      })
    } catch (err) {
      deps.logger.warn('restoreDevices threw after a delayed list', {
        tags: { addonId: deps.addonId },
        meta: { error: errorMessage(err) },
      })
    }
    return
  }
  deps.logger.error(
    'Persisted device list never answered — this addon restored NO devices; restart it to retry',
    { tags: { addonId: deps.addonId }, meta: { error: lastError } },
  )
}
