/**
 * `getUnhealthyDevices` (planning#1392): the typed reasons a device is unhealthy. Each rule has a case
 * that fails without it: a disabled device is skipped, a function an operator switched off is never
 * a fault (the digest's detection findings included), a camera whose stage could not be read is
 * `unknown` and not healthy, an unreadable source is `null` with a reason, and both lists are cut with
 * the cut counted.
 */
import { describe, expect, it } from 'vitest'
import type { HealthDigest, HealthFinding } from '@dominevo/types'
import { UNHEALTHY_DEVICES_LIMIT } from '@dominevo/types'
import {
  cameraStatusReasons,
  unhealthyDevices,
  type UnhealthyDevicesPorts,
  type UnhealthyStatus,
} from '../unhealthy-devices.js'

function status(deviceId: number, over: Partial<UnhealthyStatus> = {}): UnhealthyStatus {
  return {
    deviceId,
    assignment: {
      detectionNodeId: 'hub',
      decoderNodeId: 'hub',
      audioNodeId: null,
      sourceNodeId: 'hub',
      pinned: { detection: false, decoder: false, audio: false },
      reasons: {},
    },
    detection: null,
    recording: null,
    switchedOff: [],
    degraded: [],
    ...over,
  }
}

function digestWith(findings: HealthFinding[]): HealthDigest {
  return {
    generatedAt: 5_000,
    tickMs: 3,
    camerasSeen: 2,
    findings,
    cameraSignals: [],
    nodes: [],
    sources: [],
    notCovered: [],
  }
}

const frames = (deviceId: number): HealthFinding => ({
  id: `frames-shed:${deviceId}`,
  kind: 'frames-shed',
  severity: 'warning',
  subject: { type: 'camera', deviceId },
  what: 'Frames are being shed.',
  evidence: { dropped: 40 },
  action: 'Lower the fps.',
})

function ports(over: Partial<UnhealthyDevicesPorts> = {}): UnhealthyDevicesPorts {
  return {
    listDevices: async () => [
      { id: 1, name: 'Front', online: true },
      { id: 2, name: 'Back', online: false },
      { id: 3, name: 'Off', online: false, disabled: true },
    ],
    readStatuses: async () => [status(1)],
    latestDigest: () => null,
    ...over,
  }
}

describe('cameraStatusReasons', () => {
  it('names provisioning failure, unassigned detection and idle continuous recording', () => {
    const reasons = cameraStatusReasons(
      status(1, {
        assignment: { ...status(1).assignment, detectionNodeId: null },
        detection: {
          nodeId: 'hub',
          engine: { backend: 'onnx', device: 'cpu' },
          phase: 'idle',
          configuredFps: 5,
          actualFps: 0,
          queueDepth: 0,
          avgInferenceMs: 0,
          provisioning: { state: 'failed', error: 'model missing' },
        } as UnhealthyStatus['detection'],
        recording: {
          mode: 'continuous',
          active: false,
          storageBytes: 0,
        } as UnhealthyStatus['recording'],
      }),
    ).map((r) => r.code)
    expect(reasons).toEqual([
      'detection-provisioning-failed',
      'detection-not-assigned',
      'recording-inactive',
    ])
  })

  it('a function an operator switched off is never a fault (D62)', () => {
    const reasons = cameraStatusReasons(
      status(1, {
        assignment: { ...status(1).assignment, detectionNodeId: null },
        recording: {
          mode: 'continuous',
          active: false,
          storageBytes: 0,
        } as UnhealthyStatus['recording'],
        switchedOff: ['object-detection', 'recording'],
      }),
    )
    expect(reasons).toEqual([])
  })

  it('an armed on-motion camera is idle by design, and an unread stage supports no conclusion', () => {
    const armed = status(1, {
      assignment: {
        ...status(1).assignment,
        detectionNodeId: null,
        reasons: { detection: 'armed:on-motion' },
      },
    })
    expect(cameraStatusReasons(armed)).toEqual([])
    const unread = status(1, {
      assignment: { ...status(1).assignment, detectionNodeId: null },
      degraded: [{ stage: 'detection', reason: 'timeout', elapsedMs: 900 }],
    })
    expect(cameraStatusReasons(unread)).toEqual([])
  })
})

describe('unhealthyDevices', () => {
  it('lists an offline device, skips a disabled one and counts only enabled devices', async () => {
    const out = await unhealthyDevices(ports())
    expect(out.checked).toBe(2)
    expect(out.unhealthy).toEqual([
      { deviceId: 2, name: 'Back', reasons: [{ code: 'offline', detail: expect.any(String) }] },
    ])
  })

  it('a camera whose stage could not be read is unknown, with the stage and the reason', async () => {
    const out = await unhealthyDevices(
      ports({
        readStatuses: async () => [
          status(1, { degraded: [{ stage: 'recording', reason: 'timeout', elapsedMs: 900 }] }),
        ],
      }),
    )
    // Device 1 is not listed unhealthy (an unread stage is not a fault); only the offline device 2 is.
    expect(out.unhealthy?.map((d) => d.deviceId)).toEqual([2])
    expect(out.unknown).toEqual([
      { deviceId: 1, name: 'Front', stages: [{ stage: 'recording', reason: 'timeout' }] },
    ])
  })

  it('adds the digest camera findings, and drops a detection finding when detection is switched off', async () => {
    const digest = digestWith([frames(1)])
    const listed = await unhealthyDevices(ports({ latestDigest: () => digest }))
    expect(listed.unhealthy?.[0]).toMatchObject({
      deviceId: 1,
      reasons: [{ code: 'frames-shed', severity: 'warning' }],
    })
    expect(listed.digestAt).toBe(5_000)
    const off = await unhealthyDevices(
      ports({
        latestDigest: () => digest,
        readStatuses: async () => [status(1, { switchedOff: ['object-detection'] })],
      }),
    )
    expect(off.unhealthy?.map((d) => d.deviceId)).toEqual([2])
  })

  it('does not stack a stale digest finding on a device that is offline', async () => {
    const out = await unhealthyDevices(ports({ latestDigest: () => digestWith([frames(2)]) }))
    expect(out.unhealthy?.find((d) => d.deviceId === 2)?.reasons.map((r) => r.code)).toEqual([
      'offline',
    ])
  })

  it('an unreadable device list is null with a reason, never "all healthy"', async () => {
    const out = await unhealthyDevices(
      ports({
        listDevices: async () => {
          throw new Error('registry down')
        },
      }),
    )
    expect(out.unhealthy).toBeNull()
    expect(out.checked).toBeNull()
    expect(out.unavailable['devices']).toBe('registry down')
  })

  it('unreadable statuses are named, and the status reasons are not claimed absent', async () => {
    const out = await unhealthyDevices(
      ports({
        readStatuses: async () => {
          throw new Error('orchestrator busy')
        },
      }),
    )
    expect(out.unavailable['cameraStatuses']).toBe('orchestrator busy')
    expect(out.unhealthy?.map((d) => d.deviceId)).toEqual([2])
  })

  it('cuts both lists at the limit and counts what it left out', async () => {
    const total = UNHEALTHY_DEVICES_LIMIT + 7
    const ids = Array.from({ length: total }, (_, i) => i + 1)
    const out = await unhealthyDevices(
      ports({
        listDevices: async () => ids.map((id) => ({ id, name: `c${id}`, online: false })),
        readStatuses: async () => [],
      }),
    )
    expect(out.unhealthy).toHaveLength(UNHEALTHY_DEVICES_LIMIT)
    expect(out.truncated).toBe(7)
    const many = await unhealthyDevices(
      ports({
        listDevices: async () => ids.map((id) => ({ id, name: `c${id}`, online: true })),
        readStatuses: async () =>
          ids.map((id) =>
            status(id, { degraded: [{ stage: 'switches', reason: 'error', elapsedMs: 1 }] }),
          ),
      }),
    )
    expect(many.unknown).toHaveLength(UNHEALTHY_DEVICES_LIMIT)
    expect(many.unknownTruncated).toBe(7)
  })
})
