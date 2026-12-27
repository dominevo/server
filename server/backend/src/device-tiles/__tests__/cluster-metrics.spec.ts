/**
 * The readers behind `node-metric` and `pipeline` (planning#1399): what each metric maps to in
 * the existing providers, the cluster rule, and that a FAILED read is a reason, never 0 (D393).
 *
 * Disarm: count an unknown figure as 0 and the unknown-is-not-zero specs fail; ask a node without
 * `heldRead` and the slow-node ones do.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createClusterMetrics } from '../cluster-metrics.js'
import { heldRead } from '../health/held-read.js'
import type { SharedReadClock } from '../shared-read.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const node = (
  id: string,
  isOnline: boolean,
  cpuPercent: number | null,
  memoryPercent: number | null,
) => ({
  id,
  isOnline,
  cpuPercent,
  memoryPercent,
})

interface World {
  readonly topology: ReturnType<typeof node>[]
  readonly own: Record<
    string,
    { load: number | null; temperature?: number; diskPercent?: number | null } | 'throws' | 'hangs'
  >
  readonly global: {
    totalAgents: number
    onlineAgents: number
    activeCameras: number
    queueDepth: number
    avgInferenceTimeMs: number
  }
  readonly cams: Record<number, { actualFps: number; droppedFrames: number } | 'throws' | 'hangs'>
}

/** Time stands still, and a wait runs out at once, the shorter ones first. */
const clock: SharedReadClock = {
  now: () => 1_000,
  after: (ms, run) => {
    const timer = setTimeout(run, ms / 100)
    return () => clearTimeout(timer)
  },
}

function make(
  w: World,
  seen: string[] = [],
  over: Partial<Parameters<typeof createClusterMetrics>[0]> = {},
) {
  const deps: Parameters<typeof createClusterMetrics>[0] = {
    directory: heldRead(
      'nodes',
      async () => {
        seen.push('nodes')
        return {
          nodes: w.topology.map(({ id, isOnline }) => ({
            id,
            name: id,
            isHub: id === 'hub',
            isOnline,
          })),
          complete: true,
        }
      },
      { clock, logger },
    ),
    figuresOf: (nodeId) => {
      const own = w.own[nodeId]
      const row = w.topology.find(({ id }) => id === nodeId)
      return {
        cpuPercent: row?.cpuPercent ?? null,
        memoryPercent: row?.memoryPercent ?? null,
        celsius: (typeof own === 'object' ? own.temperature : null) ?? null,
      }
    },
    metricsOf: (nodeId: string) => {
      const own = w.own[nodeId]
      const answer = async () => {
        seen.push(nodeId)
        if (own === 'hangs') return new Promise<never>(() => undefined)
        if (own === undefined || own === 'throws') throw new Error('down')
        return own
      }
      return {
        getCached: async () => {
          const { load } = await answer()
          return load === null ? null : { cpu: { loadAvg: [load, 0, 0] } }
        },
        getCurrent: async () => ({ diskPercent: (await answer()).diskPercent }),
      }
    },
    orchestrator: () => ({
      getGlobalMetrics: async () => ({
        ...w.global,
        totalCameras: 0,
        attachedCameras: 0,
      }),
      getPipelineAssignments: async () =>
        Object.keys(w.cams).map((id) => ({ deviceId: Number(id) })),
      getCameraMetrics: async ({ deviceId }: { deviceId: number }) => {
        const c = w.cams[deviceId]
        if (c === 'hangs') return new Promise<never>(() => undefined)
        if (c === 'throws' || c === undefined) throw new Error('gone')
        return c
      },
    }),
    clock,
    logger,
    ...over,
  }
  // The fakes carry only the fields the reader reads.
  return createClusterMetrics(deps)
}

const WORLD: World = {
  topology: [node('hub', true, 30, 50), node('a1', true, 10, null), node('off', false, 99, 99)],
  own: {
    hub: { load: 1.5, temperature: 61, diskPercent: 40 },
    a1: { load: 0.5, temperature: 50, diskPercent: 80 },
  },
  global: {
    totalAgents: 3,
    onlineAgents: 2,
    activeCameras: 4,
    queueDepth: 5,
    avgInferenceTimeMs: 22,
  },
  cams: {
    1: { actualFps: 10, droppedFrames: 2 },
    2: { actualFps: 5.5, droppedFrames: 1 },
  },
}

describe('node-metric', () => {
  it('cluster cpu is the mean of the ONLINE nodes; memory skips a node that reported none', async () => {
    const r = make(WORLD)
    expect(await r.nodeMetric(undefined, 'cpu')).toMatchObject({
      status: 'ok',
      value: 20,
      unit: '%',
    })
    expect(await r.nodeMetric(undefined, 'memory')).toMatchObject({
      status: 'ok',
      value: 50,
    })
  })

  it('one node answers its own figures; nodes-online counts online nodes', async () => {
    const r = make(WORLD)
    expect(await r.nodeMetric('hub', 'cpu')).toMatchObject({ value: 30 })
    expect(await r.nodeMetric('hub', 'load')).toMatchObject({
      value: 1.5,
      precision: 2,
    })
    expect(await r.nodeMetric(undefined, 'nodes-online')).toMatchObject({
      value: 2,
    })
    expect(await r.nodeMetric('off', 'nodes-online')).toMatchObject({
      value: 0,
    })
  })

  it('the cluster answers the highest node for disk and temperature', async () => {
    const r = make(WORLD)
    expect(await r.nodeMetric(undefined, 'disk')).toMatchObject({ value: 80 })
    expect(await r.nodeMetric(undefined, 'temperature')).toMatchObject({
      value: 61,
      unit: '°C',
    })
  })

  it('unknown is a reason, never 0', async () => {
    const r = make({ ...WORLD, own: { hub: 'throws', a1: { load: null } } })
    expect(await r.nodeMetric(undefined, 'temperature')).toEqual({
      status: 'failed',
      reason: 'no-value',
    })
    expect(await r.nodeMetric('hub', 'load')).toEqual({
      status: 'failed',
      reason: 'no-value',
    })
    expect(await r.nodeMetric('nope', 'cpu')).toEqual({
      status: 'failed',
      reason: 'no-value',
    })
    expect(await r.nodeMetric('off', 'cpu')).toEqual({
      status: 'failed',
      reason: 'no-value',
    })
    expect(await r.nodeMetric(undefined, 'bogus')).toEqual({
      status: 'failed',
      reason: 'no-binding',
    })
  })
})

describe('a node that is slow or did not measure', () => {
  it('a processor that was not measured stays out of the average', async () => {
    const r = make({
      ...WORLD,
      topology: [node('hub', true, 30, 50), node('a1', true, null, null)],
    })
    expect(await r.nodeMetric(undefined, 'cpu')).toMatchObject({ value: 30 })
    expect(await r.nodeMetric('a1', 'cpu')).toEqual({ status: 'failed', reason: 'no-value' })
  })

  it('a node that hangs is only its own gap: the others answer', async () => {
    const r = make({ ...WORLD, own: { ...WORLD.own, a1: 'hangs' } })
    expect(await r.nodeMetric(undefined, 'load')).toMatchObject({ status: 'ok', value: 1.5 })
    expect(await r.nodeMetric('a1', 'load')).toEqual({ status: 'failed', reason: 'no-value' })
  })

  it('a node list that never comes answers read-failed in time', async () => {
    const r = make(WORLD, [], { directory: () => new Promise<never>(() => undefined) })
    expect(await r.nodeMetric(undefined, 'load')).toEqual({
      status: 'failed',
      reason: 'read-failed',
    })
  })

  it('the items of a request share one node list, and one call per node and figure', async () => {
    const seen: string[] = []
    const r = make(WORLD, seen)
    await Promise.all([
      r.nodeMetric(undefined, 'cpu'),
      r.nodeMetric(undefined, 'nodes-online'),
      r.nodeMetric(undefined, 'disk'),
      r.nodeMetric('hub', 'disk'),
      r.nodeMetric('a1', 'disk'),
    ])
    expect(seen.toSorted()).toEqual(['a1', 'hub', 'nodes'])
  })
})

describe('pipeline', () => {
  it('an orchestrator that hangs answers read-failed in time', async () => {
    const r = make({ ...WORLD, cams: { 1: 'hangs' } })
    expect(await r.pipelineMetric('fps')).toEqual({ status: 'failed', reason: 'read-failed' })
  })

  it('maps queue, latency, active cameras and status from the global metrics', async () => {
    const r = make(WORLD)
    expect(await r.pipelineMetric('queue')).toMatchObject({ value: 5 })
    expect(await r.pipelineMetric('latency')).toMatchObject({
      value: 22,
      unit: 'ms',
    })
    expect(await r.pipelineMetric('active-cameras')).toMatchObject({
      value: 4,
    })
    expect(await r.pipelineMetric('status')).toMatchObject({
      value: 'degraded',
    })
    expect(
      await make({
        ...WORLD,
        global: { ...WORLD.global, onlineAgents: 0 },
      }).pipelineMetric('status'),
    ).toMatchObject({ value: 'offline' })
  })

  it('sums fps and dropped over the assigned cameras when every read answered', async () => {
    const r = make(WORLD)
    expect(await r.pipelineMetric('fps')).toMatchObject({ value: 15.5, unit: 'fps' })
    expect(await r.pipelineMetric('dropped')).toMatchObject({ value: 3 })
  })

  it('one camera failing is read-failed, never a partial sum shown as the total', async () => {
    const r = make({ ...WORLD, cams: { ...WORLD.cams, 3: 'throws' } })
    const failed = { status: 'failed', reason: 'read-failed' }
    expect(await r.pipelineMetric('fps')).toEqual(failed)
    expect(await r.pipelineMetric('dropped')).toEqual(failed)
  })

  it('every camera failing is read-failed, not 0', async () => {
    const r = make({ ...WORLD, cams: { 1: 'throws' } })
    expect(await r.pipelineMetric('fps')).toEqual({
      status: 'failed',
      reason: 'read-failed',
    })
  })
})
