/**
 * The last processor, memory and temperature figures each node broadcast (planning#1667): the
 * `metrics.node-resources-snapshot` every node emits by itself, remembered here so that no node is
 * asked when a widget reads. An old one is not known, never the current one.
 */
import { EventCategory } from '@dominevo/types'
import { z } from 'zod'

/** A node repeats itself at least every minute: after two missed ones the figure is not current. */
export const NODE_RESOURCES_STALE_MS = 150_000
/** The window the processor is averaged over. */
export const NODE_CPU_WINDOW_MS = 5 * 60_000

export interface NodeFigures {
  /** The mean over {@link NODE_CPU_WINDOW_MS}, or over what of it was heard. */
  readonly cpuPercent: number | null
  readonly memoryPercent: number | null
  readonly celsius: number | null
}

export const NO_FIGURES: NodeFigures = { cpuPercent: null, memoryPercent: null, celsius: null }

export interface NodeResourcesBus {
  subscribe(
    filter: { readonly category: string },
    handler: (event: { readonly data: Readonly<Record<string, unknown>> }) => void,
  ): () => void
}

const figure = z.number().finite().nullable().catch(null)
const SnapshotSchema = z.object({
  nodeId: z.string().min(1),
  snapshot: z.object({
    cpu: z.object({ total: figure }),
    memory: z.object({ percent: figure }),
    cpuTemperature: figure,
  }),
})

interface Sample {
  readonly at: number
  readonly figures: NodeFigures
}

/**
 * A node speaks when a figure moves and once a minute otherwise, so a sample holds until the next
 * one: each weighs as long as it held. One that was not measured weighs nothing.
 */
function meanCpu(samples: readonly Sample[], now: number): number | null {
  const from = now - NODE_CPU_WINDOW_MS
  let held = 0
  let area = 0
  samples.forEach(({ at, figures: { cpuPercent } }, i) => {
    if (cpuPercent === null) return
    const next = samples[i + 1]?.at
    // The newest one counts even when it was heard just now.
    const ms = next === undefined ? Math.max(1, now - at) : Math.max(0, next - Math.max(at, from))
    held += ms
    area += cpuPercent * ms
  })
  return held === 0 ? null : area / held
}

export interface NodeResources {
  readonly of: (nodeId: string) => NodeFigures
  readonly dispose: () => void
}

export function watchNodeResources(bus: NodeResourcesBus, now: () => number): NodeResources {
  const heard = new Map<string, readonly Sample[]>()
  const dispose = bus.subscribe(
    { category: EventCategory.MetricsNodeResourcesSnapshot },
    ({ data }) => {
      const parsed = SnapshotSchema.safeParse(data)
      if (!parsed.success) return
      const { nodeId, snapshot } = parsed.data
      // Dated here: the clock of another node is not ours.
      const at = now()
      const figures = {
        cpuPercent: snapshot.cpu.total,
        memoryPercent: snapshot.memory.percent,
        celsius: snapshot.cpuTemperature,
      }
      const before = heard.get(nodeId) ?? []
      // Of what is older than the window, only the last still holds at its start.
      const kept = before.filter((_, i) => (before[i + 1]?.at ?? at) > at - NODE_CPU_WINDOW_MS)
      heard.set(nodeId, [...kept, { at, figures }])
    },
  )
  return {
    of: (nodeId) => {
      const samples = heard.get(nodeId) ?? []
      const last = samples.at(-1)
      if (last === undefined || now() - last.at > NODE_RESOURCES_STALE_MS) return NO_FIGURES
      return { ...last.figures, cpuPercent: meanCpu(samples, now()) }
    },
    dispose,
  }
}
