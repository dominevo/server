/**
 * Another node is refused the capabilities that decide who can sign in, by default (planning#1625).
 *
 * The hub is the real `MoleculerService` and the published service is the one `AddonRegistryService`
 * mounts; the one substitution is the broker's transporter (`Fake`). The mesh identity gate goes with
 * it: it admits a certified node to every published action, so the agent here stands for a CERTIFIED
 * one, and what refuses it is the grant.
 *
 * `REFUSED` names every refused method on purpose. The runtime needs no such list, but a method
 * added to one of these capabilities fails the first case until somebody decides about it.
 *
 * Disarm: make `isRefusedToAgents` answer `false` and both agent refusal cases fail; drop `hooks`
 * from `hubAddonService` and only the published-service one does.
 */
import { readFileSync } from 'node:fs'
import {
  CapabilityRegistry,
  HUB_CAP_FWD_ACTION,
  LocalChildClient,
  setProcessMeshPeerTransportLookup,
} from '@dominevo/server/system'
import {
  authProviderCapability,
  type CapabilityDefinition,
  deviceCredentialsCapability,
  type IScopedLogger,
  liveViewLinkCapability,
  ssoBridgeCapability,
  userManagementCapability,
  userPasskeysCapability,
} from '@dominevo/types'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetRemotePrivilegeObservationForTests,
  CORE_CAP_REMOTE_FORBIDDEN_TYPE,
  setRemotePrivilegeLogSink,
} from '../api/trpc/core-cap-bridge.js'
import { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import { hubAddonPlacements } from '../core/moleculer/agent-caller-stamp.js'
import {
  AGENT_SIGN_IN_GRANT,
  SIGN_IN_REFUSAL_REASON,
} from '../core/moleculer/agent-sign-in-grant.js'
import { hubAddonService } from '../core/moleculer/hub-addon-service.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'
import { manifestsOnTheHub } from './support/shipped-manifests.js'

const mesh = vi.hoisted(() => {
  const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  return { hubNodeId: `hub-sg-${id}`, namespace: `sign-in-grant-${id}` }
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

const CAPS: readonly CapabilityDefinition[] = [
  userManagementCapability,
  userPasskeysCapability,
  ssoBridgeCapability,
  authProviderCapability,
  deviceCredentialsCapability,
  liveViewLinkCapability,
]

const GRANTED = ['user-management.listUsers', 'live-view-link.mint']

/** Every other method, decided one by one. A new method belongs here or in the grant. */
const REFUSED = [
  ...[
    'getAdminBootstrapStatus',
    'createUser',
    'updateUser',
    'setUserDisabled',
    'setUserProfile',
    'renameUser',
    'transferBreakGlass',
    'deleteUser',
    'resetPassword',
    'setUserAccess',
    'validateCredentials',
    'setupTotp',
    'confirmTotp',
    'disableTotp',
    'getTotpStatus',
    'migrateRawSecrets',
    'verifyTotp',
    'oauthIssueCode',
    'oauthExchangeCode',
    'oauthRefresh',
    // Alexa and Google exports only: both run on the hub.
    'oauthVerifyAccessToken',
    'listOauthSessions',
    'revokeOauthSession',
    'listExternalIdentities',
    'findUserByExternalIdentity',
    'unlinkExternalIdentity',
  ].map((method) => `user-management.${method}`),
  ...[
    'beginRegistration',
    'finishRegistration',
    'beginAuthentication',
    'finishAuthentication',
    'beginDiscoverableAuthentication',
    'finishDiscoverableAuthentication',
    'listPasskeys',
    'previewRpIdChange',
    'removePasskey',
    'getSecondFactorPreference',
    'setSecondFactorPreference',
  ].map((method) => `user-passkeys.${method}`),
  'sso-bridge.signBridgeToken',
  'sso-bridge.verifyBridgeToken',
  'auth-provider.validateCredentials',
  'auth-provider.getLoginUrl',
  'auth-provider.handleCallback',
  'auth-provider.validateToken',
  ...[
    'listDeviceCredentials',
    'startEnrollment',
    'revokeDeviceCredential',
    'getDeviceCertificateSettings',
    'setDeviceCertificateSettings',
    'deleteDeviceCredential',
    'getDeviceCaStatus',
    'renameDeviceCredential',
  ].map((method) => `device-credentials.${method}`),
  'live-view-link.mintDeviceToken',
  'live-view-link.revokeDeviceTokens',
  'live-view-link.endGrants',
]

const ALL = CAPS.flatMap((cap) => Object.keys(cap.methods).map((method) => `${cap.name}.${method}`))

function split(path: string): readonly [string, string] {
  const dot = path.indexOf('.')
  return [path.slice(0, dot), path.slice(dot + 1)]
}

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

/** `<cap>.<method>` of every provider call, in order. */
const reached: string[] = []

/** A provider of the whole capability whose methods answer their own path. */
function providerOf(cap: CapabilityDefinition): Record<string, () => Promise<unknown>> {
  return Object.fromEntries(
    Object.keys(cap.methods).map((method) => [
      method,
      async () => {
        const path = `${cap.name}.${method}`
        reached.push(path)
        return [path]
      },
    ]),
  )
}
const providers = new Map<string, unknown>(CAPS.map((cap) => [cap.name, providerOf(cap)]))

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

describe('sign-in capabilities across the mesh', () => {
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  for (const cap of CAPS) {
    registry.declareCapability(cap)
    registry.registerProvider(cap.name, 'local-auth', providers.get(cap.name))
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
    childId: 'export-links',
    caps: [],
    dispatch: async () => null,
  })
  const warn = vi.fn()

  const forward = (path: string, callerAddonId?: string): Promise<unknown> => {
    const [capName, method] = split(path)
    return agent.call(HUB_CAP_FWD_ACTION, { capName, method, args: {}, callerAddonId })
  }
  /** The action the hub publishes for an addon in its own process. */
  const published = (path: string): Promise<unknown> => agent.call(`local-auth.${path}`, {})

  beforeAll(async () => {
    await hub.onModuleInit()
    hub.setHubAddonPlacements(() => hubAddonPlacements(manifestsOnTheHub()))
    setProcessMeshPeerTransportLookup({
      transportOf: () => 'tls',
      isVerifiedPeer: (nodeId) => nodeId === agentId,
    })
    await runner.start()
    hub.broker.createService(
      hubAddonService(
        { initialize: async () => undefined, shutdown: async () => undefined } as never,
        { id: 'local-auth', name: 'Local auth', version: '0.0.0', capabilities: [] } as never,
        registry,
        providers,
      ),
    )
    await agent.start()
    await agent.waitForServices(['$hub', '$hub-cap-fwd', 'local-auth'], 10_000)
  }, 30_000)

  afterAll(async () => {
    setProcessMeshPeerTransportLookup(null)
    __resetRemotePrivilegeObservationForTests()
    await agent.stop()
    await runner.close()
    await hub.onModuleDestroy()
  })

  beforeEach(() => {
    reached.length = 0
    warn.mockClear()
    __resetRemotePrivilegeObservationForTests()
    setRemotePrivilegeLogSink({ warn })
  })

  it('every method of these capabilities is decided: granted to an agent, or refused', () => {
    expect([...GRANTED, ...REFUSED].toSorted()).toEqual(ALL.toSorted())
    const granted = [...AGENT_SIGN_IN_GRANT].flatMap(([cap, methods]) =>
      [...methods].map((method) => `${cap}.${method}`),
    )
    expect(granted.toSorted()).toEqual(GRANTED.toSorted())
    expect([...AGENT_SIGN_IN_GRANT.keys()].toSorted()).toEqual(CAPS.map((c) => c.name).toSorted())
  })

  it.each([
    ['the forward', forward],
    ['the published service', published],
  ])('SECURITY: an agent is refused all the others over %s, and none runs', async (_n, call) => {
    for (const path of REFUSED) {
      const [capability, method] = split(path)
      // A window of its own for each: the lines of one node are bounded (agent-trust.spec.ts).
      __resetRemotePrivilegeObservationForTests()
      setRemotePrivilegeLogSink({ warn })
      await expect(call(path), path).rejects.toMatchObject({
        code: 403,
        type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
        data: { reason: SIGN_IN_REFUSAL_REASON, nodeId: agentId, capability, method },
      })
      expect(warn.mock.lastCall?.[1], path).toMatchObject({
        meta: { nodeId: agentId, capability, method, reason: SIGN_IN_REFUSAL_REASON },
      })
    }
    expect(warn).toHaveBeenCalledTimes(REFUSED.length)
    expect(reached).toEqual([])
  })

  it('SECURITY: another spelling, or a method no capability declares, is no way round', async () => {
    for (const path of [
      'userManagement.createUser',
      'User_Management.createUser',
      'user-management.addedTomorrow',
      'ssoBridge.signBridgeToken',
    ]) {
      await expect(forward(path), path).rejects.toMatchObject({
        type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
      })
    }
    // The published action's own name, passed as a capability: refused by the routing.
    await expect(
      agent.call(HUB_CAP_FWD_ACTION, {
        capName: 'local-auth.user-management',
        method: 'createUser',
        args: {},
      }),
    ).rejects.toThrow()
    expect(reached).toEqual([])
  }, 20_000)

  it('registering and staying connected calls none of them', async () => {
    const acked = await agent.call(
      '$hub.registerNode',
      {
        nodeId: agentId,
        addons: ['net-tools', 'pipeline-analytics'].map((addonId) => ({
          addonId,
          capabilities: [],
        })),
      },
      { nodeID: mesh.hubNodeId },
    )
    expect(acked).toMatchObject({ ok: true })
    await agent.ping(mesh.hubNodeId)
    expect(warn).not.toHaveBeenCalled()
    expect(reached).toEqual([])
  })

  it.each([
    'net-tools',
    'pipeline-analytics',
  ])('%s on an agent still lists the users', async (id) => {
    await expect(forward('user-management.listUsers', id)).resolves.toEqual([
      'user-management.listUsers',
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('an agent still gets every granted method, over both ways', async () => {
    for (const path of GRANTED) {
      await expect(forward(path), path).resolves.toEqual([path])
      await expect(published(path), path).resolves.toEqual([path])
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it("a hub runner and the hub's own process still reach every method", async () => {
    for (const path of ALL) {
      const [capName, method] = split(path)
      // No runner has a route to an `auth-provider` in the hub process, with or without the grant.
      if (capName !== authProviderCapability.name) {
        reached.length = 0
        // A collection capability is routed by its pinned provider, as every addon names it.
        await runner.callOut({ capName, method, args: { addonId: 'local-auth' } })
        expect(reached, `runner ${path}`).toEqual([path])
      }
      reached.length = 0
      await hub.broker.call(`local-auth.${path}`, {})
      expect(reached, `hub ${path}`).toEqual([path])
    }
    expect(warn).not.toHaveBeenCalled()
  })

  /** Pairing runs over HTTP before the agent is on the mesh, so it is proved on its sources. */
  it('pairing names none of these capabilities', () => {
    const sources = [
      '../core/agent/hub-agent-pairing.ts',
      '../core/agent/agent-pairing-http.ts',
      '../api/core/agent-pairing.router.ts',
      '../agent/agent-pairing-routes.ts',
      '../agent/agent-pairing-local.ts',
      '../agent/agent-pairing-store.ts',
      '../../../../packages/system/src/kernel/moleculer/mesh-mtls/pairing/agent-pairing.ts',
      '../../../../packages/system/src/kernel/moleculer/mesh-mtls/pairing/hub-pairing.ts',
      '../../../../packages/system/src/kernel/moleculer/register-node-client.ts',
    ]
    for (const source of sources) {
      const text = readFileSync(new URL(source, import.meta.url), 'utf8')
      for (const { name } of CAPS) {
        const camel = name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
        expect(text.includes(`'${name}'`) || text.includes(`.${camel}.`), source).toBe(false)
      }
    }
  })
})
