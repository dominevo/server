/**
 * A media session on a node the call names is followed like one on the hub (planning#1644): it is
 * judged again while it plays, closed at sign-out, and created, driven and closed on that node.
 * Through the router the hub mounts, over a node provider that answers any method and lists none.
 *
 * Disarm: drop `remoteProviders` from `buildCapabilityRouters`, or `requestScopedRemote` from
 * `resolveProviderForCall`.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CredentialScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { getOpenMediaReview, type PersonReach } from '../../../auth/open-media-review.js'
import {
  __resetSessionConnectionsForTests,
  getSessionConnections,
} from '../../../auth/session-connections.js'
import type { AuthenticatedAgent, TrpcContext } from '../trpc.context.js'
import { buildAppRouter, type RouterServices } from '../trpc.router.js'

const A = 31
const B = 32
const PINS = ['agent-1', 'hub/addon-pipeline'] as const

interface NodeCall {
  readonly nodeId: string
  readonly method: string
  readonly input: unknown
}

const ANSWERS: Readonly<Record<string, unknown>> = {
  createSession: { sessionId: 'm-1', sdpOffer: 'o' },
  handleOffer: { sessionId: 'm-1', sdpAnswer: 'a' },
  getSessionState: { pendingRenegotiation: null, alive: true },
}

function hub() {
  const calls: NodeCall[] = []
  const nodeProvider = (nodeId: string): Record<string, (input: unknown) => Promise<unknown>> =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (input: unknown) => {
          calls.push({ nodeId, method, input })
          return ANSWERS[method]
        },
      },
    )
  const inert: unknown = new Proxy(function inertTarget() {}, {
    get: (_t, prop) => (prop === 'then' || typeof prop === 'symbol' ? undefined : inert),
    apply: () => inert,
  })
  const known: Readonly<Record<string, unknown>> = {
    configService: { get: () => 'x' },
    capabilityRegistry: null,
    moleculer: {
      createCapabilityProxy: (_capability: string, nodeId: string) => nodeProvider(nodeId),
    },
  }
  const services: unknown = new Proxy(
    {},
    { get: (_t, prop) => (typeof prop === 'string' && prop in known ? known[prop] : inert) },
  )
  // Documented test boundary: the builders only store the other services, never call them here.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- see above
  const router = buildAppRouter(services as RouterServices)
  return { calls, router }
}

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}

function ctxOf(isAdmin = false): TrpcContext {
  const scopes: readonly CredentialScope[] = isAdmin
    ? ['*']
    : [{ type: 'grants', items: [A, B].map((deviceId) => ({ kind: 'device', deviceId })) }]
  const user: AuthenticatedAgent = {
    id: 'ann',
    username: 'ann',
    isAdmin,
    permissions: { isAdmin, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    interactive: true,
    userDelegated: true,
    sessionId: 's-1',
    scopes,
  }
  const camera = { type: 'camera', location: null, parentDeviceId: null }
  const fleet = [A, B].map((id) => ({ id, ...camera }))
  return { user, deviceScopeLookup: lookup, deviceFleet: () => fleet }
}

const logger = { info: vi.fn(), warn: vi.fn() }
const views = (...ids: readonly number[]): PersonReach => ({
  fleet: new Set([A, B]),
  viewable: new Set(ids),
  isAdmin: false,
})
const signOut = () =>
  getSessionConnections().endSessions({
    sessionIds: ['s-1'],
    userId: 'ann',
    allOfUser: false,
    exceptSessionId: null,
    reason: 'logout',
  })
const closes = (calls: readonly NodeCall[]) => calls.filter((c) => c.method === 'closeSession')

beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  // Whatever a case left open is not followed by the next one.
  await getOpenMediaReview().review(async () => views(), logger)
  __resetSessionConnectionsForTests()
  removePolicy()
  vi.clearAllMocks()
})

describe.each(PINS)('a media session on %s', (nodeId) => {
  const closed = { nodeId, method: 'closeSession', input: { deviceId: A, sessionId: 'm-1' } }

  it('is closed there when its person views fewer cameras', async () => {
    const { calls, router } = hub()
    const api = router.createCaller(ctxOf()).webrtcSession
    await api.createSession({ deviceId: A, target: { kind: 'adaptive' }, nodeId })
    expect(await getOpenMediaReview().review(async () => views(A, B), logger)).toBe(0)
    expect(await getOpenMediaReview().review(async () => views(A), logger)).toBe(1)
    expect(closes(calls)).toEqual([closed])
  })

  it('is closed there at sign-out, an administrator’s too', async () => {
    for (const isAdmin of [false, true]) {
      const { calls, router } = hub()
      const api = router.createCaller(ctxOf(isAdmin)).webrtcSession
      await api.handleOffer({ deviceId: A, sdpOffer: 'x', nodeId })
      expect(signOut().mediaSessions).toBe(1)
      await vi.waitFor(() => expect(closes(calls)).toEqual([closed]))
    }
  })

  it('is created, driven and closed there, with the caller of the hub', async () => {
    const { calls, router } = hub()
    const api = router.createCaller(ctxOf()).webrtcSession
    const ref = { deviceId: A, sessionId: 'm-1', nodeId }
    expect(await api.createSession({ deviceId: A, target: { kind: 'adaptive' }, nodeId })).toEqual(
      ANSWERS['createSession'],
    )
    await api.handleAnswer({ ...ref, sdpAnswer: 'a' })
    await api.addIceCandidate({ ...ref, candidate: 'c' })
    await api.getIceCandidates(ref)
    expect(await api.getSessionState(ref)).toEqual(ANSWERS['getSessionState'])
    await api.applyDownlinkProbe({ ...ref, downlinkMbps: 5 })
    await api.closeSession(ref)
    expect(calls.map((c) => c.method)).toEqual([
      'createSession',
      'handleAnswer',
      'addIceCandidate',
      'getIceCandidates',
      'getSessionState',
      'applyDownlinkProbe',
      'closeSession',
    ])
    expect(new Set(calls.map((c) => c.nodeId))).toEqual(new Set([nodeId]))
    expect(calls[0]?.input).toMatchObject({
      caller: { userId: 'ann', isAdmin: false, viewableDevices: [A, B] },
    })
    expect(signOut().mediaSessions).toBe(0)
  })

  it('stays followed when another node is asked to close its id', async () => {
    const { calls, router } = hub()
    const api = router.createCaller(ctxOf()).webrtcSession
    await api.createSession({ deviceId: A, target: { kind: 'adaptive' }, nodeId })
    await api.closeSession({ deviceId: A, sessionId: 'm-1' })
    expect(await getOpenMediaReview().review(async () => views(A), logger)).toBe(1)
    expect(closes(calls).map((c) => c.nodeId)).toEqual(['hub', nodeId])
    expect(signOut().mediaSessions).toBe(1)
  })
})
