/**
 * The readers behind `node-metric` and `pipeline` (planning#1399): what each metric maps to in
 * the existing providers, the cluster rule, and that a FAILED read is a reason, never 0 (D393).
 *
 * Disarm: make `finish` answer `ok(0, ...)` for null and the unknown-is-not-zero specs fail.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createClusterMetrics, type ClusterMetricsDeps } from '../cluster-metrics.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const node = (id: string, isOnline: boolean, cpuPercent: number, memoryPercent: number | null) => ({
  id,
  isOnline,
  cpuPercent,
  memoryPercent,
})

interface World {
  readonly topology: ReturnType<typeof node>[]
  readonly own: Record<
    string,
    { load: number | null; temperature?: number; diskPercent?: number } | 'throws'
  >
  readonly global: {
    totalAgents: number
    onlineAgents: number
    activeCameras: number
    queueDepth: number
    avgInferenceTimeMs: number
  }
  readonly cams: Record<number, { actualFps: number; droppedFrames: number } | 'throws'>
}

function make(w: World) {
  const deps: Parameters<typeof createClusterMetrics>[0] = {
    nodes: () => ({ topology: async () => w.topology }),
    metricsOf: (nodeId: string) => {
      const own = w.own[nodeId]
      if (own === undefined) return null
      return {
        getCached: async () =>
          own === 'throws'
            ? Promise.reject(new Error('down'))
            : own.load === null
              ? null
              : { cpu: { loadAvg: [own.load, 0, 0] } },
        getCurrent: async () => {
          if (own === 'throws') throw new Error('down')
          return {
            cpuPercent: 0,
            memoryPercent: null,
            memoryUsedMB: null,
            memoryTotalMB: 1,
            temperature: own.temperature,
            diskPercent: own.diskPercent,
          }
        },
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
        if (c === 'throws' || c === undefined) throw new Error('gone')
        return c
      },
    }),
    logger,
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

describe('pipeline', () => {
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
