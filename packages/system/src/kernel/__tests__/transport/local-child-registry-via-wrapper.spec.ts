/**
 * A forked addon's call to a `viaWrapper` method (D1212), through the REAL child path: a
 * `LocalChildClient` sends `cap-call-out` over a real UDS to a real `LocalChildRegistry`
 * that holds a device-native sibling (a camera driver) and the WRAPPER sibling.
 *
 * Where the wrapper lives: `snapshot` is an `execution.isolate` builtin, so on a hub it is
 * a forked runner CHILD, exactly like the camera driver and the notification center that
 * calls it. The decision under test is therefore the registry's sibling short-circuit
 * (`resolveChildId(cap, deviceId)` prefers the device owner), which runs BEFORE
 * `onUnownedCall`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapCallInput, ChildCapDescriptor } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import {
  LocalChildRegistry,
  type LocalChildRegistryOptions,
} from '../../transport/local-child-registry.js'

const DEVICE = 3628
const nid = (): string => `hub-viawrap-reg-${process.pid}-${Math.random().toString(36).slice(2)}`
const VIA = (cap: string, method: string): boolean => cap === 'snapshot' && method === 'getSnapshot'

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

describe('a forked addon calling a viaWrapper method (real cap-call-out)', () => {
  let registry: LocalChildRegistry | null = null
  const clients: { close(): Promise<void> }[] = []

  afterEach(async () => {
    for (const c of clients) await c.close()
    clients.length = 0
    await registry?.close()
    registry = null
  })

  async function setup(opts: {
    wrapper: boolean
    viaWrapper: boolean
    onUnownedCall?: LocalChildRegistryOptions['onUnownedCall']
  }) {
    const nodeId = nid()
    const reg = new LocalChildRegistry({
      server: createLocalTransport().createServer(nodeId),
      ownNodeId: nodeId,
      ...(opts.onUnownedCall !== undefined ? { onUnownedCall: opts.onUnownedCall } : {}),
      ...(opts.viaWrapper ? { isViaWrapperMethod: VIA } : {}),
    })
    await reg.start()
    registry = reg
    const camera = await startChild(nodeId, 'camera-driver', [
      { capName: 'snapshot', mode: 'collection', deviceId: DEVICE },
    ])
    const wrapper = opts.wrapper
      ? await startChild(nodeId, 'snapshot', [{ capName: 'snapshot', mode: 'singleton' }])
      : null
    const caller = await startChild(nodeId, 'notification-center', [])
    clients.push(camera.client, caller.client, ...(wrapper !== null ? [wrapper.client] : []))
    return { nodeId, reg, camera, wrapper, caller }
  }

  // The sender lifts the device onto the envelope (`deviceId`) as well as keeping it in the args.
  const call = {
    capName: 'snapshot',
    method: 'getSnapshot',
    deviceId: DEVICE,
    args: { deviceId: DEVICE, force: true },
  }

  it('reaches the WRAPPER child, not the camera driver that owns the device', async () => {
    const { camera, wrapper, caller } = await setup({ wrapper: true, viaWrapper: true })
    const res = await caller.client.callOut(call)
    expect(res).toEqual({ servedBy: 'snapshot' })
    expect(camera.received).toHaveLength(0)
    // The device travels as an ARGUMENT only: the wrapper picks its native through `native: true`.
    expect(wrapper?.received[0]?.args).toMatchObject({ deviceId: DEVICE, force: true })
    expect(wrapper?.received[0]?.deviceId).toBeUndefined()
  })

  it('without the declaration the device owner answers (the bug, pinned)', async () => {
    const { camera, caller } = await setup({ wrapper: true, viaWrapper: false })
    const res = await caller.client.callOut(call)
    expect(res).toEqual({ servedBy: 'camera-driver' })
    expect(camera.received).toHaveLength(1)
  })

  it('with no wrapper child here the call goes to onUnownedCall with its deviceId, never to the camera driver', async () => {
    const unowned = vi.fn(async (_input: CapCallInput) => 'UNOWNED')
    const { camera, caller } = await setup({
      wrapper: false,
      viaWrapper: true,
      onUnownedCall: unowned,
    })
    const res = await caller.client.callOut(call)
    expect(res).toBe('UNOWNED')
    expect(camera.received).toHaveLength(0)
    expect(unowned).toHaveBeenCalledOnce()
    expect(unowned.mock.calls[0]?.[0]).toMatchObject({ capName: 'snapshot', deviceId: DEVICE })
  })

  it('an explicit node pin to THIS node keeps the device owner (a pin wins)', async () => {
    const { nodeId, camera, caller } = await setup({ wrapper: true, viaWrapper: true })
    const res = await caller.client.callOut({
      ...call,
      args: { deviceId: DEVICE, force: true, nodeId },
    })
    expect(res).toEqual({ servedBy: 'camera-driver' })
    expect(camera.received).toHaveLength(1)
  })

  it('an explicit node pin to ANOTHER node goes to onUnownedCall untouched', async () => {
    const unowned = vi.fn(async () => 'UNOWNED')
    const { wrapper, caller } = await setup({
      wrapper: true,
      viaWrapper: true,
      onUnownedCall: unowned,
    })
    const res = await caller.client.callOut({
      ...call,
      args: { deviceId: DEVICE, force: true, nodeId: 'some-other-node' },
    })
    expect(res).toBe('UNOWNED')
    expect(wrapper?.received).toHaveLength(0)
  })

  it('the wrapper reaches its own native with native: true, never itself', async () => {
    const unowned = vi.fn(async () => 'NATIVE-VIA-PARENT')
    const { camera, wrapper, caller } = await setup({
      wrapper: true,
      viaWrapper: true,
      onUnownedCall: unowned,
    })
    const res = await caller.client.callOut({ ...call, native: true })
    expect(res).toBe('NATIVE-VIA-PARENT')
    expect(wrapper?.received).toHaveLength(0)
    expect(camera.received).toHaveLength(0)
  })

  it('a method that is not declared viaWrapper keeps the device owner', async () => {
    const { camera, caller } = await setup({ wrapper: true, viaWrapper: true })
    const res = await caller.client.callOut({ ...call, method: 'invalidateCache' })
    expect(res).toEqual({ servedBy: 'camera-driver' })
    expect(camera.received).toHaveLength(1)
  })

  it('forwards the payload RAW to the wrapper child: no envelope deviceId, the device still in the decoded args', async () => {
    const { reg, camera, wrapper, caller } = await setup({ wrapper: true, viaWrapper: true })
    const res = await caller.client.callOut(call)
    expect(res).toEqual({ servedBy: 'snapshot' })
    // The parent decoded nothing: this was an opaque forward, not the decoded path.
    expect(reg.readForwardCensus()).toEqual({ raw: 1, decoded: 0 })
    expect(camera.received).toHaveLength(0)
    expect(wrapper?.received).toHaveLength(1)
    expect(wrapper?.received[0]?.deviceId).toBeUndefined()
    expect(wrapper?.received[0]?.args).toMatchObject({ deviceId: DEVICE, force: true })
  })
})
