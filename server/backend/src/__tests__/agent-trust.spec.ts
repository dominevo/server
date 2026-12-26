/**
 * A node somebody else controls cannot speak for addons it does not host, provide a sign-in
 * capability, or name a table of the storage engine (planning#1626).
 *
 * The hub is the real `MoleculerService`; the broker's transporter is `Fake`, and with it goes the
 * certificate gate, so the agent here stands for a CERTIFIED node. The placements come from the
 * manifests this repository ships.
 *
 * Disarm: let `agentStampRefusal` answer `null` for what a node registered and the forged stamps
 * reach the provider; let `withoutSignInProviders` return its input and the provider cases fail;
 * let `reservedCollectionRefusal` answer `null` and the settings-store cases fail.
 */
import {
  CapabilityRegistry,
  createLocalTransport,
  HUB_CAP_FWD_ACTION,
  LocalChildClient,
  LocalChildRegistry,
  RunnerOfAddon,
  setProcessMeshPeerTransportLookup,
} from '@dominevo/server/system'
import type { RegisterNodeParams } from '@dominevo/server/system'
import {
  type CapabilityDefinition,
  type IScopedLogger,
  keychainCapability,
  loginMethodCapability,
  recordsCapability,
  resolveAddonPlacement,
  resolveRunnerId,
  settingsStoreCapability,
  userPasskeysCapability,
} from '@dominevo/types'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetRemotePrivilegeObservationForTests,
  CORE_CAP_REMOTE_FORBIDDEN_TYPE,
  setRemotePrivilegeLogSink,
} from '../api/trpc/core-cap-bridge.js'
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
const CAPS: readonly CapabilityDefinition[] = [
  ...STAMPED,
  settingsStoreCapability,
  userPasskeysCapability,
  loginMethodCapability,
]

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
  for (const cap of CAPS) registry.declareCapability(cap)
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
    const params = {
      addons: [
        {
          addonId: 'pipeline-analytics',
          capabilities: ['userPasskeys', ...SIGN_IN_PROVIDER_CAPABILITIES, 'records'],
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
    expect(registry.getProviderByAddon('records', key)).not.toBeNull()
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
