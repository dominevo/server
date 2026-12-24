/**
 * Pins how a device-scoped native cap is routed TODAY, with the node registry
 * holding no native cap of any hub child or agent child (planning#1510).
 *
 * The registry's native caps are empty in production: both child manifest
 * builders skip device-scoped descriptors. That emptiness is load-bearing.
 * The readers of `listNativeCapEntries` (`nodeKnowsCap`, `getAddonId`, the
 * singleton classification of `CapRouteResolver`) match on the cap NAME and
 * the node, never on the device: with the registry filled, a call for a
 * device nobody serves, or for an agent's device, is answered "remote, on
 * the hub child that has the same cap for ANOTHER device" (the second half
 * of this spec). The registry must not carry the native caps of hub children
 * until every reader knows the device. A device's caps reach the device
 * manager through the child's register frame instead
 * (`child-native-caps-announce.spec.ts`).
 */
import { describe, expect, it, vi } from 'vitest'
import { CapRouteError, CapRouteResolver, HubNodeRegistry } from '@dominevo/server/system'
import type { CapRouteResolverDeps, HubLocalChildDispatcher } from '@dominevo/server/system'
import { createNodeCapAuthority } from '../core/moleculer/cap-route-authority.js'

const CHILD_ADDON = 'cam-a'
const CHILD_NODE = `hub/${CHILD_ADDON}`
const AGENT_NODE = 'agent-1'
const AGENT_ADDON = 'cam-b'

/** The hub child serves `ptz` for device 1 and for no other device. */
const hubLocalRegistry: HubLocalChildDispatcher = {
  resolveChildId: (capName, deviceId) => (capName === 'ptz' && deviceId === 1 ? CHILD_ADDON : null),
  callCapOnChild: async () => undefined,
}

function resolverOver(registry: HubNodeRegistry): CapRouteResolver {
  const deps: CapRouteResolverDeps = {
    hubNodeId: 'hub',
    broker: { call: vi.fn(), waitForServices: vi.fn() },
    hubLocalRegistry,
    nodeAuthority: createNodeCapAuthority(registry),
    inProcessProviders: () => null,
  }
  return new CapRouteResolver(deps)
}

function registryWith(nativeCaps: boolean): HubNodeRegistry {
  const registry = new HubNodeRegistry()
  registry.registerNode({
    nodeId: CHILD_NODE,
    addons: [{ addonId: CHILD_ADDON, capabilities: ['device-provider'] }],
    ...(nativeCaps
      ? { nativeCaps: [{ capName: 'ptz', addonId: CHILD_ADDON, deviceIds: [1] }] }
      : {}),
  })
  registry.registerNode({
    nodeId: AGENT_NODE,
    addons: [{ addonId: AGENT_ADDON, capabilities: ['device-provider'] }],
    ...(nativeCaps
      ? { nativeCaps: [{ capName: 'ptz', addonId: AGENT_ADDON, deviceIds: [5] }] }
      : {}),
  })
  return registry
}

interface RouteQuestion {
  readonly deviceId: number
  readonly nodeId?: string
}

function answer(resolver: CapRouteResolver, question: RouteQuestion): string {
  try {
    const route = resolver.resolveCapRoute('ptz', question)
    return 'nodeId' in route ? `${route.kind}:${String(route.nodeId)}` : route.kind
  } catch (err) {
    if (err instanceof CapRouteError) return `error:${err.reason}`
    throw err
  }
}

const QUESTIONS: Readonly<Record<string, RouteQuestion>> = {
  'the hub child serves the device': { deviceId: 1 },
  'no one serves the device': { deviceId: 2 },
  'an agent serves the device, no pin': { deviceId: 5 },
  'an agent serves the device, pinned to the agent': { deviceId: 5, nodeId: AGENT_NODE },
}

function table(resolver: CapRouteResolver): Record<string, string> {
  return Object.fromEntries(
    Object.entries(QUESTIONS).map(([name, question]) => [name, answer(resolver, question)]),
  )
}

describe('routing of a device-scoped native cap (planning#1510)', () => {
  it("today's four answers, with no native cap in the node registry", () => {
    expect(table(resolverOver(registryWith(false)))).toEqual({
      'the hub child serves the device': 'hub-local-uds',
      'no one serves the device': 'error:no-provider',
      'an agent serves the device, no pin': 'error:no-provider',
      'an agent serves the device, pinned to the agent': 'error:no-provider',
    })
  })

  it('a registry that carried the native caps would answer three of the four differently', () => {
    const filled = table(resolverOver(registryWith(true)))
    expect(filled['the hub child serves the device']).toBe('hub-local-uds')
    // A device nobody serves, and an agent's device, are sent to the hub child
    // because it has the same cap name for device 1.
    expect(filled['no one serves the device']).not.toBe('error:no-provider')
    expect(filled['an agent serves the device, no pin']).not.toBe('error:no-provider')
    expect(filled['an agent serves the device, pinned to the agent']).not.toBe('error:no-provider')
  })
})
