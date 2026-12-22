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

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    child: () => l,
    withTags: () => l,
  }
  return l
}

function harness(wrapperServes: boolean) {
  const registry = new CapabilityRegistry(logger())
  registry.declareCapability(snapshotCapability)
  registry.ready()
  const service = new MoleculerService(
    { emit: () => undefined, subscribe: () => () => undefined, getRecent: () => [] } as unknown as EventBusService,
    { get: () => undefined, getAddonConfig: () => ({}) } as unknown as ConfigService,
    { createLogger: () => logger(), writeFromWorker: () => undefined } as unknown as LoggingService,
    { getRegistry: () => registry } as unknown as CapabilityService,
    {} as unknown as StreamProbeService,
  )
  const driver = service as unknown as Driver
  const routed: RouteOpts[] = []
  driver.resolver = {
    resolveCapRoute: (_cap: string, opts: RouteOpts) => {
      routed.push(opts)
      // The wrapper answers by NAME only; a device-keyed lookup finds the native.
      if (opts.deviceId === undefined && !wrapperServes) {
        throw new CapRouteError('snapshot', undefined, { reason: 'no-provider', rejected: [] })
      }
      return { kind: 'hub-in-process', capName: 'snapshot', ref: { invoke: async () => null } }
    },
    dispatch: async () => 'served',
  }
  return { driver, routed }
}

const args = { deviceId: DEVICE }

describe('callCapabilityOnNode — a viaWrapper method', () => {
  it('an addon call routes by name (no deviceId) to the wrapper, deviceId still in the args', async () => {
    const { driver, routed } = harness(true)
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args, { addonCall: true })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: undefined })
  })

  it('the hub tRPC mount (no addon origin) keeps resolving by deviceId', async () => {
    const { driver, routed } = harness(true)
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args)
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })

  it('an addon call falls back to the device owner when no wrapper provider serves the cap', async () => {
    const { driver, routed } = harness(false)
    await driver.callCapabilityOnNode('hub', 'snapshot', 'getSnapshot', args, { addonCall: true })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })

  it('a method that is not viaWrapper is unaffected by the addon origin', async () => {
    const { driver, routed } = harness(true)
    await driver.callCapabilityOnNode('hub', 'snapshot', 'invalidateCache', args, { addonCall: true })
    expect(routed.at(-1)).toEqual({ nodeId: 'hub', deviceId: DEVICE })
  })
})
