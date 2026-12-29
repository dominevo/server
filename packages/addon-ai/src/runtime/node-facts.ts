/** What a node says of itself, for the models that may run on it. */
import { mkdir, statfs } from 'node:fs/promises'
import * as os from 'node:os'
import type { AiNodeFacts, IScopedLogger } from '@dominevo/types'
import { AI_ENGINE_IDS } from '@dominevo/types'
import { readUsableMemory } from '@dominevo/types/node'
import { acceleratorsOf, engineSource, thisMachine } from './ensure-engine-binary.js'

export interface NodeFactsDeps {
  readonly nodeId: string
  readonly modelsDir: string
  readonly logger: IScopedLogger
  /** Memory an allocation could get now, from the node's own metrics; `null` = not measured. */
  readonly availableRamBytes: () => Promise<number | null>
  /** What the running engine holds; 0 = none runs, `null` = it could not be measured. */
  readonly engineMemoryBytes: () => Promise<number | null>
}

/** The volume the models are on. */
export interface DiskSpace {
  readonly freeBytes: number
  readonly totalBytes: number | null
}

/** `null` = it could not be read. */
export async function readDiskSpace(
  deps: Pick<NodeFactsDeps, 'nodeId' | 'modelsDir' | 'logger'>,
): Promise<DiskSpace | null> {
  try {
    await mkdir(deps.modelsDir, { recursive: true })
    const { bavail, blocks, bsize } = await statfs(deps.modelsDir)
    return { freeBytes: bavail * bsize, totalBytes: blocks * bsize }
  } catch (err) {
    deps.logger.warn('free disk of the models folder could not be read', {
      meta: { nodeId: deps.nodeId, error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

async function availableRamOf(deps: NodeFactsDeps, usableBytes: number): Promise<number | null> {
  try {
    const [available, held] = await Promise.all([
      deps.availableRamBytes(),
      deps.engineMemoryBytes(),
    ])
    if (available === null || held === null) return null
    // The machine may have more to give than the container this runs in.
    return Math.min(available + held, usableBytes)
  } catch (err) {
    deps.logger.warn('available memory could not be read; models are not judged on it', {
      meta: { nodeId: deps.nodeId, error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

export async function readNodeFacts(deps: NodeFactsDeps): Promise<AiNodeFacts> {
  const platform = process.platform
  const arch = os.arch()
  const { usableBytes } = readUsableMemory()
  const [availableRamBytes, disk, sources] = await Promise.all([
    availableRamOf(deps, usableBytes),
    readDiskSpace(deps),
    Promise.all(
      AI_ENGINE_IDS.map(async (engine) => ({
        engine,
        source: await engineSource(thisMachine(engine)),
      })),
    ),
  ])
  return {
    nodeId: deps.nodeId,
    platform,
    arch,
    totalRamBytes: usableBytes,
    availableRamBytes,
    freeDiskBytes: disk?.freeBytes ?? null,
    totalDiskBytes: disk?.totalBytes ?? null,
    accelerators: [...acceleratorsOf(platform, arch)],
    engines: sources.flatMap(({ engine, source }) => (source === null ? [] : [{ engine, source }])),
  }
}
