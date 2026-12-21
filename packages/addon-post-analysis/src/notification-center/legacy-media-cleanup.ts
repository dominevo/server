/**
 * The one-shot cutover of the notification media (planning#1404).
 *
 * Before the hub `artifacts` store, a notification's bytes lived on one node's disk under
 * `<artifacts root>/<deviceId>/nc-artifacts/`. Nothing migrates them: the operator accepted losing
 * old notification media, so the cutover deletes them once and says what it removed. Only that one
 * subtree of each numeric camera bucket is touched — never the root, never a bucket, never the
 * recorder's or the gallery's tenants beside it.
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'

/** The subtree the retired store wrote under each camera bucket. */
export const LEGACY_NC_MEDIA_DIR = 'nc-artifacts'

export interface LegacyMediaCleanupReport {
  readonly cameras: number
  readonly files: number
  readonly bytes: number
}

async function sizeOf(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const inner = await sizeOf(full)
      files += inner.files
      bytes += inner.bytes
    } else {
      files += 1
      bytes += (await stat(full)).size
    }
  }
  return { files, bytes }
}

/** Delete every camera bucket's `nc-artifacts/` under `rootDir`; log what went, and what could not. */
export async function removeLegacyNcMedia(
  rootDir: string,
  logger: IScopedLogger,
): Promise<LegacyMediaCleanupReport> {
  let cameras = 0
  let files = 0
  let bytes = 0
  for (const bucket of await readdir(rootDir, { withFileTypes: true })) {
    if (!bucket.isDirectory() || !/^\d+$/.test(bucket.name)) continue
    const target = join(rootDir, bucket.name, LEGACY_NC_MEDIA_DIR)
    const deviceId = Number(bucket.name)
    try {
      const size = await sizeOf(target)
      await rm(target, { recursive: true, force: true })
      cameras += 1
      files += size.files
      bytes += size.bytes
    } catch (err: unknown) {
      if (isMissing(err)) continue
      logger.warn('legacy notification media could not be removed', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err), target },
      })
    }
  }
  return { cameras, files, bytes }
}

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}
