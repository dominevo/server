/**
 * The cluster readers behind `deviceTiles.readValues` for the two administrator kinds
 * (planning#1399): `node-metric` and `pipeline`. Both read what an existing provider already
 * answers (`nodes.topology`, the node's own `metrics-provider`, the orchestrator's metrics) —
 * no second copy, no retained series of our own. A measurement that FAILED answers a reason,
 * never `0` (D393); `series` is absent because no provider retains one in the unit a widget draws.
 */
import {
  WidgetNodeMetricSchema,
  WidgetPipelineMetricSchema,
  type IScopedLogger,
  type ReadValueReason,
  type WidgetNodeMetric,
  type WidgetPipelineMetric,
} from '@dominevo/types'
import { errorText } from '../camera-controls/linked-set.js'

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

/** What the reader needs of `nodes`: structural, so a real provider satisfies it as it is. */
export interface TopologyPort {
  topology(): MaybePromise<
    readonly {
      readonly id: string
      readonly isOnline: boolean
      readonly cpuPercent: number
      readonly memoryPercent: number | null
    }[]
  >
}

/** What the reader needs of one node's `metrics-provider`. */
export interface NodeMetricsPort {
  getCached(): Promise<{
    readonly cpu: { readonly loadAvg: readonly number[] }
  } | null>
  getCurrent(): MaybePromise<{
    readonly temperature?: number | undefined
    readonly diskPercent?: number | undefined
  }>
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
  readonly nodes: () => TopologyPort | null
  /** The `metrics-provider` of ONE node (the hub's when `nodeId` is `'hub'`). */
  readonly metricsOf: (nodeId: string) => NodeMetricsPort | null
  readonly orchestrator: () => PipelineMetricsPort | null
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

/** What a node contributes to one metric: a number, `null` = unknown. */
interface NodeFigures {
  readonly nodeId: string
  readonly online: boolean
  readonly cpu: number
  readonly memory: number | null
}

const NODE_UNIT: Readonly<Record<WidgetNodeMetric, { unit: string; precision: number | null }>> = {
  cpu: { unit: '%', precision: 0 },
  memory: { unit: '%', precision: 0 },
  load: { unit: '', precision: 2 },
  disk: { unit: '%', precision: 0 },
  temperature: { unit: '°C', precision: 0 },
  'nodes-online': { unit: '', precision: 0 },
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length

export function createClusterMetrics(deps: ClusterMetricsDeps): ClusterMetricsReader {
  const warn = (message: string, error: unknown, meta: Readonly<Record<string, unknown>>): void =>
    deps.logger.warn(message, { meta: { ...meta, error: errorText(error) } })

  /** The one number a node answers for a metric the topology does not carry. */
  async function readOwn(nodeId: string, metric: WidgetNodeMetric): Promise<number | null> {
    const provider = deps.metricsOf(nodeId)
    if (provider === null) return null
    try {
      if (metric === 'load') return (await provider.getCached())?.cpu.loadAvg[0] ?? null
      const current = await provider.getCurrent()
      if (metric === 'temperature') return current.temperature ?? null
      return current.diskPercent ?? null
    } catch (err) {
      warn('readValues: a node metric could not be read', err, {
        nodeId,
        metric,
      })
      return null
    }
  }

  async function nodeMetric(nodeId: string | undefined, raw: string): Promise<MetricAnswer> {
    const parsed = WidgetNodeMetricSchema.safeParse(raw)
    if (!parsed.success) return failed('no-binding')
    const metric = parsed.data
    const nodes = deps.nodes()
    if (nodes === null) return failed('read-failed')
    let topology: readonly NodeFigures[]
    try {
      topology = (await nodes.topology()).map((n) => ({
        nodeId: n.id,
        online: n.isOnline,
        cpu: n.cpuPercent,
        memory: n.memoryPercent,
      }))
    } catch (err) {
      warn('readValues: the node list could not be read', err, { metric })
      return failed('read-failed')
    }
    const scope = nodeId === undefined ? topology : topology.filter((n) => n.nodeId === nodeId)
    if (scope.length === 0) return failed('no-value')
    const { unit, precision } = NODE_UNIT[metric]
    const online = scope.filter((n) => n.online)
    if (metric === 'nodes-online') return ok(online.length, unit, precision)
    if (online.length === 0) return failed('no-value')
    if (metric === 'cpu') return finish(mean(online.map((n) => n.cpu)), unit, precision)
    if (metric === 'memory') {
      return finish(
        mean(online.flatMap((n) => (n.memory === null ? [] : [n.memory]))),
        unit,
        precision,
      )
    }
    const read = await Promise.all(online.map((n) => readOwn(n.nodeId, metric)))
    const known = read.flatMap((v) => (v === null ? [] : [v]))
    // The cluster answers the HIGHEST node: the one an operator looks at.
    return finish(known.length === 0 ? null : Math.max(...known), unit, precision)
  }

  const finish = (value: number | null, unit: string, precision: number | null): MetricAnswer =>
    value === null ? failed('no-value') : ok(value, unit, precision)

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

  return { nodeMetric, pipelineMetric }
}
