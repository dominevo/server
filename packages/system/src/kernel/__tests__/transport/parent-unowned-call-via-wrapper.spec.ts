/**
 * A `viaWrapper` method (`snapshot.getSnapshot`) called by an ADDON reaches the
 * cap's wrapper provider, not the device-native owner its `deviceId` argument
 * would select. Real `LocalChildRegistry` holding a native child (owns the cap
 * for one device) and a wrapper child (the singleton), driven through the real
 * `CapRouteResolver` and the parent-routed entry.
 */
import type { ServiceBroker } from 'moleculer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CapRouteResolver } from '../../transport/cap-route-resolver.js'
import type { CapCallMessage, ChildCapDescriptor } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'
import type { LocalTransportClient } from '../../transport/local-transport.js'
import { createParentUnownedCallHandler } from '../../transport/parent-unowned-call.js'
import type { HubNodeRegistry } from '../../moleculer/node-registry.js'

const DEVICE = 3628
const nid = (): string => `hub-viawrap-${process.pid}-${Math.random().toString(36).slice(2)}`
const VIA = (cap: string, method: string): boolean => cap === 'snapshot' && method === 'getSnapshot'

describe('a viaWrapper method called by an addon', () => {
  let registry: LocalChildRegistry | null = null
  const clients: LocalTransportClient[] = []

  afterEach(async () => {
    for (const c of clients) await c.close()
    clients.length = 0
    await registry?.close()
    registry = null
  })

  async function child(
    nodeId: string,
    childId: string,
    caps: readonly ChildCapDescriptor[],
  ): Promise<void> {
    const client = createLocalTransport().createClient(nodeId)
    clients.push(client)
    const channel = await client.connect()
    channel.onRequest(async (body) => {
      const msg = body as CapCallMessage // wire-boundary: trusted local UDS channel
      return { servedBy: childId, method: msg.method }
    })
    await channel.request({ kind: 'register', childId, caps })
  }

  async function build(opts: { wrapper: boolean; viaWrapper: boolean }) {
    const nodeId = nid()
    const reg = new LocalChildRegistry(createLocalTransport().createServer(nodeId))
    registry = reg
    await reg.start()
    await child(nodeId, 'native-cam', [
      { capName: 'snapshot', mode: 'collection', deviceId: DEVICE },
    ])
    if (opts.wrapper) await child(nodeId, 'wrapper', [{ capName: 'snapshot', mode: 'singleton' }])
    const resolver = new CapRouteResolver({
      hubNodeId: 'hub',
      broker: { call: vi.fn(), waitForServices: vi.fn() },
      hubLocalRegistry: reg,
      nodeAuthority: {
        nodeKnowsCap: () => false,
        nodeIsAgent: () => false,
        nodeOnline: () => false,
        listNodeIds: () => [],
        getAddonId: () => null,
        getAgentChildId: () => null,
        isNativeCap: () => false,
      },
      inProcessProviders: () => null,
    })
    return createParentUnownedCallHandler({
      getResolver: () => resolver,
      broker: { nodeID: 'hub', call: vi.fn(), waitForServices: vi.fn() } as unknown as ServiceBroker, // test boundary
      nodeRegistry: { listNativeCapEntriesForDevice: () => [] } as unknown as HubNodeRegistry, // test boundary
      getLocalDispatcher: () => reg,
      ...(opts.viaWrapper ? { isViaWrapperMethod: VIA } : {}),
      resolveNative: (_cap, deviceId) => ({
        getSnapshot: () =>
          reg.callCapOnChild('native-cam', {
            capName: 'snapshot',
            method: 'getSnapshot',
            args: { deviceId },
            deviceId,
          }),
      }),
    })
  }

  const ask = { capName: 'snapshot', method: 'getSnapshot', args: { deviceId: DEVICE }, deviceId: DEVICE }

  it('reaches the wrapper child, with the deviceId still an argument', async () => {
    const handler = await build({ wrapper: true, viaWrapper: true })
    expect(await handler(ask)).toEqual({ servedBy: 'wrapper', method: 'getSnapshot' })
  })

  it('native:true still reaches the native child (the wrapper asking for its own native)', async () => {
    const handler = await build({ wrapper: true, viaWrapper: true })
    expect(await handler({ ...ask, native: true })).toEqual({
      servedBy: 'native-cam',
      method: 'getSnapshot',
    })
  })

  it('falls back to the native when no wrapper provider exists', async () => {
    const handler = await build({ wrapper: false, viaWrapper: true })
    expect(await handler(ask)).toEqual({ servedBy: 'native-cam', method: 'getSnapshot' })
  })

  it('a method not declared viaWrapper keeps routing to the device owner', async () => {
    const handler = await build({ wrapper: true, viaWrapper: false })
    expect(await handler(ask)).toEqual({ servedBy: 'native-cam', method: 'getSnapshot' })
  })
})
