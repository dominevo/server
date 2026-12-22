/**
 * `MoleculerService.callCapabilityOnNode` for a `viaWrapper` method (D1212): an ADDON's call
 * (`origin.addonCall`) names its device in the args only, and routes to the wrapper provider
 * when one serves the cap on that node. The hub's own tRPC mount calls without the origin and
 * keeps resolving by deviceId. A REAL `MoleculerService` and `CapabilityRegistry`; the
 * resolver is the documented test seam (its routing is covered by its own specs).
 */
import { CapRouteError, CapabilityRegistry } from '@dominevo/server/system'
import { type IScopedLogger, snapshotCapability } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'

const DEVICE = 3628

interface RouteOpts {
  readonly nodeId?: string
  readonly deviceId?: number
}

interface Driver {
  resolver: unknown
  callCapabilityOnNode: (
    nodeId: string,
    capabilityName: string,
    methodName: string,
    params: unknown,
    origin?: { readonly addonCall: true },
  ) => Promise<unknown>
}

interface WarnLine {
  readonly msg: string
  readonly deviceId: unknown
}

type RouteShape = 'hub' | 'agent-native-only' | 'agent-with-wrapper'

function logger(warns: WarnLine[] = []): IScopedLogger {
  const l: IScopedLogger = {
    info: () => undefined,
    warn: (msg, extras) => {
      warns.push({ msg, deviceId: extras?.tags?.deviceId })
    },
    error: () => undefined,
    debug: () => undefined,
    child: () => l,
    withTags: () => l,
  }
  return l
}

/**
 * `shape` is where the DEVICELESS lookup ends: on the hub (a wrapper by construction), on an
 * agent that hosts only a native registering the same cap name, or on an agent that hosts the
 * wrapper addon. A lookup that names the device always ends on the native owner.
 */
function harness(shape: RouteShape | false, opts: { failDispatch?: boolean } = {}) {
  const warns: WarnLine[] = []
  const registry = new CapabilityRegistry(logger())
  registry.declareCapability(snapshotCapability)
  registry.ready()
  registry.registerWrapper('snapshot', 'snapshot-wrapper')
  // Test seam: which addons each node hosts (remote providers are keyed `addon@node`).
  registry.getProvidersByNode = () =>
    new Map([['agent1', shape === 'agent-with-wrapper' ? ['snapshot-wrapper'] : ['camera-driver']]])
  const service = new MoleculerService(
    {
      emit: () => undefined,
      subscribe: () => () => undefined,
      getRecent: () => [],
    } as unknown as EventBusService,
    { get: () => undefined, getAddonConfig: () => ({}) } as unknown as ConfigService,
    {
      createLogger: () => logger(warns),
      writeFromWorker: () => undefined,
    } as unknown as LoggingService,
    { getRegistry: () => registry } as unknown as CapabilityService,
    {} as unknown as StreamProbeService,
  )
  const driver = service as unknown as Driver
  const routed: RouteOpts[] = []
  driver.resolver = {
    resolveCapRoute: (_cap: string, o: RouteOpts) => {
      routed.push(o)
      if (o.deviceId !== undefined || shape === 'hub') {
        return { kind: 'hub-in-process', capName: 'snapshot', ref: { invoke: async () => null } }
      }
      if (shape === false) {
        throw new CapRouteError('snapshot', undefined, { reason: 'no-provider', rejected: [] })
      }
      return { kind: 'agent-child-forward', capName: 'snapshot', agentNodeId: 'agent1' }
    },
    dispatch: async () => {
      if (opts.failDispatch === true) throw new Error('wrapper down')
      return 'served'
    },
  }
  return { driver, routed, warns }
}

const args = { deviceId: DEVICE }

describe('callCapabilityOnNode — a viaWrapper method', () => {
  it('an addon call routes by name (no deviceId) to the wrapper, deviceId still in the args', async () => {
    const { driver, routed } = harness('hub')
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args, { addonCall: true })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: undefined })
  })

  it('the hub tRPC mount (no addon origin) keeps resolving by deviceId', async () => {
    const { driver, routed } = harness('hub')
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args)
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })

  it('an addon call falls back to the device owner when no wrapper provider serves the cap', async () => {
    const { driver, routed } = harness(false)
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args, { addonCall: true })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })

  it('a call pinned to an agent that hosts only the native keeps the deviceId', async () => {
    const { driver, routed } = harness('agent-native-only')
    await driver.callCapabilityOnNode('agent1', 'snapshot', 'getSnapshot', args, {
      addonCall: true,
    })
    expect(routed.at(-1)).toEqual({ nodeId: 'agent1', deviceId: DEVICE })
  })

  it('a call pinned to an agent that hosts the wrapper routes by name', async () => {
    const { driver, routed } = harness('agent-with-wrapper')
    await driver.callCapabilityOnNode('agent1', 'snapshot', 'getSnapshot', args, {
      addonCall: true,
    })
    expect(routed.at(-1)).toEqual({ nodeId: 'agent1', deviceId: undefined })
  })

  it('a dispatch that fails on the wrapper is logged with the device and still thrown', async () => {
    const { driver, warns } = harness('hub', { failDispatch: true })
    await expect(
      driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args, { addonCall: true }),
    ).rejects.toThrow('wrapper down')
    expect(warns).toEqual([
      { msg: 'viaWrapper dispatch failed on the wrapper provider', deviceId: DEVICE },
    ])
  })

  it('a method that is not viaWrapper is unaffected by the addon origin', async () => {
    const { driver, routed } = harness('hub')
    await driver.callCapabilityOnNode('hub', 'snapshot', 'invalidateCache', args, {
      addonCall: true,
    })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })
})
