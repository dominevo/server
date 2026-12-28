/**
 * The chat's reads of the home over the route they take in production (planning#1665): the AI
 * addon's runner -> a real unix socket -> the hub's `MoleculerService` -> `$core-caps` -> the REAL
 * app router (`mcp.functionsFor` / `mcp.callFor`) -> `home-read` -> the caps that own the data, each
 * in a runner of its own behind the same sockets. And the other way: what the app asks of
 * `ai-assist`, from the router into that addon's runner.
 *
 * As in `auth-read-bridge.spec.ts`, the one substitution is the broker's transporter (`Fake`), so
 * the remote cases stand for a CERTIFIED agent and what refuses it is the bridge.
 *
 * Disarm: take the two paths out of `BRIDGED_CORE_PATHS` -> the runner is not answered; add `mcp` to
 * `CORE_NAMESPACES` -> `listTools` answers and is published; drop `BRIDGED_CORE_PATHS` from
 * `remoteForwardRefusal` -> only `assertHubItself` is left for the forwarded case, and its message
 * is not the bridge's; empty `assertHubItself` -> the administrator is answered.
 */
import {
  CapabilityRegistry,
  CORE_CAP_SERVICE_NAME,
  type DeviceScopeLookup,
  HUB_CAP_FWD_ACTION,
  ipcParentLink,
  LocalChildClient,
} from '@dominevo/server/system'
import {
  AI_ASSIST_FEATURE,
  aiAssistCapability,
  ALL_CAPABILITY_DEFINITIONS,
  type AppRouter as AddonAppRouter,
  type CalendarEvent,
  DeviceType,
  type GrantItem,
} from '@dominevo/types'
import { createTRPCClient } from '@trpc/client'
import { ServiceBroker } from 'moleculer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildCoreCapService, CORE_CAP_REMOTE_FORBIDDEN_TYPE } from '../api/trpc/core-cap-bridge.js'
import { HttpRequestCensus } from '../api/trpc/http-request-census.js'
import type { AuthenticatedAgent, TrpcContext } from '../api/trpc/trpc.context.js'
import { createCallerFactory } from '../api/trpc/trpc.middleware.js'
import { buildAppRouter } from '../api/trpc/trpc.router.js'
import { createPersonTickets } from '../auth/person-tickets.js'
import { forecastOf, HOME_PLACE } from '../core/home-read/__tests__/made-up-home.js'
import { installPolicy, removePolicy } from './feature-policy-fixture.js'
import { inertRouterServices } from './support/core-router.js'
import { hubService, quietLogger, refusalOf } from './support/runner-to-hub.js'

const mesh = vi.hoisted(() => {
  const id = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  return { hubNodeId: `hub-mp-${id}`, namespace: `mcp-person-${id}` }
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

const HERS = 1
const OTHER = 2
/** Below one retry window of the provider-not-registered-yet path (12 x 250 ms). */
const QUICK_MS = 1_500
const DOORS = ['mcp.functionsFor', 'mcp.callFor']

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => ([HERS, OTHER].includes(id) ? 'camera' : null),
  getLocation: () => null,
}

const camera = (id: number, name: string) => ({
  id,
  stableId: `s${id}`,
  addonId: 'provider',
  name,
  type: DeviceType.Camera,
  location: null,
  areaId: null,
  online: true,
  disabled: false,
  isCamera: true,
  parentDeviceId: null,
  linkDeviceId: null,
  features: [],
  config: {},
  metadata: null,
})
const FLEET = [camera(HERS, 'Her camera'), camera(OTHER, 'Another camera')]
const EVENT: CalendarEvent = {
  id: 'e',
  calendarId: 'c',
  title: 'Dentist',
  startMs: Date.now(),
  endMs: Date.now() + 1,
}

/** What the owners of the data answer, each from its own process. */
const OWNERS: Readonly<Record<string, unknown>> = {
  'device-manager.listAll': FLEET,
  'device-manager.listAreas': [],
  'device-manager.listDeviceIdsByCaps': [],
  'device-manager.getDeviceStatusAggregateBatch': {},
  'pipeline-analytics.searchEvents': {
    window: { sinceMs: 0, untilMs: 1 },
    tracks: [],
    tracksTruncated: 0,
    moreTracksAvailable: false,
    events: { state: 'not-asked' },
    linksUnavailable: null,
    unavailable: {},
  },
  'calendars-read.listEventsChecked': { events: [EVENT], unread: [] },
  'weather-forecast.getForecast': forecastOf(HOME_PLACE),
  'snapshot.getSnapshotLinks': [
    {
      deviceId: HERS,
      url: '/snapshot/1?sig=signed-for-her',
      capturedAt: Date.now(),
      ageMs: 0,
      expiresAt: Date.now() + 120_000,
      width: null,
      neverCaptured: false,
      sleeping: false,
      stateReason: null,
      battery: false,
    },
  ],
}
const OWNER_CAPS = [
  'device-manager',
  'pipeline-analytics',
  'calendars-read',
  'weather-forecast',
  'snapshot',
]

const person = (id: string, items: GrantItem[], over: Partial<AuthenticatedAgent> = {}) => ({
  id,
  username: id,
  isAdmin: false,
  permissions: { isAdmin: false, allowedProviders: '*' as const, allowedDevices: {} },
  isApiKey: false,
  interactive: true,
  userDelegated: true,
  scopes: [{ type: 'grants' as const, items }],
  ...over,
})
const ann: AuthenticatedAgent = person('u-ann', [
  { kind: 'device', deviceId: HERS },
  { kind: 'feature', featureId: 'calendars.view', effect: 'grant' },
])
const admin: AuthenticatedAgent = person('u-admin', [], { isAdmin: true, scopes: ['*'] })

function capabilityRegistry(): CapabilityRegistry {
  const registry = new CapabilityRegistry(quietLogger())
  registry.ready()
  const wanted = new Set([...OWNER_CAPS, aiAssistCapability.name])
  for (const cap of ALL_CAPABILITY_DEFINITIONS) {
    if (wanted.has(cap.name)) registry.declareCapability(cap)
  }
  return registry
}

const singleton = (capName: string) => ({ capName, mode: 'singleton' as const })

describe('the chat reads the home over the runner -> hub route', () => {
  const registry = capabilityRegistry()
  const hub = hubService(registry)
  const tickets = createPersonTickets()
  const router = buildAppRouter(
    inertRouterServices({ capabilityRegistry: registry, moleculer: hub, personTickets: tickets }),
  )
  const asked: { readonly path: string; readonly args: unknown }[] = []
  /** The AI addon's runner: it asks the hub, and serves `ai-assist`. */
  const ai = new LocalChildClient({
    nodeId: mesh.hubNodeId,
    childId: 'ai',
    caps: [singleton(aiAssistCapability.name)],
    dispatch: async ({ capName, method, args }) => {
      asked.push({ path: `${capName}.${method}`, args })
      return null
    },
  })
  const owners = OWNER_CAPS.map(
    (capName) =>
      new LocalChildClient({
        nodeId: mesh.hubNodeId,
        childId: `owner-${capName}`,
        caps: [singleton(capName)],
        dispatch: async ({ method }) => {
          const answer = OWNERS[`${capName}.${method}`]
          if (answer === undefined) throw new Error(`${capName}.${method} was not expected`)
          return answer
        },
      }),
  )
  const agent = new ServiceBroker({
    nodeID: 'agent-a',
    namespace: mesh.namespace,
    transporter: 'Fake',
    logger: false,
  })
  const api = createTRPCClient<AddonAppRouter>({
    links: [ipcParentLink(() => (input) => ai.callOut(input))],
  })
  const contextOf = (user: AuthenticatedAgent): TrpcContext => ({
    user,
    deviceScopeLookup: lookup,
    deviceFleet: () => FLEET,
  })
  const ticketOf = (user: AuthenticatedAgent) => tickets.mint(user.id, async () => contextOf(user))

  beforeAll(async () => {
    await installPolicy()
    await hub.onModuleInit()
    hub.registerCoreCapService(
      buildCoreCapService(router, new HttpRequestCensus(), {
        ownNodeId: hub.nodeId,
        deviceScopeLookup: lookup,
      }),
    )
    await Promise.all([ai, ...owners].map((child) => child.start()))
    await agent.start()
    await agent.waitForServices([CORE_CAP_SERVICE_NAME, '$hub-cap-fwd'])
  }, 30_000)

  afterAll(async () => {
    await Promise.all([ai, ...owners].map((child) => child.close()))
    await agent.stop()
    await hub.onModuleDestroy()
    removePolicy()
  })

  it('answers the runner with the functions of the person who asks', async () => {
    const answer = await api.mcp.functionsFor.mutate({ ticket: ticketOf(ann).ticket })
    expect(answer.status).toBe('ok')
    const tools = answer.status === 'ok' ? answer.tools.map(({ tool }) => tool) : []
    expect(tools).toEqual([
      'home_active',
      'home_batteries',
      'home_calendar',
      'home_camera',
      'home_cover',
      'home_devices',
      'home_energy',
      'home_events',
      'home_run',
      'home_switch',
      'home_temperature',
      'home_weather',
    ])
  })

  it('runs every one of them down to the process that owns the data, as that person', async () => {
    const { ticket } = ticketOf(ann)
    const offered = await api.mcp.functionsFor.mutate({ ticket })
    const reads =
      offered.status === 'ok' ? offered.tools.filter((one) => one.effect === 'read') : []
    const tools = reads.map(({ tool }) => tool)
    const answers = await Promise.all(
      tools.map(async (tool) => ({
        tool,
        answer: await api.mcp.callFor.mutate({ ticket, tool, input: {} }),
      })),
    )
    expect(answers.filter(({ answer }) => answer.status !== 'ok')).toEqual([])
    const said = JSON.stringify(answers)
    expect(said).toContain('Her camera')
    expect(said).toContain('Dentist')
    expect(said).not.toContain('Another camera')
    // The model's answer says that there is a picture, never where it is.
    expect(said).toContain('"type":"pictures"')
    expect(said).not.toContain('signed-for-her')
  })

  it('proposes a change over the same route, and the runner cannot answer its card', async () => {
    const { ticket } = ticketOf(ann)
    const answer = await api.mcp.callFor.mutate({
      ticket,
      tool: 'home_switch',
      input: { on: true, name: 'her camera' },
    })
    expect(answer).toMatchObject({ status: 'ok', result: { status: 'not_proposed' } })
    await expect(
      api.mcp.callFor.mutate({
        ticket,
        tool: 'homeChange.answer',
        input: { token: 't', confirm: true },
      }),
    ).resolves.toEqual({ status: 'unknown-tool' })
    const refusal = await refusalOf(
      ai.callOut({ capName: 'home-change', method: 'answer', args: { token: 't', confirm: true } }),
    )
    expect(refusal.message).toContain('Only a person')
  })

  it('answers nobody once the request of the ticket is over', async () => {
    const { ticket, end } = ticketOf(ann)
    end()
    await expect(api.mcp.functionsFor.mutate({ ticket })).resolves.toEqual({ status: 'gone' })
    await expect(
      api.mcp.callFor.mutate({ ticket, tool: 'home_devices', input: {} }),
    ).resolves.toEqual({ status: 'gone' })
  })

  it('refuses every other procedure of the namespace to the runner, by name and at once', async () => {
    const others = Object.keys(router._def.procedures).filter(
      (path) => path.startsWith('mcp.') && !DOORS.includes(path),
    )
    expect(others).toContain('mcp.listTools')
    for (const path of others) {
      const method = path.slice('mcp.'.length)
      const refusal = await refusalOf(ai.callOut({ capName: 'mcp', method, args: {} }))
      expect(refusal.message).toContain(`"${path}" is not callable from an addon`)
      expect(refusal.ms).toBeLessThan(QUICK_MS)
    }
  })

  it('publishes the two doors on the mesh and nothing else of the namespace', () => {
    const service = buildCoreCapService(router, new HttpRequestCensus())
    const published = Object.keys(service.actions ?? {}).filter((name) => name.startsWith('mcp.'))
    expect(published.toSorted()).toEqual(DOORS.toSorted())
  })

  it('refuses another node, directly and through $hub-cap-fwd, with a ticket that stands', async () => {
    const { ticket } = ticketOf(ann)
    const inputs = {
      functionsFor: { ticket },
      callFor: { ticket, tool: 'home_devices', input: {} },
    }
    for (const [method, args] of Object.entries(inputs)) {
      await expect(
        agent.call(`${CORE_CAP_SERVICE_NAME}.mcp.${method}`, args),
      ).rejects.toMatchObject({ type: CORE_CAP_REMOTE_FORBIDDEN_TYPE })
      await expect(
        agent.call(HUB_CAP_FWD_ACTION, { capName: 'mcp', method, args }),
      ).rejects.toMatchObject({ type: CORE_CAP_REMOTE_FORBIDDEN_TYPE })
    }
  })

  it('refuses a person and an administrator who hold a ticket that stands', async () => {
    const { ticket } = ticketOf(ann)
    for (const user of [ann, admin]) {
      const caller = createCallerFactory(router)(contextOf(user)).mcp
      await expect(caller.functionsFor({ ticket })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        caller.callFor({ ticket, tool: 'home_devices', input: {} }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('hands what the app asks of ai-assist to its runner, with who asks', async () => {
    const caller = createCallerFactory(router)(contextOf(ann)).aiAssist
    await expect(caller.getChatLooks({ question: 'k1' })).resolves.toBeNull()
    expect(asked.at(-1)).toMatchObject({
      path: 'ai-assist.getChatLooks',
      args: {
        question: 'k1',
        caller: {
          userId: 'u-ann',
          isAdmin: false,
          features: expect.arrayContaining([AI_ASSIST_FEATURE]),
        },
      },
    })
    await expect(caller.getHomeConsent({})).resolves.toBeNull()
    expect(asked.at(-1)).toMatchObject({
      path: 'ai-assist.getHomeConsent',
      args: { caller: { userId: 'u-ann' } },
    })
    const answered = {
      destinations: [{ destinationId: 'd-1', usesYourData: false }],
      answer: 'ask-again' as const,
    }
    await caller.answerHomeConsent(answered)
    expect(asked.at(-1)).toMatchObject({
      path: 'ai-assist.answerHomeConsent',
      args: { ...answered, caller: { userId: 'u-ann' } },
    })
  })
})
