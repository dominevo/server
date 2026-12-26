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
 * The seven methods that became internal are not here because no addon calls them. `internal: true`
 * takes a method off the router, not off this path: addon code is trusted, and the generated
 * `AddonApi` type still lists them.
 * What another NODE may call is `agent-sign-in-grant.spec.ts`.
 *
 * Disarm: refuse a method whose access entry says `adminGate` in `createParentUnownedCallHandler`
 * or in `localProviderLink`, and the cases of that route fail.
 */
import { CapabilityRegistry, ipcParentLink, LocalChildClient } from '@dominevo/server/system'
import {
  METHOD_ACCESS_MAP,
  type AddonApi,
  type IScopedLogger,
  userManagementCapability,
} from '@dominevo/types'
import { createTRPCClient } from '@trpc/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHubAddonApi } from '../core/addon/hub-addon-api.js'
import { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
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

function capabilityRegistry(): CapabilityRegistry {
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  registry.declareCapability(userManagementCapability)
  registry.registerProvider('user-management', 'local-auth', provider)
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
  const hub = hubService(capabilityRegistry())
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
  }, 30_000)

  afterAll(async () => {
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
})
