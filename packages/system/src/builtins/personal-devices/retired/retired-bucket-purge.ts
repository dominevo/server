import { lstat, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  defineRecordKinds,
  type DefinedRecordKind,
  type IScopedLogger,
  type RecordsAccess,
} from '@dominevo/types'

/**
 * The retired notification-bucket data: three record kinds and the `bucket-assets/` directory.
 *
 * The bucket path was deleted (planning#1259); nothing reads these rows any more, but a node
 * that ran it still holds them, and a restore of an older backup brings them back. So the purge
 * runs at every boot and CONVERGES: a clean node plans nothing, writes nothing and logs nothing.
 *
 * Safety (D49, D864):
 * - It deletes ONLY ids a successful read just listed. Absence is never a reason to delete.
 * - A failed read aborts that kind with a warning and deletes nothing; the next boot retries.
 * - After deleting it counts again and warns if rows remain, rather than claiming success.
 * - The directory is removed only when `lstat` says it is a real directory inside the data dir
 *   (a symlink is never followed, a missing directory is a no-op).
 * D864's "no boot sweep" is about per-device data; this is a retired feature's own data.
 */

const ANY_ROW: z.ZodType<Record<string, unknown>> = z.record(z.string(), z.unknown())

/** The retired post history kept 30 days; the same declaration, so the kind reconciles unchanged. */
const RETIRED_POST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type RetiredBucketRecordKindsMap = {
  readonly 'notification-buckets': DefinedRecordKind<z.ZodType<Record<string, unknown>>>
  readonly 'notification-bucket-user-state': DefinedRecordKind<z.ZodType<Record<string, unknown>>>
  readonly 'notification-bucket-posts': DefinedRecordKind<z.ZodType<Record<string, unknown>>>
}

export const retiredBucketRecordKinds: RetiredBucketRecordKindsMap = defineRecordKinds({
  'notification-buckets': {
    schema: ANY_ROW,
    class: 'config',
    writeTrigger: 'retired: nothing writes this kind; the boot purge empties it',
    device: 'none',
    at: 'none',
    retention: { none: 'retired: the boot purge deletes every row' },
    deviceRemoval: 'none',
  },
  'notification-bucket-user-state': {
    schema: ANY_ROW,
    class: 'config',
    writeTrigger: 'retired: nothing writes this kind; the boot purge empties it',
    device: 'none',
    at: 'none',
    retention: { none: 'retired: the boot purge deletes every row' },
    deviceRemoval: 'none',
  },
  'notification-bucket-posts': {
    schema: ANY_ROW,
    class: 'audit',
    writeTrigger: 'retired: nothing writes this kind; the boot purge empties it',
    device: 'none',
    at: 'required',
    retention: { ttlMs: RETIRED_POST_RETENTION_MS, from: 'at' },
  },
})

/** One retired kind, as the purge needs it. */
export interface RetiredKindPort {
  readonly name: string
  /** The ids of up to `limit` rows; throws when the store cannot answer. */
  ids(limit: number): Promise<readonly string[]>
  deleteMany(ids: readonly string[]): Promise<number>
  count(): Promise<number>
}

export interface RetiredBucketPurgePorts {
  readonly kinds: readonly RetiredKindPort[]
  /** The data dir the retired `bucket-assets/` directory sat directly inside. */
  readonly dataDir: string
  readonly logger: IScopedLogger
}

const PAGE = 200
/** A bound so a store that keeps answering rows cannot spin the boot forever. */
const MAX_PAGES = 500

export interface RetiredBucketPurgeReport {
  readonly deleted: number
  readonly assetsRemoved: boolean
}

/**
 * The kinds of a records handle, as ports. The handle is taken on first use, so a `kind()` that
 * throws surfaces inside the purge's per-kind guard, never in the caller's init.
 */
export function retiredKindPorts(records: RecordsAccess): readonly RetiredKindPort[] {
  const kinds: {
    readonly [K in keyof typeof retiredBucketRecordKinds]: DefinedRecordKind
  } = retiredBucketRecordKinds
  return Object.entries(kinds).map(([name, def]) => {
    const handle = () => records.kind(def)
    return {
      name,
      ids: async (limit) => (await handle().query({ limit })).records.map((row) => row.id),
      deleteMany: (ids) => handle().deleteMany(ids),
      count: () => handle().count({}),
    }
  })
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function purgeKind(port: RetiredKindPort, logger: IScopedLogger): Promise<number> {
  let deleted = 0
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let ids: readonly string[]
    try {
      ids = await port.ids(PAGE)
    } catch (err) {
      logger.warn('retired bucket purge: read failed, nothing more deleted from this kind', {
        meta: { kind: port.name, error: errorText(err) },
      })
      return deleted
    }
    if (ids.length === 0) break
    let removed: number
    try {
      removed = await port.deleteMany(ids)
    } catch (err) {
      logger.warn('retired bucket purge: delete failed; the next boot retries this kind', {
        meta: { kind: port.name, error: errorText(err) },
      })
      return deleted
    }
    deleted += removed
    if (removed === 0) {
      const left = await port.count().catch(() => null)
      logger.warn('retired bucket purge: a delete removed nothing; stopping this kind', {
        meta: { kind: port.name, left: left ?? ids.length },
      })
      return deleted
    }
  }
  if (deleted === 0) return 0
  try {
    const left = await port.count()
    if (left > 0) {
      logger.warn('retired bucket purge: rows remain after the purge; the next boot retries', {
        meta: { kind: port.name, left },
      })
    }
  } catch (err) {
    logger.warn('retired bucket purge: the confirming count failed', {
      meta: { kind: port.name, error: errorText(err) },
    })
  }
  return deleted
}

async function purgeAssets(ports: RetiredBucketPurgePorts): Promise<boolean> {
  const assetsDir = join(ports.dataDir, 'bucket-assets')
  const info = await lstat(assetsDir).catch((err: unknown) => {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null
    throw err
  })
  if (info === null) return false
  if (!info.isDirectory()) {
    ports.logger.warn('retired bucket purge: bucket-assets is not a plain directory, left alone')
    return false
  }
  await rm(assetsDir, { recursive: true, force: true })
  return true
}

/** Empty the retired kinds and remove the retired asset directory. Never throws. */
export async function purgeRetiredBuckets(
  ports: RetiredBucketPurgePorts,
): Promise<RetiredBucketPurgeReport> {
  let deleted = 0
  for (const port of ports.kinds) deleted += await purgeKind(port, ports.logger)
  let assetsRemoved = false
  try {
    assetsRemoved = await purgeAssets(ports)
  } catch (err) {
    ports.logger.warn('retired bucket purge: removing bucket-assets failed', {
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
  }
  if (deleted > 0 || assetsRemoved) {
    ports.logger.info('retired bucket purge: removed the old notification-bucket data', {
      meta: { rows: deleted, assetsRemoved },
    })
  }
  return { deleted, assetsRemoved }
}
