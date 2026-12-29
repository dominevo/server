/**
 * What this node says of its AI models folder (`filesystem-browse.getModelsFolder`, D1322). The hub
 * keeps the row and its limit; only the node knows the path and can read the disk under it.
 *
 * Counting what the folder holds means walking it, so a read never waits for that: it answers with
 * the last count and starts a new one behind it when that one is old.
 */
import { opendir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { IScopedLogger, ModelsFolder } from '@dominevo/types'
import { readModelsDisk, resolveModelsDir } from '@dominevo/types/node'

const COUNT_FRESH_MS = 10 * 60_000

export interface ModelsFolderDeps {
  readonly nodeDataDir: string
  readonly nodeId: string
  readonly logger: Pick<IScopedLogger, 'warn'>
  readonly count?: (dir: string) => Promise<number>
  readonly now?: () => number
}

/** The bytes of every file under `dir`; a link is not followed and a file that just went counts 0. */
export async function folderBytes(dir: string): Promise<number> {
  let total = 0
  for await (const entry of await opendir(dir)) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) total += await folderBytes(path)
    else if (entry.isFile()) {
      total += await stat(path).then(
        ({ size }) => size,
        () => 0,
      )
    }
  }
  return total
}

export function createModelsFolderReader(deps: ModelsFolderDeps): () => Promise<ModelsFolder> {
  const { nodeId, logger } = deps
  const now = deps.now ?? Date.now
  const count = deps.count ?? folderBytes
  let heldBytes: number | null = null
  let countedAt: number | null = null
  let counting = false

  const countBehind = (dir: string): void => {
    if (counting || (countedAt !== null && now() - countedAt < COUNT_FRESH_MS)) return
    counting = true
    void count(dir)
      .then(
        (bytes) => {
          heldBytes = bytes
        },
        (err: unknown) => {
          heldBytes = null
          logger.warn('the size of the models folder could not be read', {
            meta: { nodeId, error: err instanceof Error ? err.message : String(err) },
          })
        },
      )
      .finally(() => {
        countedAt = now()
        counting = false
      })
  }

  return async () => {
    const path = await resolveModelsDir(deps.nodeDataDir)
    const [disk, device] = await Promise.all([
      readModelsDisk(path, nodeId, logger),
      stat(path).then(
        ({ dev }) => dev,
        () => null,
      ),
    ])
    countBehind(path)
    return {
      path,
      totalBytes: disk?.totalBytes ?? null,
      freeBytes: disk?.freeBytes ?? null,
      // The spelling of `location-volume-capacity.ts`, so the hub sees a disk shared with others.
      volumeId: device === null ? null : `${nodeId}:${String(device)}`,
      heldBytes,
    }
  }
}
