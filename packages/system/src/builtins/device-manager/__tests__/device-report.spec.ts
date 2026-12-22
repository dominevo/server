/**
 * `getDeviceReport` (planning#1392): one device and why it is or is not doing its job. Each rule has a
 * case that fails without it: a switched-off function is named off (D62), a disabled device is `device`,
 * a stage the status could not read is unknown and an empty switch list is not claimed from a cut read,
 * an unread part is `null` with a reason, the bindings are cut with the cut counted, freshness is the
 * age of the newest and oldest capability read.
 */
import { describe, expect, it } from 'vitest'
import { DEVICE_REPORT_BINDING_LIMIT, DEVICE_REPORT_EVENT_LIMIT, DeviceType } from '@dominevo/types'
import { deviceReport, runtimeFreshness, type DeviceReportPorts } from '../device-report.js'

const NOW = 1_800_000_000_000

type Status = Awaited<ReturnType<DeviceReportPorts['getCameraStatus']>>

function status(over: Partial<Status> = {}): Status {
  return {
    assignment: {
      detectionNodeId: 'hub',
      decoderNodeId: 'agent-1',
      audioNodeId: null,
      sourceNodeId: 'hub',
      pinned: { detection: false, decoder: false, audio: false },
      reasons: {},
    },
    broker: null,
    detection: null,
    recording: null,
    switchedOff: [],
    degraded: [],
    ...over,
  }
}

function ports(over: Partial<DeviceReportPorts> = {}): DeviceReportPorts {
  return {
    getDevice: async () => ({
      name: 'Front',
      type: DeviceType.Camera,
      addonId: 'cam-addon',
      location: 'Yard',
      online: true,
      disabled: false,
      isCamera: true,
    }),
    getBindings: async () => ({
      entries: [
        { capName: 'streaming', providerNodeId: 'hub' },
        { capName: 'streaming', providerNodeId: 'agent-1' },
        { capName: 'ptz', providerNodeId: 'hub' },
      ],
    }),
    getStatusAggregate: async () => ({
      'device-status': { lastFetchedAt: NOW - 1000, lastChangedAt: NOW - 60_000 },
      battery: { lastFetchedAt: NOW - 5000 },
      weird: 'not an object',
    }),
    getCameraStatus: async () => status(),
    getObjectEvents: async () => [
      { id: 1, timestamp: NOW - 10, className: 'person', trackId: 't1' },
    ],
    ...over,
  }
}

describe('deviceReport', () => {
  it('reports the device, its bindings, nodes, freshness and recent events', async () => {
    const out = await deviceReport(ports(), { deviceId: 9 }, NOW)
    expect(out.found).toBe(true)
    expect(out.device).toMatchObject({ name: 'Front', online: true, disabled: false })
    expect(out.bindings).toEqual({ count: 2, caps: ['streaming', 'ptz'], truncated: 0 })
    expect(out.nodes).toEqual(['hub', 'agent-1'])
    expect(out.runtimeState).toEqual({
      newestFetchAgeMs: 1000,
      oldestFetchAgeMs: 5000,
      statusChangedAgeMs: 60_000,
    })
    expect(out.pipeline?.detectionNodeId).toBe('hub')
    expect(out.recentEvents).toEqual([
      { id: 1, timestamp: NOW - 10, className: 'person', trackId: 't1' },
    ])
    expect(out.unavailable).toEqual({})
  })

  it('a function an operator switched off is named off, not broken (D62)', async () => {
    const out = await deviceReport(
      ports({ getCameraStatus: async () => status({ switchedOff: ['object-detection'] }) }),
      { deviceId: 9 },
      NOW,
    )
    expect(out.switchedOff).toEqual(['object-detection'])
    expect(out.whyOff).toEqual([
      { function: 'object-detection', reason: 'switched off by an operator (not a fault)' },
    ])
  })

  it('a disabled device says so as `device`', async () => {
    const out = await deviceReport(
      ports({
        getDevice: async () => ({
          name: 'Front',
          type: DeviceType.Camera,
          addonId: 'a',
          location: null,
          online: false,
          disabled: true,
          isCamera: false,
        }),
      }),
      { deviceId: 9 },
      NOW,
    )
    expect(out.whyOff).toEqual([
      { function: 'device', reason: 'the device is disabled by an operator' },
    ])
    expect(out.pipeline).toBeNull()
  })

  it('a cut switch read is null, not "nothing is off", and the unread stages are named', async () => {
    const out = await deviceReport(
      ports({
        getCameraStatus: async () =>
          status({ degraded: [{ stage: 'switches', reason: 'timeout', elapsedMs: 800 }] }),
      }),
      { deviceId: 9 },
      NOW,
    )
    expect(out.switchedOff).toBeNull()
    expect(out.unknownStages).toEqual([{ stage: 'switches', reason: 'timeout' }])
  })

  it('an answered "no such device" is found false; an unanswered one is found null with a reason', async () => {
    const gone = await deviceReport(ports({ getDevice: async () => null }), { deviceId: 9 }, NOW)
    expect(gone.found).toBe(false)
    const failed = await deviceReport(
      ports({
        getDevice: async () => {
          throw new Error('registry down')
        },
      }),
      { deviceId: 9 },
      NOW,
    )
    expect(failed.found).toBeNull()
    expect(failed.device).toBeNull()
    expect(failed.unavailable['device']).toBe('registry down')
  })

  it('each unreadable part is null with its own reason', async () => {
    const fail = (m: string) => async (): Promise<never> => {
      throw new Error(m)
    }
    const out = await deviceReport(
      ports({
        getBindings: fail('bindings down'),
        getStatusAggregate: fail('aggregate down'),
        getCameraStatus: fail('status down'),
        getObjectEvents: fail('events down'),
      }),
      { deviceId: 9 },
      NOW,
    )
    expect(out).toMatchObject({
      bindings: null,
      nodes: null,
      runtimeState: null,
      pipeline: null,
      switchedOff: null,
      recentEvents: null,
    })
    expect(out.unavailable).toEqual({
      bindings: 'bindings down',
      runtimeState: 'aggregate down',
      cameraStatus: 'status down',
      recentEvents: 'events down',
    })
  })

  it('cuts the bound capabilities and counts the cut, and asks for a bounded number of events', async () => {
    const asked: number[] = []
    const many = Array.from({ length: DEVICE_REPORT_BINDING_LIMIT + 3 }, (_, i) => ({
      capName: `cap-${i}`,
      providerNodeId: 'hub',
    }))
    const out = await deviceReport(
      ports({
        getBindings: async () => ({ entries: many }),
        getObjectEvents: async (_id, limit) => {
          asked.push(limit)
          return []
        },
      }),
      { deviceId: 9 },
      NOW,
    )
    expect(out.bindings?.caps).toHaveLength(DEVICE_REPORT_BINDING_LIMIT)
    expect(out.bindings?.truncated).toBe(3)
    expect(asked).toEqual([DEVICE_REPORT_EVENT_LIMIT])
  })
})

describe('runtimeFreshness', () => {
  it('is null when no capability reports a fetch time', () => {
    expect(runtimeFreshness({ a: {}, b: 3 }, NOW)).toEqual({
      newestFetchAgeMs: null,
      oldestFetchAgeMs: null,
      statusChangedAgeMs: null,
    })
  })
})
