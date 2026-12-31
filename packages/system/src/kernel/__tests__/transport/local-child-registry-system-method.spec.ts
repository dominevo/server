/**
 * A forked addon's call to a `systemMethod()` (planning#1773), through the REAL child path:
 * the method is served only by the cap's system provider, which here is a forked SIBLING
 * (`snapshot` is an isolated builtin) beside the camera driver that registers the same cap
 * for its device. The sibling short-circuit must not pick the camera driver.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapCallInput, ChildCapDescriptor } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import {
  LocalChildRegistry,
  type LocalChildRegistryOptions,
} from '../../transport/local-child-registry.js'

const DEVICE = 41
const nid = (): string => `hub-system-reg-${process.pid}-${Math.random().toString(36).slice(2)}`
const SYSTEM_ONLY = (cap: string, method: string): boolean =>
  cap === 'snapshot' && method === 'getDebugState'

interface Peer {
  readonly client: LocalChildClient
  readonly received: CapCallInput[]
}

async function startChild(
  nodeId: string,
  childId: string,
  caps: readonly ChildCapDescriptor[],
): Promise<Peer> {
  const received: CapCallInput[] = []
  const client = new LocalChildClient({
    nodeId,
    childId,
    caps,
    dispatch: async (call) => {
      received.push(call)
      return { servedBy: childId }
    },
  })
  await client.start()
  return { client, received }
}

describe('a forked addon calling a systemMethod (real cap-call-out)', () => {
  let registry: LocalChildRegistry | null = null
  const clients: { close(): Promise<void> }[] = []

  afterEach(async () => {
    for (const c of clients) await c.close()
    clients.length = 0
    await registry?.close()
    registry = null
  })

  async function setup(opts: {
    system: boolean
    onUnownedCall?: LocalChildRegistryOptions['onUnownedCall']
  }) {
    const nodeId = nid()
    const reg = new LocalChildRegistry({
      server: createLocalTransport().createServer(nodeId),
      ownNodeId: nodeId,
      isSystemOnlyMethod: SYSTEM_ONLY,
      ...(opts.onUnownedCall !== undefined ? { onUnownedCall: opts.onUnownedCall } : {}),
    })
    await reg.start()
    registry = reg
    const camera = await startChild(nodeId, 'camera-driver', [
      { capName: 'snapshot', mode: 'collection', deviceId: DEVICE },
    ])
    const system = opts.system
      ? await startChild(nodeId, 'snapshot', [{ capName: 'snapshot', mode: 'singleton' }])
      : null
    const caller = await startChild(nodeId, 'notification-center', [])
    clients.push(camera.client, caller.client, ...(system !== null ? [system.client] : []))
    return { nodeId, reg, camera, system, caller }
  }

  const call = {
    capName: 'snapshot',
    method: 'getDebugState',
    deviceId: DEVICE,
    args: { deviceId: DEVICE },
  }

  it('reaches the SYSTEM child, with the device as an argument only', async () => {
    const { reg, camera, system, caller } = await setup({ system: true })
    const res = await caller.client.callOut(call)
    expect(res).toEqual({ servedBy: 'snapshot' })
    expect(camera.received).toHaveLength(0)
    expect(system?.received[0]?.args).toMatchObject({ deviceId: DEVICE })
    expect(system?.received[0]?.deviceId).toBeUndefined()
    expect(reg.readForwardCensus()).toEqual({ raw: 1, decoded: 0 })
  })

  it('a node pin to THIS node does not hand it back to the device owner', async () => {
    const { nodeId, camera, system, caller } = await setup({ system: true })
    const res = await caller.client.callOut({ ...call, args: { deviceId: DEVICE, nodeId } })
    expect(res).toEqual({ servedBy: 'snapshot' })
    expect(camera.received).toHaveLength(0)
    expect(system?.received[0]?.deviceId).toBeUndefined()
  })

  it('with no system child here the call goes to onUnownedCall, never to the camera driver', async () => {
    const unowned = vi.fn(async (_input: CapCallInput) => 'UNOWNED')
    const { camera, caller } = await setup({ system: false, onUnownedCall: unowned })
    const res = await caller.client.callOut(call)
    expect(res).toBe('UNOWNED')
    expect(camera.received).toHaveLength(0)
    expect(unowned.mock.calls[0]?.[0]).toMatchObject({ capName: 'snapshot', deviceId: DEVICE })
  })

  it('a method that is not a systemMethod keeps the device owner', async () => {
    const { camera, caller } = await setup({ system: true })
    const res = await caller.client.callOut({ ...call, method: 'invalidateCache' })
    expect(res).toEqual({ servedBy: 'camera-driver' })
    expect(camera.received).toHaveLength(1)
  })
})
