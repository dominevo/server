/**
 * The addons that call `user-management` still get their answer (planning#1625).
 *
 * `oauthVerifyAccessToken` became an administrator's method on the router. The addons that
 * authenticate their own account-link traffic call it through `ctx.api`, which carries no session:
 * a gate on that path would end every linked account. So does the rest of what addons read here
 * (`listUsers`, `listOauthSessions`, `revokeOauthSession`).
 *
 * Both routes are the production ones. Forked: the runner's tRPC client -> `ipcParentLink` ->
 * `LocalChildClient` -> a real unix socket -> the `onUnownedCall` that `MoleculerService` builds.
 * In process: `createHubAddonApi`. The one substitution is the broker's transporter (`Fake`).
 *
 * The seven internal methods (no addon calls them) stop at the hub's own processes. A paired agent
 * has two ways to a hub capability, and neither serves them: the forward (`$hub-cap-fwd`) refuses
 * them, and the service an in-process addon publishes on the mesh does not carry them. The remote
 * cases stand for a CERTIFIED agent: the mesh identity gate admits it to every published action.
 *
 * Disarm: refuse a method whose access entry says `adminGate` in `createParentUnownedCallHandler`
 * or in `localProviderLink`, and the cases of that route fail. Make `isHubOnlyMethod` answer
 * `false`, and both agent refusal cases fail.
 */
import {
  CapabilityRegistry,
  HUB_CAP_FWD_ACTION,
  ipcParentLink,
  LocalChildClient,
} from '@dominevo/server/system'
import {
  METHOD_ACCESS_MAP,
  type AddonApi,
  type IScopedLogger,
  userManagementCapability,
} from '@dominevo/types'
import { createTRPCClient } from '@trpc/client'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CORE_CAP_REMOTE_FORBIDDEN_TYPE } from '../api/trpc/core-cap-bridge.js'
import { createHubAddonApi } from '../core/addon/hub-addon-api.js'
import { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import { hubAddonService } from '../core/moleculer/hub-only-methods.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'

const mesh = vi.hoisted(() => {
  const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  return { hubNodeId: `hub-um-${id}`, namespace: `um-callers-${id}` }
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

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const VERIFIED = { userId: 'u-1', username: 'ann', scopes: [], integrationId: 'speaker' }
const USERS = [{ id: 'u-1', username: 'ann', isAdmin: false }]
const LINKS = [{ id: 'link-1', userId: 'u-1' }]

const provider = {
  oauthVerifyAccessToken: async (input: { token: string }) =>
    input.token === 'good' ? VERIFIED : null,
  listUsers: async () => USERS,
  listOauthSessions: async () => LINKS,
  revokeOauthSession: async (input: { id: string }) => ({ success: input.id === 'link-1' }),
}

/** What must never answer another node. Named here so a lost `internal` flag fails this spec. */
const HUB_ONLY = [
  'validateCredentials',
  'setupTotp',
  'confirmTotp',
  'verifyTotp',
  'oauthIssueCode',
  'oauthExchangeCode',
  'oauthRefresh',
]
const reached: string[] = []
const hubOnlyProvider = Object.fromEntries(
  HUB_ONLY.map((method) => [
    method,
    async () => {
      reached.push(method)
      return { reached: method }
    },
  ]),
)
const fullProvider = { ...provider, ...hubOnlyProvider }

function capabilityRegistry(): CapabilityRegistry {
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  registry.declareCapability(userManagementCapability)
  registry.registerProvider('user-management', 'local-auth', fullProvider)
  return registry
}

/** The hub service, with the collaborators the cap route does not touch stubbed out. */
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

type UserManagementApi = Pick<AddonApi, 'userManagement'>

describe('user-management answers the addons that call it', () => {
  const registry = capabilityRegistry()
  const hub = hubService(registry)
  const agent = new ServiceBroker({
    nodeID: `agent-${mesh.hubNodeId}`,
    namespace: mesh.namespace,
    transporter: 'Fake',
    logger: false,
  })
  const forward = (capName: string, method: string, args: unknown): Promise<unknown> =>
    agent.call(HUB_CAP_FWD_ACTION, { capName, method, args })
  /** The action an in-process addon's service publishes for a cap method. */
  const direct = (method: string, args: unknown): Promise<unknown> =>
    agent.call(`local-auth.user-management.${method}`, args)
  const runner = new LocalChildClient({
    nodeId: mesh.hubNodeId,
    childId: 'export-links',
    caps: [],
    dispatch: async () => null,
  })
  // Documented boundary, as `addon-context-factory` types the same client for a runner.
  const forked: unknown = createTRPCClient({
    links: [ipcParentLink(() => (input) => runner.callOut(input))],
  })
  const routes: ReadonlyArray<readonly [string, UserManagementApi]> = [
    ['a forked addon', forked as AddonApi],
    [
      'an in-process addon',
      createHubAddonApi({
        resolver: { getByName: (cap) => (cap === 'user-management' ? provider : null) },
        callerAddonId: 'calendars',
        links: [],
        logger,
      }),
    ],
  ]

  beforeAll(async () => {
    await hub.onModuleInit()
    await runner.start()
    hub.broker.createService(
      hubAddonService(
        { initialize: async () => undefined, shutdown: async () => undefined } as never,
        {
          id: 'local-auth',
          name: 'Local auth',
          version: '0.0.0',
          capabilities: [{ name: 'user-management' }],
        } as never,
        registry,
        new Map<string, unknown>([['user-management', fullProvider]]),
      ),
    )
    await agent.start()
    await agent.waitForServices(['$hub-cap-fwd', 'local-auth'], 10_000)
  }, 30_000)

  afterAll(async () => {
    await agent.stop()
    await runner.close()
    await hub.onModuleDestroy()
  })

  it('is about methods the router keeps for an administrator', () => {
    for (const method of Object.keys(provider)) {
      expect(METHOD_ACCESS_MAP[`userManagement.${method}`], method).toMatchObject({
        adminGate: true,
      })
    }
  })

  describe.each(routes)('%s', (_name, api) => {
    it('verifies an account-link token, and learns when one is not valid', async () => {
      await expect(
        api.userManagement.oauthVerifyAccessToken.query({ token: 'good' }),
      ).resolves.toEqual(VERIFIED)
      await expect(
        api.userManagement.oauthVerifyAccessToken.query({ token: 'other' }),
      ).resolves.toBeNull()
    })

    it('lists the users and the account links, and revokes a link', async () => {
      await expect(api.userManagement.listUsers.query()).resolves.toEqual(USERS)
      await expect(api.userManagement.listOauthSessions.query()).resolves.toEqual(LINKS)
      await expect(api.userManagement.revokeOauthSession.mutate({ id: 'link-1' })).resolves.toEqual(
        { success: true },
      )
    })
  })
  it('the internal methods are exactly the ones named here', () => {
    const internal = Object.entries(userManagementCapability.methods)
      .filter(([, method]) => 'internal' in method && method.internal === true)
      .map(([name]) => name)
    expect(internal.sort()).toEqual([...HUB_ONLY].sort())
  })

  it("a hub addon's runner still reaches an internal method: only other nodes are refused", async () => {
    await expect(
      runner.callOut({ capName: 'user-management', method: 'verifyTotp', args: {} }),
    ).resolves.toEqual({ reached: 'verifyTotp' })
  })

  describe('from a paired agent', () => {
    it.each(HUB_ONLY)('SECURITY: %s is refused when it is forwarded', async (method) => {
      reached.length = 0
      for (const capName of ['user-management', 'userManagement']) {
        await expect(forward(capName, method, {}), capName).rejects.toMatchObject({
          code: 403,
          type: CORE_CAP_REMOTE_FORBIDDEN_TYPE,
        })
      }
      expect(reached).toEqual([])
    })

    it.each(HUB_ONLY)('SECURITY: %s is not an action the agent can call', async (method) => {
      reached.length = 0
      await expect(direct(method, {})).rejects.toMatchObject({ type: 'SERVICE_NOT_FOUND' })
      expect(reached).toEqual([])
    })

    it.each([
      ['the forward', (method: string, args: unknown) => forward('user-management', method, args)],
      ['the published service', direct],
    ])('the four methods addons call still answer, over %s', async (_name, call) => {
      await expect(call('oauthVerifyAccessToken', { token: 'good' })).resolves.toEqual(VERIFIED)
      await expect(call('listUsers', {})).resolves.toEqual(USERS)
      await expect(call('listOauthSessions', {})).resolves.toEqual(LINKS)
      await expect(call('revokeOauthSession', { id: 'link-1' })).resolves.toEqual({ success: true })
    })
  })
})
