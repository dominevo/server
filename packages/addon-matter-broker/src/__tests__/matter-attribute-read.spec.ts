import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger, MeshPageNetwork } from '@dominevo/types'
import type {
  MatterAttributeReport,
  MatterNodeSnapshot,
  MatterReadRequest,
} from '../matter-controller.js'
import {
  MatterAttributeReadInputSchema,
  buildMatterAttributeReadHandlers,
  matterActions,
  matterDiagnosticActions,
  type MatterAttributeReadDeps,
} from '../matter-attribute-read.js'

const BROKER = 'matter_001'
const DOOR_LOCK = 0x101
const WRONG_CODE_LIMIT = 0x30
const OPERATING_MODE = 0x25

interface LogCall {
  readonly level: 'info' | 'warn'
  readonly message: string
  readonly context: unknown
}

function recordingLogger(calls: LogCall[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: (message, context) => {
      calls.push({ level: 'info', message, context })
    },
    warn: (message, context) => {
      calls.push({ level: 'warn', message, context })
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const LOCK: MatterNodeSnapshot = {
  nodeId: '2',
  label: 'Lock',
  online: true,
  endpoints: [
    { endpointId: 0, clusterIds: [0x28] },
    { endpointId: 1, clusterIds: [DOOR_LOCK] },
  ],
}

const CLUSTER_REPORTS: readonly MatterAttributeReport[] = [
  {
    nodeId: '2',
    endpointId: 1,
    clusterId: DOOR_LOCK,
    attributeId: WRONG_CODE_LIMIT,
    value: 5,
  },
  {
    nodeId: '2',
    endpointId: 1,
    clusterId: DOOR_LOCK,
    attributeId: OPERATING_MODE,
    value: 0,
  },
]

interface Harness {
  readonly deps: MatterAttributeReadDeps
  readonly read: ReturnType<
    typeof vi.fn<
      (
        brokerId: string,
        nodeId: string,
        requests: readonly MatterReadRequest[],
      ) => Promise<readonly MatterAttributeReport[]>
    >
  >
  readonly logs: LogCall[]
}

function harness(over: Partial<MatterAttributeReadDeps> = {}): Harness {
  const logs: LogCall[] = []
  const read = vi.fn(
    async (
      _brokerId: string,
      _nodeId: string,
      _requests: readonly MatterReadRequest[],
    ): Promise<readonly MatterAttributeReport[]> => CLUSTER_REPORTS,
  )
  const networks: readonly MeshPageNetwork[] = [{ id: BROKER, name: 'Home', connected: true }]
  const deps: MatterAttributeReadDeps = {
    networks: () => networks,
    nodeOf: (brokerId, nodeId) => (brokerId === BROKER && nodeId === '2' ? LOCK : null),
    read,
    deviceIdOf: (nodeId) => (nodeId === '2' ? 12 : null),
    logger: recordingLogger(logs),
    now: () => 1_700_000_000_000,
    ...over,
  }
  return { deps, read, logs }
}

const ASK = {
  networkId: BROKER,
  nodeId: '2',
  endpointId: 1,
  clusterId: DOOR_LOCK,
  attributeId: WRONG_CODE_LIMIT,
}

describe('matterReadAttribute (planning#1080)', () => {
  it('is an admin-only query and is part of the catalog the addon registers', () => {
    expect(matterDiagnosticActions.matterReadAttribute.auth).toBe('admin')
    expect(matterDiagnosticActions.matterReadAttribute.kind).toBe('query')
    expect(Object.keys(matterActions)).toContain('matterReadAttribute')
    expect(Object.keys(matterActions)).toContain('meshSnapshot')
  })

  it('refuses a malformed address before any read', () => {
    expect(MatterAttributeReadInputSchema.safeParse({ ...ASK, clusterId: -1 }).success).toBe(false)
    expect(MatterAttributeReadInputSchema.safeParse({ ...ASK, endpointId: 1.5 }).success).toBe(
      false,
    )
    expect(MatterAttributeReadInputSchema.safeParse({ ...ASK, nodeId: '' }).success).toBe(false)
    expect(MatterAttributeReadInputSchema.safeParse(ASK).success).toBe(true)
  })

  it('reads the one attribute off the live node and answers its value', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toEqual({
      ok: true,
      networkId: BROKER,
      nodeId: '2',
      deviceId: 12,
      endpointId: 1,
      clusterId: DOOR_LOCK,
      attributeId: WRONG_CODE_LIMIT,
      value: 5,
      readAt: 1_700_000_000_000,
    })
    expect(h.read).toHaveBeenCalledTimes(1)
    expect(h.read).toHaveBeenCalledWith(BROKER, '2', [{ endpointId: 1, clusterId: DOOR_LOCK }])
    expect(h.logs.at(-1)).toMatchObject({
      level: 'info',
      context: { tags: { deviceId: 12 } },
    })
  })

  it('makes a 64-bit or byte value safe to carry', async () => {
    const h = harness({
      read: async () => [
        {
          nodeId: '2',
          endpointId: 1,
          clusterId: DOOR_LOCK,
          attributeId: WRONG_CODE_LIMIT,
          value: {
            counter: 2n ** 60n,
            small: 7n,
            raw: new Uint8Array([0xde, 0xad]),
          },
        },
      ],
    })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({
      ok: true,
      value: { counter: (2n ** 60n).toString(), small: 7, raw: 'dead' },
    })
  })

  it('names a network this addon does not hold', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute({
      ...ASK,
      networkId: 'matter_999',
    })
    expect(out).toMatchObject({ ok: false, reason: 'unknown-network' })
    expect(h.read).not.toHaveBeenCalled()
  })

  it('names a controller that is down', async () => {
    const h = harness({
      networks: () => [{ id: BROKER, name: 'Home', connected: false }],
    })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({ ok: false, reason: 'controller-offline' })
    expect(h.read).not.toHaveBeenCalled()
  })

  it('names a node that is not commissioned', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute({
      ...ASK,
      nodeId: '77',
    })
    expect(out).toMatchObject({ ok: false, reason: 'node-not-commissioned' })
    expect(h.read).not.toHaveBeenCalled()
  })

  it('dials a node the last reconcile called offline: a battery node has no session', async () => {
    const h = harness({ nodeOf: () => ({ ...LOCK, online: false }) })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({ ok: true, value: 5 })
    expect(h.read).toHaveBeenCalledTimes(1)
  })

  it('reads a node whose presence is not known yet', async () => {
    const h = harness({ nodeOf: () => ({ ...LOCK, online: null }) })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({ ok: true, value: 5 })
  })

  it('names a node the read could not reach, from the cause the library wrapped', async () => {
    const unreachable = new Error('Peer unreachable')
    unreachable.name = 'PeerUnreachableError'
    const h = harness({
      read: async () => {
        throw new Error('Operation aborted', { cause: unreachable })
      },
    })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({
      ok: false,
      reason: 'node-offline',
      message: expect.stringContaining('PeerUnreachableError: Peer unreachable'),
    })
    expect(h.logs.at(-1)).toMatchObject({
      level: 'warn',
      context: { tags: { deviceId: 12 }, meta: { reason: 'node-offline' } },
    })
  })

  it('names an endpoint the node does not have, with the ones it has', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute({
      ...ASK,
      endpointId: 9,
    })
    expect(out).toMatchObject({
      ok: false,
      reason: 'unknown-endpoint',
      available: [0, 1],
    })
    expect(h.read).not.toHaveBeenCalled()
  })

  it('names a cluster the endpoint does not serve, with the ones it serves', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute({
      ...ASK,
      clusterId: 0x6,
    })
    expect(out).toMatchObject({
      ok: false,
      reason: 'unknown-cluster',
      available: [DOOR_LOCK],
    })
    expect(h.read).not.toHaveBeenCalled()
  })

  it('names an attribute the cluster did not report, with the ones it reported', async () => {
    const h = harness()
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute({
      ...ASK,
      attributeId: 0x99,
    })
    expect(out).toMatchObject({
      ok: false,
      reason: 'unknown-attribute',
      available: [OPERATING_MODE, WRONG_CODE_LIMIT],
    })
  })

  it('answers a failed read with its cause instead of an empty value', async () => {
    const h = harness({
      read: async () => {
        throw new Error('peer did not answer in 30s')
      },
    })
    const out = await buildMatterAttributeReadHandlers(h.deps).matterReadAttribute(ASK)
    expect(out).toMatchObject({
      ok: false,
      reason: 'read-failed',
      message: expect.stringContaining('peer did not answer in 30s'),
    })
    expect(h.logs.at(-1)).toMatchObject({
      level: 'warn',
      context: { tags: { deviceId: 12 }, meta: { reason: 'read-failed' } },
    })
  })
})
