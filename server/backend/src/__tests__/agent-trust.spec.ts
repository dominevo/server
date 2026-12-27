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
  BRIDGED_CORE_PATHS,
  __resetRemotePrivilegeObservationForTests,
  buildCoreCapService,
  CORE_CAP_REMOTE_FORBIDDEN_TYPE,
  isCoreServiceCall,
  observeRemotePrivilegeRefused,
  REMOTE_PRIVILEGE_ALLOWLIST,
  setRemotePrivilegeLogSink,
} from '../api/trpc/core-cap-bridge.js'
import { HttpRequestCensus } from '../api/trpc/http-request-census.js'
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
import { coreCallersInSource } from './support/core-callers.js'
import { answersLogLines, realProcedures, whoCallsRouter } from './support/core-router.js'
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

  describe('a core call another node makes through the forward (planning#1559)', () => {
    const census = new HttpRequestCensus()
    const kebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    const corePaths = realProcedures()
      .filter(({ type }) => type !== 'subscription')
      .map(({ path }) => path)
      .filter((path) => !BRIDGED_CORE_PATHS.has(path))
      .filter((path) => isCoreServiceCall(path.split('.')[0] ?? '', path.split('.')[1] ?? ''))
    const forward = (path: string, more: object = {}, options: object = {}): Promise<unknown> => {
      const [namespace = '', method = ''] = path.split('.')
      const params = { capName: kebab(namespace), method, args: {}, ...more }
      return agent.call(HUB_CAP_FWD_ACTION, params, options)
    }

    beforeAll(async () => {
      hub.registerCoreCapService(
        buildCoreCapService(whoCallsRouter(), census, {
          ownNodeId: mesh.hubNodeId,
          deviceScopeLookup: {
            getAncestors: () => [],
            getType: () => null,
            getLocation: () => null,
          },
        }),
      )
      await agent.waitForServices(['$core-caps'], 10_000)
    })

    const NOTIFICATION_UPDATES = ['addons.updatePackage', 'serverManagement.applyServerUpdate']
    /** `REFUSAL_LOG_KEYS_PER_SCOPE`: distinct lines of one node in a window. */
    const LINES_PER_NODE = 20

    /** What addons on agents call through the hub, beside the paths of the grant list. */
    const CALLED_BY_AGENTS = [
      'integrations.adoptInstanceRows',
      'integrations.update',
      'streamProbe.probe',
      'streamProbe.probeField',
      'networkQuality.getDeviceStats',
      'capabilities.getCapability',
      'nodes.directory',
      'nodes.getNodeAddons',
      'nodes.listAddonEventKinds',
      'serverManagement.getServerPackageStatus',
      'clusterUpdate.getClusterUpdateJob',
    ]

    it('every path the addons of an agent call today still answers, as the node that called', async () => {
      await registerAddons(['recorder'])
      expect(CALLED_BY_AGENTS.filter((path) => !corePaths.includes(path))).toEqual([])
      expect(CALLED_BY_AGENTS.filter((path) => REMOTE_PRIVILEGE_ALLOWLIST.has(path))).toEqual([])
      for (const path of [...CALLED_BY_AGENTS, ...REMOTE_PRIVILEGE_ALLOWLIST]) {
        const answer = forward(path, { callerAddonId: 'recorder' })
        await expect(answer, path).resolves.toBe(`node:${agentId}`)
      }
      const reported = warn.mock.calls.map(([, extras]) => Reflect.get(Object(extras), 'meta'))
      expect(reported.map((meta) => meta.path)).toEqual(CALLED_BY_AGENTS)
      expect(reported[0]).toEqual({
        nodeId: agentId,
        principal: `node:${agentId}`,
        path: CALLED_BY_AGENTS[0],
        addonId: 'recorder',
        addonBelieved: true,
      })
    })

    /**
     * What acts on the installation: installs, updates, restarts, deploys. The verbs pick them out of
     * the real router, so a new one is refused here or named in `OWN_RULE`.
     */
    const ACTS_ON_THE_INSTALLATION =
      /^(addons|nodes|serverManagement|clusterUpdate)\.(un)?(install|update|apply|rollback|restart|deploy|shutdown|reload|retry|start|cancel)/
    const OWN_RULE: Readonly<Record<string, string>> = {
      'addons.updatePackage': 'pipeline-analytics, the update button of a notification, only',
      'serverManagement.applyServerUpdate':
        'pipeline-analytics, the update button of a notification, only',
      'addons.restartAddon': 'BaseAddon, after a setting that needs a restart: its own addon only',
      'addons.applyAutoUpdateToAll': 'a setting',
    }
    /**
     * Every other way to the log store: by the name of the method, or by lines in its answer. A new
     * one is refused here or named in `NOT_THE_LOG_STORE`.
     */
    const logPaths = corePaths.filter(
      (path) =>
        /[lL]ogs?(ging|Level)?(?![a-z])/.test(path.split('.')[1] ?? '') || answersLogLines(path),
    )
    const NOT_THE_LOG_STORE: Readonly<Record<string, string>> = {
      'system.getLoggingSettings': 'the levels, not the lines; on the grant of the direct calls',
      'system.setLoggingSettings': 'a setting',
      'nodes.setProcessLogLevel': 'a setting',
    }
    const refusedPaths = corePaths.filter(
      (path) =>
        /^(logs|addonSettingsRaw)\./.test(path) ||
        (logPaths.includes(path) && !(path in NOT_THE_LOG_STORE)) ||
        (ACTS_ON_THE_INSTALLATION.test(path) && !(path in OWN_RULE)),
    )

    it('SECURITY: what acts on the installation, the log store and raw settings are refused', async () => {
      await registerAddons(['recorder'])
      expect(Object.keys(OWN_RULE).filter((path) => !corePaths.includes(path))).toEqual([])
      expect(Object.keys(NOT_THE_LOG_STORE).filter((path) => !logPaths.includes(path))).toEqual([])
      expect(refusedPaths).toEqual(
        expect.arrayContaining([
          'logs.query',
          'system.readLogs',
          'addons.getLogs',
          'nodes.restartNode',
        ]),
      )
      for (const path of refusedPaths) {
        for (const capName of [path.split('.')[0], kebab(path.split('.')[0] ?? '')]) {
          const answer = forward(path, { capName, callerAddonId: 'recorder' })
          await expect(answer, path).rejects.toMatchObject({
            code: 403,
            type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
            data: { reason: 'operator-method-is-hub-only', nodeId: agentId },
          })
        }
        // The hub's own runners are served as before.
        const [namespace = '', method = ''] = path.split('.')
        const own = runner.callOut({ capName: kebab(namespace), method, args: {} })
        await expect(own, path).resolves.toBe('mesh')
      }
      expect(warn).toHaveBeenCalledTimes(refusedPaths.length)
    })

    it('SECURITY: the names a node makes up fill neither the log nor the memory of the hub', async () => {
      const names = Array.from({ length: LINES_PER_NODE * 3 }, (_, i) => `made-up-${i}`)
      for (const capName of ['logs', 'addon-settings-raw', 'user-management']) {
        for (const name of names) {
          const answer = agent.call(HUB_CAP_FWD_ACTION, { capName, method: name, args: {} })
          await expect(answer, `${capName}.${name}`).rejects.toMatchObject({ code: 403 })
        }
      }
      expect(warn).toHaveBeenCalledTimes(LINES_PER_NODE)
      // They hide nothing either: a refusal with a name the hub knows has its own lines.
      for (const path of [...NOTIFICATION_UPDATES, 'addons.restartAddon', 'nodes.restartNode']) {
        await expect(forward(path, { args: { version: '1.2.3' } }), path).rejects.toMatchObject({
          code: 403,
        })
        expect(Reflect.get(Object(warn.mock.lastCall?.[1]), 'meta'), path).toMatchObject({ path })
      }
    })

    it('the refusals are those paths and no others', async () => {
      await registerAddons(['recorder'])
      const ofOneAddon = ['addons.restartAddon', ...NOTIFICATION_UPDATES]
      const open = corePaths.filter(
        (path) => !refusedPaths.includes(path) && !ofOneAddon.includes(path),
      )
      expect(open.length).toBeGreaterThan(CALLED_BY_AGENTS.length)
      for (const path of open) {
        const answer = forward(path, { callerAddonId: 'recorder' })
        await expect(answer, path).resolves.toBe(`node:${agentId}`)
      }
    })

    it('what is bridged by path is for the runners of the hub: refused to an agent by name', async () => {
      await registerAddons(['recorder'])
      expect(BRIDGED_CORE_PATHS.size).toBeGreaterThan(0)
      for (const path of BRIDGED_CORE_PATHS) {
        await expect(forward(path, { callerAddonId: 'recorder' }), path).rejects.toThrow(
          `"${path}" is not callable from another node`,
        )
      }
    })

    it('no addon that may run on an agent calls a path refused here', () => {
      const callers = coreCallersInSource(refusedPaths)
      const onAgents = new Set([...PLACED.map(({ id }) => id), ...AGENT_INFRA])
      expect(callers.filter(({ addonId }) => addonId === null || onAgents.has(addonId))).toEqual([])
      // The scan sees something: these two run on the hub only.
      expect(callers.map(({ addonId }) => addonId).sort()).toEqual(['composer', 'core-blocks'])
    })

    it('SECURITY: an update is carried for the button of a notification, and for nothing else', async () => {
      await registerAddons(['recorder', 'pipeline-analytics'])
      const button: Readonly<Record<string, object>> = {
        'addons.updatePackage': { name: '@dominevo/addon-recorder' },
        'serverManagement.applyServerUpdate': {},
      }
      for (const path of NOTIFICATION_UPDATES) {
        const update = (callerAddonId: string | undefined, more: object): Promise<unknown> =>
          forward(path, {
            args: { ...button[path], ...more },
            ...(callerAddonId ? { callerAddonId } : {}),
          })
        await expect(update('pipeline-analytics', {}), path).resolves.toBe(`node:${agentId}`)
        const refused: ReadonlyArray<readonly [string | undefined, object]> = [
          ['pipeline-analytics', { version: '1.2.3' }],
          ['pipeline-analytics', { version: 'latest' }],
          ['pipeline-analytics', { acknowledgeRefusals: true }],
          ['pipeline-analytics', { addedLater: 1 }],
          ['recorder', {}],
          // On agents, but this node did not register it.
          ['net-tools', {}],
          [undefined, {}],
        ]
        for (const [caller, more] of refused) {
          await expect(
            update(caller, more),
            JSON.stringify([path, caller, more]),
          ).rejects.toMatchObject({
            code: 403,
            type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
            data: { reason: 'not-a-notification-update', nodeId: agentId },
          })
        }
        // A button names the node to update, and that is carried too.
        await expect(
          update('pipeline-analytics', { nodeId: mesh.hubNodeId }),
          `${path} on the hub`,
        ).resolves.toBe(`node:${agentId}`)
        // Another node is named the same way: where that call goes is the routing's to say.
        const other = await update('pipeline-analytics', { nodeId: 'agent-other' }).catch(
          (err: unknown) => err,
        )
        expect(Reflect.get(Object(other), 'type'), path).not.toBe(CORE_CAP_REMOTE_FORBIDDEN_TYPE)
      }
    })

    it('the buttons of a notification send what is carried, and no other addon asks', () => {
      const calls = coreCallersInSource(NOTIFICATION_UPDATES)
      expect(calls.map(({ addonId, path, inputKeys }) => [addonId, path, inputKeys])).toEqual([
        ['pipeline-analytics', 'addons.updatePackage', ['name', 'nodeId']],
        ['pipeline-analytics', 'serverManagement.applyServerUpdate', ['nodeId']],
      ])
    })

    it('SECURITY: an addon restarts itself through the forward, and no other addon', async () => {
      const mixed = shippedManifests().find(
        (d) => PLACED.includes(d) && MIXED_RUNNERS.has(resolveRunnerId(d, d.id)),
      )
      await registerAddons(['recorder', 'terminal', 'motion-wasm', ...(mixed ? [mixed.id] : [])])
      const restart = (callerAddonId: string | undefined, args: object): Promise<unknown> =>
        forward('addons.restartAddon', { args, ...(callerAddonId ? { callerAddonId } : {}) })
      const allowed: ReadonlyArray<readonly [string, object]> = [
        ['recorder', { addonId: 'recorder' }],
        // A grouped addon is stamped with its runner.
        ['detection', { addonId: 'motion-wasm' }],
        ...(mixed ? [[resolveRunnerId(mixed, mixed.id), { addonId: mixed.id }] as const] : []),
      ]
      for (const [caller, args] of allowed) {
        await expect(restart(caller, args), caller).resolves.toBe(`node:${agentId}`)
      }
      const refused: ReadonlyArray<readonly [string | undefined, object]> = [
        ['recorder', { addonId: 'terminal' }],
        ['recorder', { addonId: 'local-auth' }],
        ['recorder', {}],
        ['recorder', { addonId: 'recorder', nodeId: 'agent-other' }],
        ['detection', { addonId: 'recorder' }],
        ['local-auth', { addonId: 'local-auth' }],
        // On agents, but this node did not register it.
        ['net-tools', { addonId: 'net-tools' }],
        [undefined, { addonId: 'recorder' }],
      ]
      for (const [caller, args] of refused) {
        await expect(restart(caller, args), JSON.stringify([caller, args])).rejects.toMatchObject({
          code: 403,
          type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
          data: { reason: 'not-its-own-addon', nodeId: agentId },
        })
      }
    })

    it('one line per node, addon and path; a call of the hub itself is no line', async () => {
      await registerAddons(['recorder', 'terminal'])
      for (const callerAddonId of ['recorder', 'recorder', 'terminal', 'terminal']) {
        await forward('nodes.directory', { callerAddonId })
      }
      await forward('nodes.directory')
      await forward('nodes.topology', { callerAddonId: 'recorder' })
      await expect(hub.broker.call('$core-caps.nodes.getNodeAddons')).resolves.toBe('mesh')
      expect(
        warn.mock.calls.map(([, extras]) => Reflect.get(Object(extras), 'meta').addonId),
      ).toEqual(['recorder', 'terminal', 'not stated'])
    })

    it('the census counts it for the node that sent it, with its addon', async () => {
      await registerAddons(['recorder'])
      census.arm(60_000)
      await forward('nodes.directory', { callerAddonId: 'recorder' })
      expect(census.snapshot().groups.map(({ principal }) => principal)).toEqual([
        `node:${agentId} via $hub-cap-fwd recorder`,
      ])
    })

    it('SECURITY: the node is the one that sent the call, whatever the call says', async () => {
      const claim = { nodeId: mesh.hubNodeId, addonId: 'recorder', addonBelieved: true }
      const said = { meta: { forwardedFrom: { ...claim, nodeId: 'agent-other' } } }
      await expect(
        forward('nodes.directory', { forwardedFrom: claim, args: { forwardedFrom: claim } }, said),
      ).resolves.toBe(`node:${agentId}`)
      // Directly, the claim opens nothing and changes no name, nor what is written about the call.
      warn.mockClear()
      census.arm(60_000)
      await expect(agent.call('$core-caps.nodes.topology', {}, said)).resolves.toBe(
        `node:${agentId}`,
      )
      await expect(
        agent.call('$core-caps.nodes.directory', {}, { meta: { forwardedFrom: claim } }),
      ).rejects.toMatchObject({ type: CORE_CAP_REMOTE_FORBIDDEN_TYPE })
      await expect(agent.call('$core-caps.nodes.directory', {}, said)).rejects.toMatchObject({
        type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
      })
      const written = [census.snapshot().groups.map((g) => g.principal), warn.mock.calls]
      expect(written[0]).not.toEqual([])
      expect(JSON.stringify(written)).not.toContain('agent-other')
      // A child of the hub writes it into the frame itself: it stays the hub's own call.
      const channel: { request(frame: object): Promise<unknown> } = Reflect.get(runner, 'channel')
      const fromChild = await channel.request({
        kind: 'cap-call-out',
        capName: 'nodes',
        method: 'directory',
        args: { forwardedFrom: said.meta.forwardedFrom },
        forwardedFrom: said.meta.forwardedFrom,
        meta: said.meta,
      })
      expect(fromChild).toBe('mesh')
    })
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
