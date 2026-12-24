/**
 * `auth.usersWhoSeeDevice` from a forked runner, over the route it takes in production
 * (planning#1499): the runner's tRPC client -> `ipcParentLink` -> `LocalChildClient` -> a real unix
 * socket -> the `LocalChildRegistry` and `onUnownedCall` that `MoleculerService.onModuleInit` builds
 * -> `$core-caps` from `buildCoreCapService` -> the real auth router. Every consumer's own spec
 * injects a fake for this read, which is how a call with no route shipped.
 *
 * The one substitution is the broker's transporter: `Fake` instead of mutual TLS, with a node id of
 * its own so the socket path cannot meet a hub running on this machine. The mesh identity gate goes
 * with it: it admits a certified node to every action used here, so the remote cases below stand for
 * a CERTIFIED agent and what refuses it is the bridge, not the certificate.
 *
 * Disarm: empty `BRIDGED_CORE_PATHS` and the read has no provider; add `auth` to `CORE_NAMESPACES`
 * and the published-actions case fails, and with `coreCallRefusal` unwired too, so does the runner's
 * refusal case; drop `refuseCall` from the `$hub-cap-fwd` wiring and the forwarded case
 * answers; drop `deviceScopeLookup` from the bridge and the accessory case loses its viewer.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import {
  CapabilityRegistry,
  CORE_CAP_SERVICE_NAME,
  HUB_CAP_FWD_ACTION,
  ipcParentLink,
  LocalChildClient,
  staticJwtSigningKey,
} from '@dominevo/server/system'
import { type IScopedLogger, type UserScope, userManagementCapability } from '@dominevo/types'
import { createTRPCClient } from '@trpc/client'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAuthLimiters } from '../api/core/auth-limits.js'
import { createAuthRouter } from '../api/core/auth.router.js'
import { buildCoreCapService, CORE_CAP_REMOTE_FORBIDDEN_TYPE } from '../api/trpc/core-cap-bridge.js'
import { HttpRequestCensus } from '../api/trpc/http-request-census.js'
import { trpcRouter } from '../api/trpc/trpc.middleware.js'
import type { AppRouter } from '../api/trpc/trpc.router.js'
import { AuthService } from '../core/auth/auth.service.js'
import { CapabilityService } from '../core/capability/capability.service.js'
import type { ConfigService } from '../core/config/config.service.js'
import type { EventBusService } from '../core/events/event-bus.service.js'
import type { LoggingService } from '../core/logging/logging.service.js'
import { MoleculerService } from '../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../core/streaming/stream-probe.service.js'

const mesh = vi.hoisted(() => {
  const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  return { hubNodeId: `hub-ar-${id}`, namespace: `auth-read-${id}` }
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

const READ = 'auth.usersWhoSeeDevice'
const CAMERA = 5
const ACCESSORY = 50
/** Below one retry window of the provider-not-registered-yet path (12 x 250 ms). */
const QUICK_MS = 1_500

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === ACCESSORY ? [CAMERA] : []),
  getType: () => 'camera',
  getLocation: () => null,
}

function stored(id: string, isAdmin: boolean, scopes: readonly UserScope[]) {
  return { id, username: id, isAdmin, scopes, disabled: false }
}

const USERS = [
  stored('ann', false, [{ type: 'grants', items: [{ kind: 'device', deviceId: CAMERA }] }]),
  stored('none', false, [{ type: 'grants', items: [] }]),
  stored('root', true, []),
]
const ASKED = ['ann', 'none', 'root', 'ghost']

function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function capabilityRegistry(): CapabilityRegistry {
  const registry = new CapabilityRegistry(quietLogger())
  registry.ready()
  registry.declareCapability(userManagementCapability)
  registry.registerProvider('user-management', 'local-auth', { listUsers: async () => USERS })
  return registry
}

function realAuthRouter(registry: CapabilityRegistry) {
  return trpcRouter({
    auth: createAuthRouter(
      new AuthService({ get: () => undefined }, undefined, staticJwtSigningKey('unit-test-secret')),
      registry,
      null,
      undefined,
      undefined,
      null,
      { limiters: createAuthLimiters() },
    ),
  })
}

/** The hub service, with the collaborators the cap route does not touch stubbed out. */
function hubService(registry: CapabilityRegistry): MoleculerService {
  const eventBus = {
    emit: () => undefined,
    subscribe: () => () => undefined,
    getRecent: () => [],
    attachBroker: () => undefined,
  } as unknown as EventBusService
  const config = {
    get: () => undefined,
    readAddonGlobalStrict: () => ({}),
  } as unknown as ConfigService
  const logging = {
    createLogger: () => quietLogger(),
    writeFromWorker: () => undefined,
  } as unknown as LoggingService
  const capability = new CapabilityService()
  capability.setRegistry(registry)
  return new MoleculerService(
    eventBus,
    config,
    logging,
    capability,
    {} as unknown as StreamProbeService,
  )
}

/** Every auth procedure of the REAL router but the bridged one, so a new one is covered at once. */
function otherAuthPaths(router: ReturnType<typeof realAuthRouter>): readonly string[] {
  return Object.keys(router._def.procedures).filter((path) => path !== READ)
}

async function refusalOf(call: Promise<unknown>): Promise<{ message: string; ms: number }> {
  const startedAt = Date.now()
  try {
    const answer = await call
    return { message: `ANSWERED ${JSON.stringify(answer)}`, ms: Date.now() - startedAt }
  } catch (err) {
    return {
      message: err instanceof Error ? err.message : String(err),
      ms: Date.now() - startedAt,
    }
  }
}

describe('auth.usersWhoSeeDevice over the runner -> hub route', () => {
  const registry = capabilityRegistry()
  const router = realAuthRouter(registry)
  const hub = hubService(registry)
  const runner = new LocalChildClient({
    nodeId: mesh.hubNodeId,
    childId: 'post-analysis',
    caps: [],
    dispatch: async () => null,
  })
  const agent = new ServiceBroker({
    nodeID: 'agent-a',
    namespace: mesh.namespace,
    transporter: 'Fake',
    logger: false,
  })
  const api = createTRPCClient<typeof router>({
    links: [ipcParentLink(() => (input) => runner.callOut(input))],
  })

  beforeAll(async () => {
    await hub.onModuleInit()
    hub.registerCoreCapService(
      // The auth router alone: the bridge walks whatever namespaces the router holds.
      buildCoreCapService(router as unknown as AppRouter, new HttpRequestCensus(), {
        ownNodeId: hub.nodeId,
        deviceScopeLookup: lookup,
      }),
    )
    await runner.start()
    await agent.start()
    await agent.waitForServices([CORE_CAP_SERVICE_NAME, '$hub-cap-fwd'])
  }, 30_000)

  afterAll(async () => {
    await runner.close()
    await agent.stop()
    await hub.onModuleDestroy()
  })

  it('answers the runner with the users who may see the device', async () => {
    await expect(
      api.auth.usersWhoSeeDevice.query({ deviceId: CAMERA, userIds: ASKED }),
    ).resolves.toEqual({ userIds: ['ann', 'root'] })
  })

  it('counts a grant on the parent camera for its accessory, as the API does', async () => {
    await expect(
      api.auth.usersWhoSeeDevice.query({ deviceId: ACCESSORY, userIds: ASKED }),
    ).resolves.toEqual({ userIds: ['ann', 'root'] })
  })

  it('refuses every other auth procedure to the runner, by name and at once', async () => {
    const paths = otherAuthPaths(router)
    // The derivation found the router: sign-in, token minting and a user write are in it.
    expect(paths).toEqual(
      expect.arrayContaining(['auth.login', 'auth.mintSocketTicket', 'auth.extendToken']),
    )
    const refusals = await Promise.all(
      paths.map(async (path) => {
        const method = path.slice('auth.'.length)
        return { path, ...(await refusalOf(runner.callOut({ capName: 'auth', method, args: {} }))) }
      }),
    )
    const wrong = refusals.filter(
      (r) => !r.message.includes(`"${r.path}" is not callable from an addon`) || r.ms > QUICK_MS,
    )
    expect(wrong).toEqual([])
  })

  it('publishes no other auth action on the mesh', () => {
    const service = buildCoreCapService(router as unknown as AppRouter, new HttpRequestCensus())
    expect(Object.keys(service.actions ?? {})).toEqual([READ])
  })

  it('refuses the read to another node that calls the bridge directly', async () => {
    await expect(
      agent.call(`${CORE_CAP_SERVICE_NAME}.${READ}`, { deviceId: CAMERA, userIds: ASKED }),
    ).rejects.toMatchObject({ type: CORE_CAP_REMOTE_FORBIDDEN_TYPE })
  })

  it('refuses the read to another node that forwards it through $hub-cap-fwd', async () => {
    await expect(
      agent.call(HUB_CAP_FWD_ACTION, {
        capName: 'auth',
        method: 'usersWhoSeeDevice',
        args: { deviceId: CAMERA, userIds: ASKED },
      }),
    ).rejects.toMatchObject({ type: CORE_CAP_REMOTE_FORBIDDEN_TYPE })
  })
})
