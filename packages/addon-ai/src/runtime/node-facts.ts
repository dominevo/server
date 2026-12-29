/** What a node says of itself, for the models that may run on it. */
import * as os from 'node:os'
import type { AiNodeFacts, IScopedLogger } from '@dominevo/types'
import { AI_ENGINE_IDS } from '@dominevo/types'
import { type ModelRooms, readUsableMemory } from '@dominevo/types/node'
import { acceleratorsOf, engineSource, thisMachine } from './ensure-engine-binary.js'

export interface NodeFactsDeps {
  readonly nodeId: string
  /** The volume of the models and how much of it stays free. */
  readonly rooms: Pick<ModelRooms, 'disk' | 'keepFreeBytes'>
  readonly logger: IScopedLogger
  /** Memory an allocation could get now, from the node's own metrics; `null` = not measured. */
  readonly availableRamBytes: () => Promise<number | null>
  /** What the running engine holds; 0 = none runs, `null` = it could not be measured. */
  readonly engineMemoryBytes: () => Promise<number | null>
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
  const [availableRamBytes, disk, keepFreeBytes, sources] = await Promise.all([
    availableRamOf(deps, usableBytes),
    deps.rooms.disk(),
    deps.rooms.keepFreeBytes(),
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
    keepFreeBytes,
    accelerators: [...acceleratorsOf(platform, arch)],
    engines: sources.flatMap(({ engine, source }) => (source === null ? [] : [{ engine, source }])),
  }
}
