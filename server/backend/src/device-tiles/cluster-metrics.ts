/**
 * The cluster readers behind `deviceTiles.readValues` for the two administrator kinds
 * (planning#1399): `node-metric` and `pipeline`. Both read what the hub
 * already has (the node list the summaries hold, the figures every node broadcasts, the
 * orchestrator's metrics); a node is asked itself only for its load and its disk, each on its own
 * wait and hold, so one that hangs is only its own gap. An item is answered within
 * {@link CLUSTER_ANSWER_MS}: a slow cluster never holds the rest of a request. A measurement that FAILED answers a reason,
 * never `0` (D393); `series` is absent because no provider retains one in the unit a widget draws.
 */
import {
  WidgetNodeMetricSchema,
  WidgetPipelineMetricSchema,
  type IScopedLogger,
  type NodeDirectory,
  type ReadValueReason,
  type WidgetNodeMetric,
  type WidgetPipelineMetric,
} from '@dominevo/types'
import { errorText } from '../camera-controls/linked-set.js'
import { type HeldRead, heldRead, SOURCE_LIMIT_MS } from './health/held-read.js'
import type { NodeFigures } from './health/node-resources.js'
import type { SharedReadClock } from './shared-read.js'

/** The longest a cluster item takes: one source, and a moment to put its answer together. */
export const CLUSTER_ANSWER_MS = SOURCE_LIMIT_MS + 500

/** One measurement, or why there is none. */
export type MetricAnswer =
  | {
      readonly status: 'ok'
      readonly value: number | string
      readonly unit: string
      readonly precision: number | null
      /** Oldest first, base unit, at most 48 points; absent when no provider retains one. */
      readonly series?: readonly number[]
    }
  | { readonly status: 'failed'; readonly reason: ReadValueReason }

export interface ClusterMetricsReader {
  nodeMetric(nodeId: string | undefined, metric: string): Promise<MetricAnswer>
  pipelineMetric(metric: string): Promise<MetricAnswer>
}

type MaybePromise<T> = T | Promise<T>

/** What the reader needs of one node's `metrics-provider`. */
export interface NodeMetricsPort {
  getCached(): Promise<{
    readonly cpu: { readonly loadAvg: readonly number[] }
  } | null>
  getCurrent(): Promise<{ readonly diskPercent?: number | null | undefined }>
}

/** What the reader needs of the pipeline orchestrator. */
export interface PipelineMetricsPort {
  getGlobalMetrics(): MaybePromise<{
    readonly totalAgents: number
    readonly onlineAgents: number
    readonly activeCameras: number
    readonly queueDepth: number
    readonly avgInferenceTimeMs: number
  }>
  getPipelineAssignments(): MaybePromise<readonly { readonly deviceId: number }[]>
  /** Optional on the provider type (a source may not serve it): absent = every camera unreadable. */
  getCameraMetrics?(input: { readonly deviceId: number }): Promise<{
    readonly actualFps: number
    readonly droppedFrames: number
  } | null>
}

export interface ClusterMetricsDeps {
  /** The node list, the same held read the summaries use. */
  readonly directory: HeldRead<NodeDirectory>
  /** The figures a node broadcast last; asks nobody. */
  readonly figuresOf: (nodeId: string) => NodeFigures
  /** The `metrics-provider` of ONE node, asked there. */
  readonly metricsOf: (nodeId: string) => NodeMetricsPort
  readonly orchestrator: () => PipelineMetricsPort | null
  readonly clock: SharedReadClock
  readonly logger: IScopedLogger
}

const failed = (reason: ReadValueReason): MetricAnswer => ({
  status: 'failed',
  reason,
})
const ok = (value: number | string, unit: string, precision: number | null): MetricAnswer => ({
  status: 'ok',
  value,
  unit,
  precision,
})

const NODE_UNIT: Readonly<Record<WidgetNodeMetric, { unit: string; precision: number | null }>> = {
  cpu: { unit: '%', precision: 0 },
  memory: { unit: '%', precision: 0 },
  load: { unit: '', precision: 2 },
  disk: { unit: '%', precision: 0 },
  temperature: { unit: '°C', precision: 0 },
  'nodes-online': { unit: '', precision: 0 },
}

type NodeFigure = Exclude<WidgetNodeMetric, 'nodes-online'>

const mean = (values: readonly number[]): number =>
  values.reduce((a, b) => a + b, 0) / values.length

export function createClusterMetrics(deps: ClusterMetricsDeps): ClusterMetricsReader {
  const warn = (message: string, error: unknown, meta: Readonly<Record<string, unknown>>): void =>
    deps.logger.warn(message, { meta: { ...meta, error: errorText(error) } })

  /** What only the node itself knows, per node and metric. */
  const asks = new Map<string, { readonly nodeId: string; readonly read: HeldRead<number> }>()
  const ask = (nodeId: string, metric: 'load' | 'disk'): Promise<number | null> => {
    const key = `${metric} of ${nodeId}`
    const known = asks.get(key)
    if (known !== undefined) return known.read()
    const read = heldRead(
      key,
      async () => {
        const provider = deps.metricsOf(nodeId)
        return metric === 'load'
          ? ((await provider.getCached())?.cpu.loadAvg[0] ?? null)
          : ((await provider.getCurrent()).diskPercent ?? null)
      },
      deps,
    )
    asks.set(key, { nodeId, read })
    return read()
  }

  /** One node's figure; `null` = not measured, and it stays out of what the cluster answers. */
  const figureOf = async (nodeId: string, metric: NodeFigure): Promise<number | null> => {
    if (metric === 'load' || metric === 'disk') return ask(nodeId, metric)
    const { cpuPercent, memoryPercent, celsius } = deps.figuresOf(nodeId)
    return { cpu: cpuPercent, memory: memoryPercent, temperature: celsius }[metric]
  }

  async function nodeMetric(nodeId: string | undefined, raw: string): Promise<MetricAnswer> {
    const parsed = WidgetNodeMetricSchema.safeParse(raw)
    if (!parsed.success) return failed('no-binding')
    const metric = parsed.data
    const directory = await deps.directory()
    if (directory === null) return failed('read-failed')
    const { nodes } = directory
    for (const [key, { nodeId: asked }] of asks) {
      if (!nodes.some(({ id }) => id === asked)) asks.delete(key)
    }
    const scope = nodeId === undefined ? nodes : nodes.filter(({ id }) => id === nodeId)
    if (scope.length === 0) return failed('no-value')
    const { unit, precision } = NODE_UNIT[metric]
    const online = scope.filter(({ isOnline }) => isOnline)
    if (metric === 'nodes-online') return ok(online.length, unit, precision)
    const read = await Promise.all(online.map(({ id }) => figureOf(id, metric)))
    const known = read.flatMap((value) => (value === null ? [] : [value]))
    if (known.length === 0) return failed('no-value')
    // Processor and memory are the mean; of the rest, the HIGHEST node is the one to look at.
    const value = metric === 'cpu' || metric === 'memory' ? mean(known) : Math.max(...known)
    return ok(value, unit, precision)
  }

  async function pipelineMetric(raw: string): Promise<MetricAnswer> {
    const parsed = WidgetPipelineMetricSchema.safeParse(raw)
    if (!parsed.success) return failed('no-binding')
    const metric: WidgetPipelineMetric = parsed.data
    const orchestrator = deps.orchestrator()
    if (orchestrator === null) return failed('read-failed')
    try {
      const global = await orchestrator.getGlobalMetrics()
      if (metric === 'queue') return ok(global.queueDepth, '', 0)
      if (metric === 'latency') return ok(global.avgInferenceTimeMs, 'ms', 0)
      if (metric === 'active-cameras') return ok(global.activeCameras, '', 0)
      if (metric === 'status') {
        if (global.totalAgents === 0 || global.onlineAgents === 0) return ok('offline', '', null)
        return ok(global.onlineAgents < global.totalAgents ? 'degraded' : 'ok', '', null)
      }
      // fps and dropped are per camera: summed over the cameras the orchestrator has assigned.
      const assignments = await orchestrator.getPipelineAssignments()
      const cameraMetrics = orchestrator.getCameraMetrics?.bind(orchestrator)
      const per = await Promise.all(
        assignments.map(async (a) => {
          try {
            if (cameraMetrics === undefined) return null
            return await cameraMetrics({ deviceId: a.deviceId })
          } catch (err) {
            deps.logger.warn('readValues: a camera pipeline metric could not be read', {
              tags: { deviceId: a.deviceId },
              meta: { error: errorText(err), metric },
            })
            return null
          }
        }),
      )
      // One camera that could not be read makes the sum a partial one: answer failed, never a total.
      const rows = per.flatMap((m) => (m === null ? [] : [m]))
      if (rows.length !== per.length) return failed('read-failed')
      return metric === 'fps'
        ? ok(
            rows.reduce((sum, m) => sum + m.actualFps, 0),
            'fps',
            1,
          )
        : ok(
            rows.reduce((sum, m) => sum + m.droppedFrames, 0),
            '',
            0,
          )
    } catch (err) {
      warn('readValues: the pipeline metrics could not be read', err, {
        metric,
      })
      return failed('read-failed')
    }
  }

  /** `work`, or `read-failed` when it takes too long. What it brings late is held for the next ask. */
  const inTime = (work: Promise<MetricAnswer>, metric: string): Promise<MetricAnswer> =>
    new Promise((resolve, reject) => {
      const cancel = deps.clock.after(CLUSTER_ANSWER_MS, () => {
        deps.logger.warn('readValues: a cluster value was not read in time', {
          meta: { metric, limitMs: CLUSTER_ANSWER_MS },
        })
        resolve(failed('read-failed'))
      })
      work.then(resolve, reject).finally(cancel)
    })

  return {
    nodeMetric: (nodeId, metric) => inTime(nodeMetric(nodeId, metric), metric),
    pipelineMetric: (metric) => inTime(pipelineMetric(metric), metric),
  }
}
