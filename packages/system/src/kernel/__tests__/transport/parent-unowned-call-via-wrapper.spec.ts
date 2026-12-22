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
import {
  createParentUnownedCallHandler,
  type ParentUnownedCallDeps,
} from '../../transport/parent-unowned-call.js'
import type { HubNodeRegistry } from '../../moleculer/node-registry.js'

const DEVICE = 3628
const nid = (): string => `hub-viawrap-${process.pid}-${Math.random().toString(36).slice(2)}`
const VIA = (cap: string, method: string): boolean => cap === 'snapshot' && method === 'getSnapshot'

describe('a viaWrapper method called by an addon', () => {
  const brokerCall = vi.fn(async () => ({ servedBy: 'remote-agent' }))
  let registry: LocalChildRegistry | null = null
  const clients: LocalTransportClient[] = []

  afterEach(async () => {
    brokerCall.mockClear()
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

  interface BuildOpts {
    readonly wrapper: boolean
    readonly viaWrapper: boolean
    /** A remote agent registering the cap by NAME: native-only unless it hosts a wrapper. */
    readonly remoteAgent?: { readonly hostsWrapper: boolean }
    /** The agent shape: no resolver, a hub to forward to. */
    readonly forwardToHub?: ParentUnownedCallDeps['forwardToHub']
    readonly logger?: ParentUnownedCallDeps['logger']
    readonly deviceCallRedirect?: ParentUnownedCallDeps['deviceCallRedirect']
  }

  async function build(opts: BuildOpts) {
    const nodeId = nid()
    const reg = new LocalChildRegistry(createLocalTransport().createServer(nodeId))
    registry = reg
    await reg.start()
    await child(nodeId, 'native-cam', [
      { capName: 'snapshot', mode: 'collection', deviceId: DEVICE },
    ])
    if (opts.wrapper) await child(nodeId, 'wrapper', [{ capName: 'snapshot', mode: 'singleton' }])
    const remote = opts.remoteAgent !== undefined
    const resolver = new CapRouteResolver({
      hubNodeId: 'hub',
      broker: { call: brokerCall, waitForServices: vi.fn() },
      hubLocalRegistry: reg,
      nodeAuthority: {
        nodeKnowsCap: () => remote,
        nodeIsAgent: () => remote,
        nodeOnline: () => remote,
        listNodeIds: () => (remote ? ['agent1'] : []),
        getAddonId: () => (remote ? 'camera-driver' : null),
        getAgentChildId: () => null,
        isNativeCap: () => false,
      },
      inProcessProviders: () => null,
    })
    const spy = vi.spyOn(resolver, 'resolveCapRoute')
    const handler = createParentUnownedCallHandler({
      getResolver: () => (opts.forwardToHub !== undefined ? null : resolver),
      broker: {
        nodeID: 'hub',
        call: vi.fn(),
        waitForServices: vi.fn(),
      } as unknown as ServiceBroker, // test boundary
      nodeRegistry: { listNativeCapEntriesForDevice: () => [] } as unknown as HubNodeRegistry, // test boundary
      getLocalDispatcher: () => reg,
      ...(opts.viaWrapper ? { isViaWrapperMethod: VIA } : {}),
      ...(opts.remoteAgent !== undefined
        ? { nodeHostsWrapper: () => opts.remoteAgent?.hostsWrapper === true }
        : {}),
      ...(opts.forwardToHub !== undefined ? { forwardToHub: opts.forwardToHub } : {}),
      ...(opts.logger !== undefined ? { logger: opts.logger } : {}),
      ...(opts.deviceCallRedirect !== undefined
        ? { deviceCallRedirect: opts.deviceCallRedirect }
        : {}),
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
    return Object.assign(handler, { spy })
  }

  const ask = {
    capName: 'snapshot',
    method: 'getSnapshot',
    args: { deviceId: DEVICE },
    deviceId: DEVICE,
  }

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

  it('a remote agent that hosts only the NATIVE is not a wrapper: the deviceId stays, the owner answers', async () => {
    const handler = await build({
      wrapper: false,
      viaWrapper: true,
      remoteAgent: { hostsWrapper: false },
    })
    expect(await handler(ask)).toEqual({ servedBy: 'native-cam', method: 'getSnapshot' })
    expect(brokerCall).not.toHaveBeenCalled()
  })

  it('a remote agent that hosts the wrapper addon IS reached, without the deviceId in the route', async () => {
    const handler = await build({
      wrapper: false,
      viaWrapper: true,
      remoteAgent: { hostsWrapper: true },
    })
    await handler(ask)
    expect(brokerCall).toHaveBeenCalledOnce()
    expect(handler.spy).toHaveBeenCalledWith('snapshot', {})
  })

  it('a call pinned to a node is never rerouted: the pin and the deviceId reach the resolver', async () => {
    const handler = await build({
      wrapper: true,
      viaWrapper: true,
      remoteAgent: { hostsWrapper: true },
    })
    await handler({ ...ask, nodeId: 'agent1' })
    expect(handler.spy).toHaveBeenCalledWith('snapshot', { nodeId: 'agent1', deviceId: DEVICE })
  })

  it('an agent (no resolver) hands the call to the hub with its deviceId, before any local device-owner dispatch', async () => {
    const forwardToHub = vi.fn(async () => 'FROM-HUB')
    const handler = await build({ wrapper: false, viaWrapper: true, forwardToHub })
    expect(await handler(ask)).toBe('FROM-HUB')
    expect(forwardToHub).toHaveBeenCalledWith(
      expect.objectContaining({ capName: 'snapshot', deviceId: DEVICE }),
    )
  })

  it('a device covered by a redirect is still redirected, the device named by the args', async () => {
    const attempt = vi.fn(async () => ({ kind: 'redirected' as const, result: 'REDIRECTED' }))
    const handler = await build({
      wrapper: true,
      viaWrapper: true,
      deviceCallRedirect: { covers: () => true, attempt },
    })
    expect(
      await handler({ capName: 'snapshot', method: 'getSnapshot', args: { deviceId: DEVICE } }),
    ).toBe('REDIRECTED')
    expect(attempt).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE }))
  })

  it('a dispatch that fails on the wrapper is logged with the device and still thrown', async () => {
    const warn = vi.fn()
    const handler = await build({ wrapper: true, viaWrapper: true, logger: { warn } })
    // The wrapper child is gone between the route and the dispatch.
    await registry?.close()
    await expect(handler(ask)).rejects.toThrow()
    expect(warn).toHaveBeenCalledWith(
      'viaWrapper dispatch failed on the wrapper provider',
      expect.objectContaining({ tags: { deviceId: DEVICE } }),
    )
  })
})
