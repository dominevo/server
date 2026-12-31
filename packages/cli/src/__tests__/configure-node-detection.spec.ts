import { describe, expect, it } from 'vitest'
import { type NodeDetectionArgs, nodeDetection } from '../mcp/configure-node-detection.js'
import {
  asProtectedTier,
  dryRunOf,
  type GatedHub,
  gatedHub,
  signedInAs,
  writes,
} from './configure-fixtures.js'

interface Row {
  readonly key: string
  readonly backend: string
  readonly device: string
  readonly available: boolean
  readonly enabled: boolean
  readonly exclusion: string | null
  readonly presence?: string
}

const GPU: Row = {
  key: 'openvino:gpu',
  backend: 'openvino',
  device: 'gpu',
  available: true,
  enabled: true,
  exclusion: null,
}
const NPU: Row = { ...GPU, key: 'openvino:npu', device: 'npu' }
const CPU: Row = {
  key: 'cpu',
  backend: 'cpu',
  device: 'cpu',
  available: true,
  enabled: false,
  exclusion: 'disabled',
}

/** What the hub stores for node `a`: the write replaces the whole map, so all of it must survive. */
const STORED = {
  'openvino:gpu': { enabled: true, weight: 3, steps: { detector: { modelId: 'm-1' } } },
  'edgetpu:usb': { enabled: false, weight: 2, maxSessions: 4 },
}

interface World {
  readonly devices: { [nodeId: string]: unknown }
  readonly detect: { [nodeId: string]: boolean | undefined }
  readonly assignments: unknown
  readonly overrides?: { readonly [path: string]: unknown }
}

const world = (over: Partial<World> = {}): World => ({
  devices: { a: [GPU, NPU, CPU], b: [GPU] },
  detect: {},
  assignments: [
    { deviceId: 1, agentNodeId: 'a', pinned: false },
    { deviceId: 2, agentNodeId: 'a', pinned: true },
    { deviceId: 3, agentNodeId: 'b', pinned: false },
    { deviceId: 4, agentNodeId: 'a', pinned: false },
  ],
  ...over,
})

function hub(w: World): GatedHub {
  const status = (deviceId: number, device: string, switchedOff: string[] = []) => ({
    deviceId,
    detection: {
      nodeId: 'a',
      engine: { backend: 'openvino', device },
      phase: 'active',
      configuredFps: 5,
      actualFps: 5,
      avgInferenceMs: 9,
    },
    switchedOff,
  })
  return gatedHub({
    'pipelineOrchestrator.getAgentLoad': () =>
      Object.keys(w.devices).map((nodeId) => ({ nodeId, online: true })),
    'pipelineOrchestrator.listAgentSettings': () => [
      { nodeId: 'a', settings: { detect: w.detect['a'], inferenceDevices: STORED } },
      { nodeId: 'b', settings: { detect: w.detect['b'] } },
    ],
    'pipelineOrchestrator.getNodeInferenceDevices': ({ nodeId }: { nodeId: string }) => {
      const devices = w.devices[nodeId]
      if (devices instanceof Error) throw devices
      return devices === null
        ? { nodeId, reachable: false, devices: [] }
        : { nodeId, reachable: true, devices }
    },
    'pipelineOrchestrator.getPipelineAssignments': () => w.assignments,
    'pipelineOrchestrator.getCameraStatuses': [
      status(1, 'gpu'),
      status(2, 'npu'),
      status(3, 'gpu'),
      status(4, 'gpu', ['object-detection']),
    ],
    'deviceManager.listAll': [1, 2, 3, 4].map((id) => ({ id, name: `Cam ${id}` })),
    'pipelineOrchestrator.setAgentInferenceDevices': { success: true },
    'pipelineOrchestrator.setAgentCapabilities': { success: true },
    ...w.overrides,
  })
}

const preview = async (h: GatedHub, args: NodeDetectionArgs) =>
  dryRunOf(await nodeDetection(h.ctx, args, undefined))

describe('configure_node_detection', () => {
  it('without a change reads the node and writes nothing', async () => {
    const h = hub(world())
    const out = await nodeDetection(h.ctx, { nodeId: 'a' }, undefined)
    expect(out).toMatchObject({ status: 'ok', node: 'a', state: { detectionRole: 'on' } })
    expect(JSON.stringify(out)).toContain('openvino:npu')
    expect(writes(h.calls)).toEqual([])
  })

  it('previews before and after and names the camera that moves, then keeps every other stored entry', async () => {
    const h = hub(world())
    const args = { nodeId: 'a', devices: { 'openvino:gpu': false } }
    const dry = await preview(h, args)
    expect(dry.describe).toMatchObject({
      changes: ['openvino:gpu: on -> off'],
      cameras: { loseDetection: [], move: [{ deviceId: 1, name: 'Cam 1' }] },
    })
    expect(writes(h.calls)).toEqual([])
    const done = await nodeDetection(h.ctx, args, dry.token)
    expect(done.status).toBe('executed')
    expect(writes(h.calls)).toEqual([
      {
        method: 'POST',
        path: 'pipelineOrchestrator.setAgentInferenceDevices',
        input: {
          agentNodeId: 'a',
          inferenceDevices: {
            'openvino:gpu': { enabled: false, weight: 3, steps: { detector: { modelId: 'm-1' } } },
            'edgetpu:usb': { enabled: false, weight: 2, maxSessions: 4 },
          },
        },
      },
    ])
  })

  it('role off: a pinned camera loses detection, the others move, one already switched off is not named', async () => {
    const h = hub(world())
    const args = { nodeId: 'a', detect: false }
    const dry = await preview(h, args)
    expect(dry.describe).toMatchObject({
      changes: ['detection role: on -> off'],
      cameras: {
        loseDetection: [{ deviceId: 2, name: 'Cam 2' }],
        move: [{ deviceId: 1, name: 'Cam 1' }],
      },
    })
    expect(JSON.stringify(dry.describe)).not.toContain('Cam 4')
    await nodeDetection(h.ctx, args, dry.token)
    expect(writes(h.calls)).toEqual([
      {
        method: 'POST',
        path: 'pipelineOrchestrator.setAgentCapabilities',
        input: { agentNodeId: 'a', detect: false },
      },
    ])
  })

  it('refuses to leave the cluster with no detecting device unless asked for', async () => {
    const w = world({ detect: { b: false } })
    const h = hub(w)
    const refused = await preview(h, { nodeId: 'a', detect: false })
    expect(refused.token).toBeUndefined()
    expect(JSON.stringify(refused.describe)).toContain('allowNoDetection')
    const asked = await preview(h, { nodeId: 'a', detect: false, allowNoDetection: true })
    expect(asked.token).toBeDefined()
    expect(JSON.stringify(asked.describe)).toContain('NO detecting device')
    expect(asked.describe).toMatchObject({
      cameras: { loseDetection: [{ deviceId: 1 }, { deviceId: 2 }], move: [] },
    })
  })

  it('another node that did not answer is not counted as detecting, and is named', async () => {
    const h = hub(world({ devices: { a: [GPU], b: null } }))
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:gpu': false } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toMatch(/could not be read: b/)
  })

  it('a device switched on in the same call does not count as detecting before it is seen to', async () => {
    const off: Row = { ...NPU, enabled: false, exclusion: 'disabled' }
    const h = hub(world({ devices: { a: [GPU, off] } }))
    const dry = await preview(h, {
      nodeId: 'a',
      devices: { 'openvino:gpu': false, 'openvino:npu': true },
    })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('first')
  })

  it('the CPU held back by an accelerator detects once that accelerator is off', async () => {
    const cpu: Row = { ...CPU, enabled: true, exclusion: 'accelerator-preferred' }
    const h = hub(world({ devices: { a: [GPU, cpu] } }))
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:gpu': false } })
    expect(dry.token).toBeDefined()
    expect(dry.describe).toMatchObject({ cameras: { loseDetection: [] } })
  })

  it.each([
    ['pipelineOrchestrator.listAgentSettings'],
    ['pipelineOrchestrator.getAgentLoad'],
    ['pipelineOrchestrator.getPipelineAssignments'],
    ['pipelineOrchestrator.getCameraStatuses'],
    ['deviceManager.listAll'],
  ])('a failed read of %s is said and nothing is applied', async (path) => {
    const h = hub(world({ overrides: { [path]: new Error('timed out') } }))
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:gpu': false } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('timed out')
  })

  it('a node whose devices did not answer is unknown, never a node with none', async () => {
    const h = hub(world({ devices: { a: null, b: [GPU] } }))
    const dry = await preview(h, { nodeId: 'a', detect: false })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('did not answer')
  })

  it('refuses an unknown node, an unknown device and a change that changes nothing', async () => {
    const h = hub(world())
    const says = async (args: NodeDetectionArgs) => {
      const dry = await preview(h, args)
      expect(dry.token).toBeUndefined()
      return JSON.stringify(dry.describe)
    }
    expect(await says({ nodeId: 'zz', detect: false })).toMatch(/no such node.*a, b/)
    expect(await says({ nodeId: 'a', devices: { nope: true } })).toContain('openvino:gpu')
    expect(await says({ nodeId: 'a', detect: true })).toContain('nothing to change')
  })

  it('refuses to switch off a device another step is sent to', async () => {
    const h = hub(
      world({
        overrides: {
          'pipelineOrchestrator.listAgentSettings': [
            {
              nodeId: 'a',
              settings: {
                inferenceDevices: {
                  'openvino:gpu': {
                    enabled: true,
                    steps: { faces: { jumpDeviceKey: 'openvino:npu' } },
                  },
                },
              },
            },
          ],
        },
      }),
    )
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:npu': false } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('faces')
  })

  it('a device that moved between preview and confirmation is noticed', async () => {
    const w = world()
    const h = hub(w)
    const args = { nodeId: 'a', devices: { 'openvino:gpu': false } }
    const dry = await preview(h, args)
    w.devices['a'] = [GPU, { ...NPU, enabled: false, exclusion: 'disabled' }, CPU]
    const out = await nodeDetection(h.ctx, args, dry.token)
    expect(out.status).toBe('refused')
    expect(writes(h.calls)).toEqual([])
  })

  it('a token does not apply another change', async () => {
    const h = hub(world())
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:gpu': false } })
    const out = await nodeDetection(
      h.ctx,
      { nodeId: 'a', devices: { 'openvino:npu': false } },
      dry.token,
    )
    expect(out.status).toBe('refused')
    expect(writes(h.calls)).toEqual([])
  })

  it('says which part was applied when the second write fails', async () => {
    const h = hub(
      world({
        overrides: { 'pipelineOrchestrator.setAgentCapabilities': new Error('store busy') },
      }),
    )
    const args = { nodeId: 'a', detect: false, devices: { 'openvino:gpu': false } }
    const dry = await preview(h, args)
    await expect(nodeDetection(h.ctx, args, dry.token)).rejects.toThrow(
      /store busy.*already applied: inference devices/,
    )
  })

  const DOWN: Row = { ...GPU, available: false, exclusion: 'unavailable' }
  const UNREPORTED: Row = { ...DOWN, presence: 'absent' }

  it.each<[string, Row[], Partial<NodeDetectionArgs>]>([
    [
      'a device that is on but not usable, switched off',
      [DOWN],
      { devices: { 'openvino:gpu': false } },
    ],
    ['a device that is on but not usable, with the role switched off', [DOWN], { detect: false }],
    [
      'a device the probe does not report, switched off',
      [UNREPORTED],
      {
        devices: { 'openvino:gpu': false },
      },
    ],
    [
      'a node that runs on its CPU fallback, with the role switched off',
      [CPU],
      {
        detect: false,
      },
    ],
  ])('%s counts as a node that may detect', async (_name, devices, change) => {
    const h = hub(world({ devices: { a: devices, b: [GPU] }, detect: { b: false } }))
    const args = { nodeId: 'a', ...change }
    const dry = await preview(h, args)
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('allowNoDetection')
    expect((await preview(h, { ...args, allowNoDetection: true })).token).toBeDefined()
  })

  it('an empty device list with the role on counts as a node that may detect', async () => {
    const h = hub(
      world({
        devices: { a: [] },
        assignments: [{ deviceId: 1, agentNodeId: 'a', pinned: false }],
        overrides: {
          'pipelineOrchestrator.listAgentSettings': [{ nodeId: 'a', settings: {} }],
        },
      }),
    )
    const args = { nodeId: 'a', detect: false }
    const refused = await preview(h, args)
    expect(refused.token).toBeUndefined()
    expect(JSON.stringify(refused.describe)).toContain('allowNoDetection')
    const asked = await preview(h, { ...args, allowNoDetection: true })
    expect(JSON.stringify(asked.describe)).toContain('NO detecting device')
    expect(asked.describe).toMatchObject({ cameras: { loseDetection: [{ deviceId: 1 }] } })
  })

  it('a failed read is reported with the credential in its message redacted', async () => {
    const h = hub(
      world({
        overrides: {
          'pipelineOrchestrator.getAgentLoad': new Error(
            'cannot reach https://bob:s3cretpw@example.com/x',
          ),
        },
      }),
    )
    for (const args of [{ nodeId: 'a' }, { nodeId: 'a', detect: false }]) {
      const out = JSON.stringify(await nodeDetection(h.ctx, args, undefined))
      expect(out).toContain('example.com')
      expect(out).not.toContain('s3cretpw')
    }
  })

  it('reads the other nodes whenever a device goes off', async () => {
    const h = hub(world({ devices: { a: [DOWN], b: [GPU] } }))
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:gpu': false } })
    expect(dry.token).toBeDefined()
    expect(h.calls).toContainEqual(
      expect.objectContaining({
        path: 'pipelineOrchestrator.getNodeInferenceDevices',
        input: { nodeId: 'b' },
      }),
    )
  })

  it('a device that is not on the node any more is not switched on', async () => {
    const gone: Row = { ...UNREPORTED, key: 'openvino:npu', device: 'npu', enabled: false }
    const h = hub(world({ devices: { a: [GPU, gone] } }))
    const dry = await preview(h, { nodeId: 'a', devices: { 'openvino:npu': true } })
    expect(dry.token).toBeUndefined()
    expect(JSON.stringify(dry.describe)).toContain('not on the node any more')
  })

  it('a confirmation works only on the hub that was previewed', async () => {
    const h = hub(world())
    const args = { nodeId: 'a', devices: { 'openvino:gpu': false } }
    const { token } = await preview(h, args)
    const elsewhere = await signedInAs(h.ctx, { server: 'https://other.example.test' })
    expect(await nodeDetection(elsewhere, args, token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a camera that would now move to another node asks for a new preview', async () => {
    const w = { ...world(), assignments: [{ deviceId: 1, agentNodeId: 'a', pinned: false }] }
    const h = hub(w)
    const args = { nodeId: 'a', detect: false }
    const dry = await preview(h, args)
    w.assignments = [...w.assignments, { deviceId: 3, agentNodeId: 'a', pinned: false }]
    expect(await nodeDetection(h.ctx, args, dry.token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a change that lands between the last check and the write is not overwritten', async () => {
    let reads = 0
    const one = { deviceId: 1, agentNodeId: 'a', pinned: false }
    const h = hub(
      world({
        overrides: {
          // Preview, check at the confirmation, then the read the write is built on.
          'pipelineOrchestrator.getPipelineAssignments': () =>
            ++reads < 3 ? [one] : [one, { ...one, deviceId: 3 }],
        },
      }),
    )
    const args = { nodeId: 'a', detect: false }
    const dry = await preview(h, args)
    expect(await nodeDetection(h.ctx, args, dry.token)).toMatchObject({ status: 'refused' })
    expect(writes(h.calls)).toEqual([])
  })

  it('a first write that timed out is not confirmed, and the role is named as not attempted', async () => {
    const h = hub(
      world({
        overrides: {
          'pipelineOrchestrator.setAgentInferenceDevices': new Error(
            'hub request timed out after 60000ms',
          ),
        },
      }),
    )
    const args = { nodeId: 'a', detect: false, devices: { 'openvino:gpu': false } }
    const dry = await preview(h, args)
    await expect(nodeDetection(h.ctx, args, dry.token)).rejects.toThrow(
      /inference devices: not confirmed, read it again.*not attempted: detection role/,
    )
  })

  it('a login that is not an administrator is refused before any read', async () => {
    const h = hub(world())
    const ctx = await asProtectedTier(h.ctx)
    for (const args of [{ nodeId: 'a' }, { nodeId: 'a', detect: false }]) {
      const out = await nodeDetection(ctx, args, undefined)
      expect(out).toMatchObject({ status: 'refused' })
      expect(JSON.stringify(out)).toContain('administrator')
    }
    expect(h.calls).toEqual([])
  })
})
