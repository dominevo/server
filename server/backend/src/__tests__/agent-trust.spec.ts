/**
 * A node somebody else controls cannot speak for addons it does not host, provide a sign-in
 * capability, or name a table of the storage engine (planning#1626).
 *
 * The hub is the real `MoleculerService`; the broker's transporter is `Fake`, and with it goes the
 * certificate gate, so the agent here stands for a CERTIFIED node. The placements come from the
 * manifests this repository ships.
 *
 * Disarm: let `agentStampRefusal` answer `null` for what a node registered and the forged stamps
 * reach the provider; let `screenAgentProviders` return its input and the provider cases fail;
 * let `reservedCollectionRefusal` answer `null` and the settings-store cases fail.
 */
import {
  CapabilityRegistry,
  createLocalTransport,
  HUB_CAP_FWD_ACTION,
  isInfraCapability,
  LocalChildClient,
  LocalChildRegistry,
  RefusalLog,
  RunnerOfAddon,
  setProcessMeshPeerTransportLookup,
} from '@dominevo/server/system'
import type { HubNodeRegistry, RegisterNodeParams } from '@dominevo/server/system'
import {
  type AddonDeclaration,
  type CapabilityDefinition,
  type IScopedLogger,
  ALL_CAPABILITY_DEFINITIONS,
  deviceHistoryCapability,
  deviceManagerCapability,
  keychainCapability,
  recordsCapability,
  resolveAddonPlacement,
  resolveRunnerId,
  settingsStoreCapability,
} from '@dominevo/types'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetRemotePrivilegeObservationForTests,
  CORE_CAP_REMOTE_FORBIDDEN_TYPE,
  observeRemotePrivilegeRefused,
  setRemotePrivilegeLogSink,
} from '../api/trpc/core-cap-bridge.js'
import { AGENT_DECLARED_CAPABILITIES } from '../agent/agent-declared-capabilities.js'
import { AGENT_RUNTIME_ADDON_ID, agentRuntimeManifestEntry } from '../agent/agent-update-service.js'
import { createForwardToHub } from '../agent/forward-to-hub.js'
import { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import { hubAddonPlacements } from '../core/moleculer/agent-caller-stamp.js'
import {
  isSignInCapability,
  SIGN_IN_PROVIDER_CAPABILITIES,
} from '../core/moleculer/agent-sign-in-grant.js'
import { hubAddonService } from '../core/moleculer/hub-addon-service.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'
import { manifestsOnTheHub, shippedManifests } from './support/shipped-manifests.js'

const mesh = vi.hoisted(() => {
  const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  return { hubNodeId: `hub-at-${id}`, namespace: `agent-trust-${id}` }
})

vi.mock('@dominevo/server/system', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/server/system')>()
  const { ServiceBroker: Broker } = await import('moleculer')
  return {
    ...actual,
    createBroker: () =>
      new Broker({
        nodeID: mesh.hubNodeId,
        namespace: mesh.namespace,
        transporter: 'Fake',
        logger: false,
      }),
  }
})

const STAMPED: readonly CapabilityDefinition[] = [recordsCapability, keychainCapability]

const warn = vi.fn()
const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

/** The caller each provider call was stamped with, in order. */
const callers: unknown[] = []

function providerOf(cap: CapabilityDefinition): Record<string, (input: unknown) => Promise<null>> {
  return Object.fromEntries(
    Object.keys(cap.methods).map((method) => [
      method,
      async (input: unknown) => {
        callers.push(Reflect.get(Object(input), 'callerAddonId'))
        return null
      },
    ]),
  )
}

function hubService(registry: CapabilityRegistry): MoleculerService {
  const capability = new CapabilityService()
  capability.setRegistry(registry)
  return new MoleculerService(
    {
      emit: () => undefined,
      subscribe: () => () => undefined,
      getRecent: () => [],
      attachBroker: () => undefined,
    } as unknown as EventBusService,
    { get: () => undefined, readAddonGlobalStrict: () => ({}) } as unknown as ConfigService,
    { createLogger: () => logger, writeFromWorker: () => undefined } as unknown as LoggingService,
    capability,
    {} as unknown as StreamProbeService,
  )
}

/** The two private parts the `$hub.registerNode` action drives: the entry, and what it stored. */
interface RegistrationInside {
  readonly nodeRegistry: Pick<HubNodeRegistry, 'getNodeManifest' | 'registerNode'>
  readonly hubManifestsRead: Promise<void>
  onRegisterNode(params: RegisterNodeParams): void
}

function inside(service: MoleculerService): RegistrationInside {
  return service as unknown as RegistrationInside
}

/** What an agent runs in its own process besides the addons placed on it. */
const AGENT_INFRA = [
  'filesystem-storage',
  'storage-orchestrator',
  'metrics-native',
  'local-network',
]
const PLACED = shippedManifests().filter((d) => resolveAddonPlacement(d) !== 'hub-only')
/** The runners that also host a hub-only addon: their id would speak for that one too. */
const MIXED_RUNNERS = new Set(
  shippedManifests()
    .filter((d) => resolveAddonPlacement(d) === 'hub-only' && !AGENT_INFRA.includes(d.id))
    .map((d) => resolveRunnerId(d, d.id)),
)
const LEGITIMATE = [
  ...new Set([
    ...PLACED.map(({ id }) => id),
    ...PLACED.map((d) => resolveRunnerId(d, d.id)).filter((id) => !MIXED_RUNNERS.has(id)),
    ...AGENT_INFRA,
  ]),
]

/** The capabilities a manifest declares, by name. */
function declaredBy(id: string): readonly string[] {
  const manifest = shippedManifests().find((declaration) => declaration.id === id)
  return (manifest?.capabilities ?? []).map((cap) => (typeof cap === 'string' ? cap : cap.name))
}

const REPORTED_BY_AGENT_PROCESS: ReadonlySet<string> = new Set(
  AGENT_DECLARED_CAPABILITIES.map(({ name }) => name),
)
/** What a home agent hosting every placeable addon declares today. */
const EVERYTHING_AN_AGENT_DECLARES: RegisterNodeParams['addons'] = [
  ...PLACED.map(({ id }) => ({ addonId: id, capabilities: declaredBy(id) })),
  ...AGENT_INFRA.map((id) => ({
    addonId: id,
    capabilities: declaredBy(id).filter((name) => REPORTED_BY_AGENT_PROCESS.has(name)),
  })),
]

const FORGED: Readonly<Record<string, string>> = {
  'local-auth': 'hub-only-addon',
  'device-manager': 'hub-only-addon',
  'sqlite-settings': 'hub-only-addon',
  keychain: 'hub-only-addon',
  'auth-oidc': 'hub-only-addon',
  composer: 'hub-only-addon',
  'loki-logging': 'hub-only-addon',
  system: 'reserved-identity',
  'addon:system': 'reserved-identity',
  'addon:local-auth': 'reserved-identity',
  'addon:pipeline-analytics': 'reserved-identity',
  'made-up': 'unknown-to-hub',
  'core-block-1': 'unknown-to-hub',
}

describe('what a certified agent can claim', () => {
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  for (const cap of ALL_CAPABILITY_DEFINITIONS) registry.declareCapability(cap)
  for (const cap of [...STAMPED, settingsStoreCapability]) {
    registry.registerProvider(cap.name, 'the-hub', providerOf(cap))
  }
  const hub = hubService(registry)
  const agentId = `agent-${mesh.hubNodeId}`
  const agent = new ServiceBroker({
    nodeID: agentId,
    namespace: mesh.namespace,
    transporter: 'Fake',
    logger: false,
  })
  const runner = new LocalChildClient({
    nodeId: mesh.hubNodeId,
    childId: 'auth-oidc',
    caps: [],
    dispatch: async () => null,
  })

  const register = (params: Omit<RegisterNodeParams, 'nodeId'>): Promise<unknown> =>
    agent.call('$hub.registerNode', { nodeId: agentId, ...params }, { nodeID: mesh.hubNodeId })
  const agentRow = (addonId: string): string => `${addonId}@${agentId}`
  /** What the hub lists for the agent now, whatever the agent declared. */
  const listed = (addonId: string): readonly string[] =>
    inside(hub)
      .nodeRegistry.getNodeManifest(agentId)
      ?.filter((entry) => entry.addonId === addonId)
      .flatMap(({ capabilities }) => capabilities) ?? []
  const registerAddons = (ids: readonly string[]): Promise<unknown> =>
    register({ addons: ids.map((addonId) => ({ addonId, capabilities: [] })) })
  const stamped = (capName: string, method: string, callerAddonId: string): Promise<unknown> =>
    agent.call(HUB_CAP_FWD_ACTION, { capName, method, args: {}, callerAddonId })

  beforeAll(async () => {
    await hub.onModuleInit()
    setProcessMeshPeerTransportLookup({
      transportOf: () => 'tls',
      isVerifiedPeer: (nodeId) => nodeId === agentId,
    })
    await runner.start()
    hub.broker.createService(
      hubAddonService(
        { initialize: async () => undefined, shutdown: async () => undefined } as never,
        {
          id: 'storage-orchestrator',
          name: 'Storage',
          version: '0.0.0',
          capabilities: [],
        } as never,
        registry,
        new Map([[settingsStoreCapability.name, providerOf(settingsStoreCapability)]]),
      ),
    )
    await agent.start()
    await agent.waitForServices(['$hub', '$hub-cap-fwd', 'storage-orchestrator'], 10_000)
  }, 30_000)

  afterAll(async () => {
    setProcessMeshPeerTransportLookup(null)
    __resetRemotePrivilegeObservationForTests()
    await agent.stop()
    await runner.close()
    await hub.onModuleDestroy()
  })

  beforeEach(() => {
    callers.length = 0
    warn.mockClear()
    __resetRemotePrivilegeObservationForTests()
    // The budget of refusal lines is per node and per window: each case starts a new one.
    Reflect.set(hub, 'refusalLog', new RefusalLog())
    setRemotePrivilegeLogSink({ warn })
  })

  it('a stamped call that arrives before the hub has read its manifests waits, and keeps its stamp', async () => {
    await registerAddons(['pipeline-analytics'])
    const early = stamped('records', 'get', 'pipeline-analytics')
    await agent.ping(mesh.hubNodeId)
    expect(callers).toEqual([])
    hub.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    await early
    expect(callers).toEqual(['pipeline-analytics'])
  })

  it('a registration that arrives before the hub has read its manifests is applied once it has', async () => {
    const late = hubService(registry)
    const nodeId = 'agent-early'
    inside(late).onRegisterNode({
      nodeId,
      addons: [{ addonId: 'terminal', capabilities: ['sharing', ...declaredBy('terminal')] }],
    })
    expect(inside(late).nodeRegistry.getNodeManifest(nodeId)).toBeUndefined()
    late.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    expect(inside(late).nodeRegistry.getNodeManifest(nodeId)?.[0]?.capabilities).toEqual(
      declaredBy('terminal'),
    )
    inside(late).onRegisterNode({ nodeId, addons: [] })
  })

  const MALFORMED: ReadonlyArray<readonly [string, object]> = [
    ['no list of addons', { addons: null }],
    ['an addon without capabilities', { addons: [{ addonId: 'terminal' }] }],
    ['addons that are text', { addons: 'terminal' }],
    ['capabilities that are text', { addons: [{ addonId: 'terminal', capabilities: 'ptz' }] }],
    ['an addon that is a number', { addons: [5] }],
    ['a capability that is a number', { addons: [{ addonId: 'terminal', capabilities: [5] }] }],
    ['native capabilities that are not a list', { addons: [], nativeCaps: {} }],
    [
      'devices that are not a list',
      { addons: [], nativeCaps: [{ capName: 'ptz', addonId: 'terminal', deviceIds: 7 }] },
    ],
  ]
  const GOOD = [{ addonId: 'terminal', capabilities: declaredBy('terminal') }]

  it('SECURITY: before the hub has read its manifests, a malformed declaration is refused and stops nobody', async () => {
    const late = hubService(registry)
    for (const [index, [label, params]] of MALFORMED.entries()) {
      const declared = { nodeId: `agent-bad-${index}`, ...params } as unknown as RegisterNodeParams
      expect(() => inside(late).onRegisterNode(declared), label).toThrow(/malformed-declaration/)
    }
    inside(late).onRegisterNode({ nodeId: 'agent-good', addons: GOOD })
    late.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    expect(inside(late).nodeRegistry.getNodeManifest('agent-good')).toEqual(GOOD)
    late.rescreenRemoteNodes()
    inside(late).onRegisterNode({ nodeId: 'agent-good', addons: [] })
  })

  it('SECURITY: a malformed declaration changes nothing of what the node declared before', async () => {
    await register({ addons: GOOD })
    for (const [label, params] of MALFORMED) {
      const sent = agent.call('$hub.registerNode', { nodeId: agentId, ...params })
      await expect(sent, label).rejects.toMatchObject({
        code: 422,
        data: { reason: 'malformed-declaration', nodeId: agentId },
      })
    }
    // One line for the node, though it sent many.
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.lastCall?.[1]).toMatchObject({
      meta: { nodeId: agentId, reason: 'malformed-declaration' },
    })
    expect(listed('terminal')).toEqual(declaredBy('terminal'))
    hub.rescreenRemoteNodes()
    expect(listed('terminal')).toEqual(declaredBy('terminal'))
    await register({ addons: [] })
  })

  it('a node whose registration fails keeps neither the other nodes nor the stamps waiting', async () => {
    const late = hubService(registry)
    inside(late).onRegisterNode({ nodeId: 'agent-first', addons: GOOD })
    inside(late).onRegisterNode({ nodeId: 'agent-second', addons: GOOD })
    const known = inside(late).nodeRegistry
    const registerNode = known.registerNode.bind(known)
    known.registerNode = (params) => {
      if (params.nodeId === 'agent-first') throw new Error('one node')
      registerNode(params)
    }
    late.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    expect(known.getNodeManifest('agent-second')).toEqual(GOOD)
    expect(warn.mock.lastCall?.[1]).toMatchObject({ meta: { nodeId: 'agent-first' } })
    await expect(inside(late).hubManifestsRead).resolves.toBeUndefined()
    inside(late).onRegisterNode({ nodeId: 'agent-second', addons: [] })
  })

  it('fields this hub does not know are no reason to refuse a declaration', async () => {
    const addons = [{ addonId: 'terminal', capabilities: declaredBy('terminal'), since: 3 }]
    await agent.call('$hub.registerNode', {
      nodeId: agentId,
      addons,
      nativeCaps: [{ capName: 'ptz', deviceIds: [1], addonId: 'terminal', extra: true }],
      rootPackage: { name: '@dominevo/server', version: '0.1.223', channel: 'x' },
      clusterSecretHash: 'from-an-older-agent',
      somethingNew: { a: 1 },
    })
    expect(listed('terminal')).toEqual(declaredBy('terminal'))
    expect(hub.getNodeRootPackage(agentId)?.version).toBe('0.1.223')
    await register({ addons: [] })
  })

  it('every capability an agent provides today still registers', async () => {
    const infraDeclared = EVERYTHING_AN_AGENT_DECLARES.filter(({ addonId }) =>
      AGENT_INFRA.includes(addonId),
    ).flatMap(({ capabilities }) => capabilities)
    expect(infraDeclared.length).toBeGreaterThan(3)
    const nativeCaps = [
      { capName: 'stream-catalog', addonId: 'terminal', deviceIds: [7] },
      { capName: 'snapshot', addonId: 'terminal', deviceIds: [7] },
      { capName: 'device-state-refresh', addonId: 'terminal', deviceIds: [7] },
      { capName: 'ptz', addonId: 'provider-rtsp', deviceIds: [8] },
    ].filter(({ addonId }) => PLACED.some(({ id }) => id === addonId))
    await register({
      addons: [...EVERYTHING_AN_AGENT_DECLARES, agentRuntimeManifestEntry()],
      nativeCaps,
    })
    for (const { addonId, capabilities } of [
      ...EVERYTHING_AN_AGENT_DECLARES,
      agentRuntimeManifestEntry(),
    ]) {
      expect(listed(addonId), addonId).toEqual(capabilities)
      for (const capName of capabilities) {
        if (isInfraCapability(capName)) continue
        expect(hub.createCapabilityProxy(capName, agentId), `${addonId} ${capName}`).not.toBeNull()
        if (capName === 'server-management') continue
        expect(
          registry.getProviderByAddon(capName, agentRow(addonId)),
          `${addonId} ${capName}`,
        ).not.toBeNull()
      }
    }
    expect(listed('agent-ui')).toEqual(['admin-ui'])
    expect(listed('hub-forwarder')).toEqual(['log-destination'])
    expect(hub.listClusterNativeCapsForDevice(7).map(({ capName }) => capName)).toEqual([
      'stream-catalog',
      'snapshot',
      'device-state-refresh',
    ])
    expect(warn).not.toHaveBeenCalled()
    await register({ addons: [] })
  })

  it('a runner that names itself provides what its addons declare', async () => {
    const declared = declaredBy('pipeline-runner')
    expect(declared).not.toEqual([])
    await register({ addons: [{ addonId: 'detection', capabilities: declared }] })
    expect(listed('detection')).toEqual(declared)
    expect(warn).not.toHaveBeenCalled()
    await register({ addons: [] })
  })

  it('SECURITY: a capability no manifest gives that addon on an agent is not registered', async () => {
    const refused: ReadonlyArray<readonly [string, string, string]> = [
      ['terminal', 'records', 'hub-owned-capability'],
      ['terminal', 'node-streams', 'hub-owned-capability'],
      ['terminal', 'server-management', 'hub-owned-capability'],
      ['device-manager', 'device-manager', 'hub-owned-capability'],
      ['terminal', 'deviceManager', 'hub-owned-capability'],
      ['terminal', 'sharing', 'hub-owned-capability'],
      ['terminal', 'keychain', 'not-in-its-manifest'],
      ['keychain', 'keychain', 'addon-not-placed-on-agents'],
      ['made-up', 'ptz', 'addon-not-placed-on-agents'],
      [AGENT_RUNTIME_ADDON_ID, 'sharing', 'hub-owned-capability'],
    ]
    for (const [addonId, capName, reason] of refused) {
      warn.mockClear()
      await register({ addons: [{ addonId, capabilities: [capName] }] })
      expect(listed(addonId), `${addonId} ${capName}`).toEqual([])
      expect(registry.getProviderByAddon(capName, agentRow(addonId))).toBeNull()
      expect(hub.createCapabilityProxy(capName, agentId), `${addonId} ${capName}`).toBeNull()
      expect(warn.mock.lastCall?.[1], `${addonId} ${capName}`).toMatchObject({
        meta: { nodeId: agentId, addonId, capability: capName, reason },
      })
    }
    expect(registry.getSingleton('device-manager')).toBeNull()
    expect(registry.getSingleton('sharing')).toBeNull()
    await register({ addons: [] })
  })

  it('SECURITY: a native capability is per device, and of an addon the hub places on agents', async () => {
    await register({
      addons: [],
      nativeCaps: [
        { capName: 'device-manager', addonId: 'terminal', deviceIds: [9] },
        { capName: 'keychain', addonId: 'terminal', deviceIds: [9] },
        { capName: 'ptz', addonId: 'device-manager', deviceIds: [9] },
        { capName: 'ptz', addonId: 'terminal', deviceIds: [9] },
      ],
    })
    expect(hub.listClusterNativeCapsForDevice(9)).toMatchObject([
      { capName: 'ptz', addonId: 'terminal' },
    ])
    await register({ addons: [] })
  })

  it("SECURITY: another node's server-management answers for that node only, never for the cluster", async () => {
    await register({ addons: [agentRuntimeManifestEntry()] })
    expect(hub.createCapabilityProxy('server-management', agentId)).not.toBeNull()
    expect(registry.getSingleton('server-management')).toBeNull()
    await register({ addons: [] })
  })

  it('a changed manifest is applied to what the node already declared', async () => {
    let manifests: readonly AddonDeclaration[] = manifestsOnTheHub().filter(
      ({ id }) => id !== 'terminal',
    )
    hub.setHubAddonPlacements(() => hubAddonPlacements(manifests))
    await register({ addons: [{ addonId: 'terminal', capabilities: declaredBy('terminal') }] })
    expect(listed('terminal')).toEqual([])
    manifests = manifestsOnTheHub()
    hub.rescreenRemoteNodes()
    expect(listed('terminal')).toEqual(declaredBy('terminal'))
    await register({ addons: [] })
  })

  it('every addon and runner that may be on an agent still speaks for itself', async () => {
    await registerAddons([...PLACED.map(({ id }) => id), ...AGENT_INFRA])
    for (const id of LEGITIMATE) {
      callers.length = 0
      await stamped('records', 'get', id)
      await stamped('keychain', 'resolve', id)
      expect(callers, id).toEqual([id, id])
    }
    expect(LEGITIMATE).toEqual(
      expect.arrayContaining([
        'agent-ui',
        'hub-forwarder',
        'terminal',
        'platform-probe',
        'detection',
        'ai',
        'model-studio',
        'recorder',
      ]),
    )
    expect(warn).not.toHaveBeenCalled()
  })

  it('a grouped runner that registered only itself, before its addons declared anything, is believed', async () => {
    await registerAddons(['detection'])
    await stamped('records', 'get', 'detection')
    await stamped('records', 'get', 'pipeline-runner')
    expect(callers).toEqual(['detection', undefined])
  })

  it('SECURITY: a stamp the hub does not place on agents is dropped, registered or not', async () => {
    await registerAddons([...Object.keys(FORGED), 'pipeline-analytics'])
    for (const [id, reason] of Object.entries(FORGED)) {
      callers.length = 0
      warn.mockClear()
      await stamped('records', 'put', id)
      await stamped('keychain', 'resolve', id)
      expect(callers, id).toEqual([undefined, undefined])
      // Once, though it was refused twice.
      expect(warn, id).toHaveBeenCalledTimes(1)
      expect(warn.mock.lastCall?.[1], id).toMatchObject({
        meta: { senderNodeId: agentId, callerRunnerId: id, asked: 'records.put', reason },
      })
    }
  })

  it('SECURITY: a group with a hub-only member is not believed as a group; its other members are', async () => {
    await registerAddons(['ai', 'model-studio'])
    await stamped('keychain', 'resolve', 'ml')
    await stamped('records', 'get', 'model-studio')
    expect(callers).toEqual([undefined, 'model-studio'])
    expect(warn.mock.lastCall?.[1]).toMatchObject({
      meta: { callerRunnerId: 'ml', reason: 'hub-only-addon' },
    })
    // The only group this touches: a new mixed group must be decided, not discovered.
    const groups = PLACED.map((d) => resolveRunnerId(d, d.id)).filter((id) => MIXED_RUNNERS.has(id))
    expect([...new Set(groups)]).toEqual(['ml'])
  })

  it('a mixed group calling a capability that does not ask for the addon is no warning', async () => {
    registry.registerProvider('device-history', 'the-hub', providerOf(deviceHistoryCapability))
    await registerAddons(['ai', 'model-studio'])
    await stamped('device-history', 'query', 'ml')
    expect(callers).toEqual([undefined])
    expect(warn).not.toHaveBeenCalled()
    // A hub-only addon is never expected from an agent, whatever it calls.
    await stamped('device-history', 'query', 'local-auth')
    expect(warn).toHaveBeenCalledTimes(1)
    registry.unregisterProvider('device-history', 'the-hub')
  })

  it('a refusal line carries no more of the name an agent sent than a name needs', async () => {
    const long = 'x'.repeat(5_000)
    await expect(
      agent.call(HUB_CAP_FWD_ACTION, { capName: 'user-management', method: long, args: {} }),
    ).rejects.toMatchObject({ code: 403 })
    await expect(
      agent.call(HUB_CAP_FWD_ACTION, {
        capName: 'settings-store',
        method: long,
        args: { collection: 'records' },
      }),
    ).rejects.toMatchObject({ code: 403 })
    observeRemotePrivilegeRefused(agentId, `nodes.${long}`)
    expect(warn).toHaveBeenCalledTimes(3)
    for (const line of warn.mock.calls) expect(JSON.stringify(line).length).toBeLessThan(1_000)
  })

  it('an addon of a mixed group on an agent asks the keychain as itself, end to end', async () => {
    await registerAddons(['ai', 'model-studio'])
    const map = new RunnerOfAddon()
    for (const id of ['ai', 'model-studio']) map.record(id, 'ml')
    const agentSide = new LocalChildRegistry({
      server: createLocalTransport().createServer(agentId),
      resolveChildIdForAddon: map.resolve,
      onUnownedCall: createForwardToHub({
        settled: async () => undefined,
        call: (envelope, timeout) => agent.call(HUB_CAP_FWD_ACTION, envelope, { timeout }),
        log: { warn },
      }),
    })
    await agentSide.start()
    const ml = new LocalChildClient({
      nodeId: agentId,
      childId: 'ml',
      caps: [],
      dispatch: async () => null,
    })
    await ml.start()
    try {
      await ml.callOut({
        capName: 'keychain',
        method: 'resolve',
        args: { refs: [] },
        actingAddonId: 'model-studio',
      })
    } finally {
      await ml.close()
      await agentSide.close()
    }
    expect(callers).toEqual(['model-studio'])
    expect(warn).not.toHaveBeenCalled()
  })

  it('SECURITY: an addon this node did not register is not its to speak for', async () => {
    await registerAddons(['terminal'])
    await stamped('records', 'get', 'recorder')
    expect(callers).toEqual([undefined])
    expect(warn.mock.lastCall?.[1]).toMatchObject({
      meta: { callerRunnerId: 'recorder', reason: 'not-registered-by-node' },
    })
  })

  it("the hub's own runners are not limited", async () => {
    await runner.callOut({ capName: 'records', method: 'get', args: {} })
    expect(callers).toEqual(['auth-oidc'])
    expect(warn).not.toHaveBeenCalled()
  })

  it('SECURITY: a sign-in capability an agent declares is not registered, and the agent is acked', async () => {
    const allowed = declaredBy('pipeline-analytics')
    const params = {
      addons: [
        {
          addonId: 'pipeline-analytics',
          capabilities: ['userPasskeys', ...SIGN_IN_PROVIDER_CAPABILITIES, ...allowed],
        },
      ],
      nativeCaps: [
        { capName: 'user-passkeys', addonId: 'pipeline-analytics', deviceIds: [1] },
        { capName: 'ptz', addonId: 'pipeline-analytics', deviceIds: [1] },
      ],
    }
    for (let round = 0; round < 3; round += 1) {
      await expect(register(params)).resolves.toMatchObject({ ok: true })
    }
    const key = `pipeline-analytics@${agentId}`
    expect(registry.getProviderByAddon('user-passkeys', key)).toBeNull()
    expect(registry.getCollection('login-method')).toEqual([])
    expect(hub.createCapabilityProxy('user-passkeys', agentId)).toBeNull()
    expect(hub.listClusterNativeCapsForDevice(1).map((entry) => entry.capName)).toEqual(['ptz'])
    // What it may provide is still there.
    expect(allowed.length).toBeGreaterThan(0)
    expect(listed('pipeline-analytics')).toEqual(allowed)
    // One line per declaration, not per round.
    expect(warn).toHaveBeenCalledTimes(SIGN_IN_PROVIDER_CAPABILITIES.length + 1)
    expect(warn.mock.calls[1]?.[1]).toMatchObject({
      meta: {
        nodeId: agentId,
        addonId: 'pipeline-analytics',
        capability: 'user-management',
        reason: 'sign-in-provider-is-hub-only',
      },
    })
    await register({ addons: [] })
  })

  it('no addon that can run on an agent provides a sign-in capability', () => {
    const placements = hubAddonPlacements(shippedManifests())
    const onAgents = new Set(placements.filter((p) => p.runsOnAgents).map((p) => p.addonId))
    const offending = shippedManifests()
      .filter(({ id }) => onAgents.has(id))
      .filter(({ capabilities }) =>
        (capabilities ?? []).some((cap) =>
          isSignInCapability(typeof cap === 'string' ? cap : cap.name),
        ),
      )
    expect(offending.map(({ id }) => id)).toEqual([])
    expect([...onAgents].toSorted()).toEqual(
      [...PLACED.map(({ id }) => id), ...AGENT_INFRA].toSorted(),
    )
  })

  it('SECURITY: a call that would read as the operator without its stamp is refused from another node', async () => {
    const provider = providerOf(deviceManagerCapability)
    registry.registerProvider('device-manager', 'device-manager', provider)
    const published = hub.broker.createService(
      hubAddonService(
        { initialize: async () => undefined, shutdown: async () => undefined } as never,
        { id: 'device-manager', name: 'Devices', version: '0.0.0', capabilities: [] } as never,
        registry,
        new Map([['device-manager', provider]]),
      ),
    )
    try {
      await agent.waitForServices(['device-manager'], 10_000)
      await registerAddons(['terminal'])
      const args = { deviceId: 1, data: {} }
      const forward = (capName: string, method: string, callerAddonId?: string): Promise<unknown> =>
        agent.call(HUB_CAP_FWD_ACTION, {
          capName,
          method,
          args,
          ...(callerAddonId !== undefined ? { callerAddonId } : {}),
        })
      const refused: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
        ['no stamp', () => forward('device-manager', 'persistConfig')],
        ['a dropped stamp', () => forward('device-manager', 'persistConfig', 'made-up')],
        ['the other spelling', () => forward('deviceManager', 'persistConfig')],
        [
          'the published service',
          () => agent.call('device-manager.device-manager.persistConfig', args),
        ],
        ['the instance rows', () => forward('integrations', 'adoptInstanceRows', 'made-up')],
      ]
      for (const [label, call] of refused) {
        await expect(call(), label).rejects.toMatchObject({
          code: 403,
          type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
          data: { reason: 'caller-not-stated', nodeId: agentId },
        })
      }
      expect(callers).toEqual([])
      expect(warn.mock.calls.map(([, extras]) => extras)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            meta: expect.objectContaining({ path: 'deviceManager.persistConfig', nodeId: agentId }),
          }),
        ]),
      )
      // With its stamp the driver writes as itself, and a read asks for no stamp.
      await forward('device-manager', 'persistConfig', 'terminal')
      await forward('device-manager', 'listAll')
      expect(callers).toEqual(['terminal', undefined])
    } finally {
      await hub.broker.destroyService(published)
      registry.unregisterProvider('device-manager', 'device-manager')
    }
  })

  it("SECURITY: another node cannot reach the settings door of the hub's own addons", async () => {
    const written: unknown[] = []
    const published = hub.broker.createService(
      hubAddonService(
        {
          initialize: async () => undefined,
          shutdown: async () => undefined,
          getDeviceSettings: async () => ({ read: true }),
          updateDeviceSettings: async (...args: readonly unknown[]) => void written.push(args),
        } as never,
        { id: 'with-settings', name: 'Settings', version: '0.0.0', capabilities: [] } as never,
        registry,
        new Map(),
      ),
    )
    try {
      await agent.waitForServices(['with-settings'], 10_000)
      const params = { deviceId: 1, patch: { a: 1 } }
      for (const method of ['getDeviceSettings', 'updateDeviceSettings']) {
        await expect(
          agent.call(`with-settings.settings.${method}`, params),
          method,
        ).rejects.toMatchObject({
          code: 403,
          type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
          data: { reason: 'addon-door-is-hub-only', nodeId: agentId },
        })
      }
      expect(written).toEqual([])
      expect(warn).toHaveBeenCalledTimes(2)
      await hub.broker.call('with-settings.settings.updateDeviceSettings', params)
      expect(written).toHaveLength(1)
    } finally {
      await hub.broker.destroyService(published)
    }
  })

  it('SECURITY: an agent reads the stored config of the addons it may host, and no other', async () => {
    await registerAddons(['recorder', 'local-auth'])
    await expect(agent.call('$hub.getAddonConfig', { addonId: 'recorder' })).resolves.toEqual({})
    for (const [addonId, reason] of [
      ['local-auth', 'hub-only-addon'],
      ['terminal', 'not-registered-by-node'],
      ['made-up', 'unknown-to-hub'],
    ]) {
      await expect(agent.call('$hub.getAddonConfig', { addonId }), addonId).rejects.toMatchObject({
        code: 403,
        data: { reason, nodeId: agentId },
      })
      expect(warn.mock.lastCall?.[1]).toMatchObject({ meta: { nodeId: agentId, addonId, reason } })
    }
    await expect(agent.call('$hub.getSettings', { scope: 'auth' })).rejects.toMatchObject({
      code: 403,
      data: { reason: 'hub-settings-are-hub-only', nodeId: agentId },
    })
    await expect(
      hub.broker.call('$hub.getAddonConfig', { addonId: 'local-auth' }),
    ).resolves.toEqual({})
  })

  it.each([
    [
      'the forward',
      (method: string, args: object) =>
        agent.call(HUB_CAP_FWD_ACTION, {
          capName: 'settings-store',
          method,
          args,
          callerAddonId: 'recorder',
        }),
      'recorder',
    ],
    [
      'the published service',
      (method: string, args: object) =>
        agent.call(`storage-orchestrator.settings-store.${method}`, args),
      'not stated',
    ],
  ])('SECURITY: over %s an agent cannot name a table of the engine', async (_n, call, addonId) => {
    const refused: ReadonlyArray<readonly [string, object]> = [
      ['declareCollection', { collection: 'Records', columns: [] }],
      ['query', { namespace: '', collection: '_record_kinds' }],
      ['transact', { ops: [{ op: 'deleteWhere', collection: 'records', filter: {} }] }],
    ]
    for (const [method, args] of refused) {
      await expect(call(method, args), method).rejects.toMatchObject({
        code: 403,
        type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
        data: { reason: 'reserved-collection', nodeId: agentId },
      })
      expect(warn.mock.lastCall?.[1]).toMatchObject({
        meta: { nodeId: agentId, addonId, path: `settingsStore.${method}` },
      })
    }
    expect(callers).toEqual([])
    await call('query', { collection: 'addon-settings' })
    expect(callers).toHaveLength(1)
  })
})
