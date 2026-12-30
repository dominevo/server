/**
 * The live view inside a notification on the media plane (planning#1368): the real signer, the real
 * verifier, the real procedures, the real reach and its review. The token of one camera is exchanged for
 * a ticket; the ticket opens a connection that has that camera and nothing else, until the token ends.
 *
 * Disarm (each was run): the refusal by `mediaReach` left out of the mint -> "no other socket"; `liveView`
 * always true in `planeTarget` -> "a plane of another kind"; the probe of a camera's own scope for a
 * grant -> "the talk session"; `endAtExpiry` left out -> "to the second"; the expiry not asked in
 * `liveViewNow` -> "outlives its token"; the scopes of the ticket in its answer -> "is withdrawn";
 * `placeOf` always `app` -> "finds a place"; `personKeyOf` the person -> "the
 * tickets of their app", the credential or no person -> "share the tickets of one". What a share link
 * with the same grant may not is in `packages/system/src/auth/__tests__/live-view-token.spec.ts`.
 */
import { AuthManager, type DeviceScopeLookup, staticJwtSigningKey } from '@dominevo/server/system'
import {
  type AddonDataPlaneEndpoint,
  CONNECTION_PLACE_HEADER,
  type CredentialScope,
  LIVE_VIEW_PLACES,
  type UserScope,
} from '@dominevo/types'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { createSocketTicketProcedures } from '../../api/core/auth-socket-ticket.procedures.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import { trpcRouter } from '../../api/trpc/trpc.middleware.js'
import { makeCtx } from '../../__tests__/cap-routers/harness.js'
import { authorizeAddonBearer, gateLiveMediaPlane, planeTarget } from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import { credentialKeyOf } from '../credential-key.js'
import { createCredentialVerifier, type Principal } from '../credential-verifier.js'
import {
  connectionHeadersOf,
  FOLLOWED_MAX,
  OpenMediaConnections,
} from '../open-media-connections.js'
import { createPrincipalNow, type DirectoryPerson } from '../principal-now.js'
import { SessionConnections } from '../session-connections.js'
import { createSocketTicketStore, SOCKET_TICKET_MAX_PER_PRINCIPAL } from '../socket-ticket-store.js'
import { mintedToken } from './fake-credential-verifier.js'

const CAM = 31
const OTHER = 32
const MINUTE = 60_000

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === CAM || id === OTHER ? 'camera' : null),
  getLocation: () => null,
}
const grants = (...ids: readonly number[]): readonly UserScope[] => [
  { type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) },
]
const plane = (over: Partial<AddonDataPlaneEndpoint>) => ({
  ...{ prefix: 'x', access: 'viewer' as const, websocket: true },
  ...{ baseUrl: 'http://127.0.0.1:1', secret: 's' },
  ...over,
  ...{ access: 'viewer' as const },
})
const MEDIA = plane({ prefix: 'live-ws', mediaReach: true })
const TALK = plane({ prefix: 'talk', deviceGate: 'talk', websocket: undefined })
const PICTURES = plane({ prefix: 'live', deviceGate: 'live-media', websocket: undefined })
const TERMINAL = plane({ prefix: 'terminal' })
const SHARED = plane({ prefix: 'shared', share: ['grid-view'] })

function world() {
  const ann: DirectoryPerson = {
    id: 'ann',
    username: 'ann',
    isAdmin: false,
    scopes: grants(CAM, OTHER),
  }
  const state = { users: [ann] }
  const signer = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('spec'))
  // One per question: the real one remembers the directory for a moment.
  const verifier = {
    verify: (bearer: string | null | undefined) =>
      createCredentialVerifier({
        verifyJwt: () => {
          throw new Error('no session')
        },
        verifyCredentialJwt: () => {
          throw new Error('no minted token')
        },
        verifyLiveViewJwt: (token) => signer.verifyLiveViewToken(token),
        users: () => ({ listUsers: async () => state.users }),
        internal: () => null,
        tokenRows: () => null,
        deviceScopeLookup: lookup,
      }).verify(bearer),
    refusalOf: async () => null,
  }
  const token = ({ talk = true, ttlSec = 600, camera = CAM, id = 'view-1' } = {}) =>
    signer.signLiveViewToken(
      { kind: 'live-view', sub: 'ann', jti: `${id}-0000000000000`, deviceId: camera, talk },
      ttlSec,
    )
  const principalOf = async (bearer: string): Promise<Principal> => {
    const principal = await verifier.verify(bearer)
    if (principal === null) throw new Error('nobody')
    return principal
  }
  const connections = new OpenMediaConnections({
    principalsNow: createPrincipalNow({
      users: () => ({ listUsers: async () => state.users }),
      tokenRows: () => null,
      sessionRefusal: () => null,
      lookup,
    }),
    fleet: () => [{ id: CAM }, { id: OTHER }],
    lookup,
    sessions: new SessionConnections(),
    logger: { info: vi.fn(), warn: vi.fn() },
  })
  const tickets = createSocketTicketStore()
  const endpoints = [MEDIA, TALK, PICTURES, TERMINAL, SHARED]
  const registry = {
    match: (addonId: string, prefix: string) => {
      const endpoint = endpoints.find((one) => one.prefix === prefix)
      return endpoint === undefined ? null : { addonId, endpoint, rest: '/' }
    },
  }
  const router = trpcRouter({
    auth: trpcRouter(createSocketTicketProcedures({ tickets, registry })),
  })
  const ticketAs = (principal: Principal, prefix: string) =>
    router
      .createCaller(makeCtx('user', agentFromPrincipal(principal)))
      .auth.mintSocketTicket({ addonId: 'stream-broker', prefix })
  /** From the token to an open connection, as a page does it. */
  const connect = async (bearer: string) => {
    const { ticket } = await ticketAs(await principalOf(bearer), MEDIA.prefix)
    const redeemed = tickets.redeem(ticket, { addonId: 'stream-broker', prefix: MEDIA.prefix })
    if (!redeemed.ok) throw new Error(redeemed.reason)
    return follow(redeemed.principal)
  }
  const follow = async (principal: Principal) => {
    const admission = await connections.admit(principal)
    if (!admission.ok) return { refused: admission.status } as const
    const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    const end = vi.fn(async () => true)
    connections.follow({ admission, addonId: 'stream-broker', socket, end })
    return { admission, end, socket } as const
  }
  /** What the hub does with a request to a plane: the route, then the camera in the address. */
  const request = async (bearer: string, endpoint: typeof MEDIA, rest: string) => {
    const auth = await authorizeAddonBearer({
      bearer,
      verifier,
      target: planeTarget('stream-broker', 'POST', endpoint),
      logger: { warn: () => {} },
    })
    if (!auth.ok) return auth.status
    const gate = gateLiveMediaPlane({
      ...{ deviceGate: endpoint.deviceGate, principal: auth.principal, rest, lookup },
      limiter: createRateLimiter({ windowMs: MINUTE, max: 100 }),
      logger: { warn: () => {} },
      addonId: 'stream-broker',
    })
    return gate === null || gate.ok ? 200 : gate.status
  }
  return {
    ann,
    state,
    token,
    principalOf,
    connections,
    tickets,
    ticketAs,
    connect,
    follow,
    request,
  }
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => {
  removePolicy()
  vi.useRealTimers()
})

describe('what the token of a live view opens', () => {
  it('a connection with its one camera: pictures, sound and talk, and nothing that is recorded', async () => {
    const w = world()
    const { admission } = await w.connect(w.token())
    expect(admission?.stamp).toBe('live=31;recordings=;clips=;talk=31')
    expect(admission && connectionHeadersOf(admission)[CONNECTION_PLACE_HEADER]).toBe('live-view')
  })

  it('no talk when the token was given without it', async () => {
    const w = world()
    const { admission } = await w.connect(w.token({ talk: false }))
    expect(admission?.stamp).toBe('live=31;recordings=;clips=;talk=')
  })

  it('no other socket, not even one that a share link reaches', async () => {
    const w = world()
    const principal = await w.principalOf(w.token())
    for (const { prefix } of [TERMINAL, SHARED]) {
      await expect(w.ticketAs(principal, prefix)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('the talk session of its camera, when it may talk, and of no other camera', async () => {
    const w = world()
    expect(await w.request(w.token(), TALK, `/${CAM}/session`)).toBe(200)
    expect(await w.request(w.token(), TALK, `/${OTHER}/session`)).toBe(404)
    expect(await w.request(w.token({ talk: false }), TALK, `/${CAM}/session`)).toBe(404)
  })

  it('its connection and its talk request are of one login, and of no other token', async () => {
    const w = world()
    const { admission } = await w.connect(w.token())
    if (admission === undefined) throw new Error('refused')
    const asked = await w.principalOf(w.token())
    expect(credentialKeyOf(admission.principal)).toBe(credentialKeyOf(asked))
    const other = await w.principalOf(w.token({ id: 'view-2' }))
    expect(credentialKeyOf(other)).not.toBe(credentialKeyOf(asked))
  })

  it('not a plane of another kind', async () => {
    const w = world()
    expect(await w.request(w.token(), PICTURES, `/${CAM}`)).toBe(403)
  })

  it('SECURITY: a share link with the same grant opens none of it', async () => {
    const w = world()
    const grant: CredentialScope = {
      type: 'share-view',
      grant: { kind: 'grid-view', deviceIds: [CAM], adaptive: true, talk: true },
    }
    await expect(w.ticketAs(mintedToken([grant]), MEDIA.prefix)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    for (const endpoint of [MEDIA, TALK]) {
      const target = planeTarget('stream-broker', 'POST', endpoint)
      const verifier = { verify: async () => mintedToken([grant]), refusalOf: async () => null }
      const auth = await authorizeAddonBearer({
        ...{ bearer: 'link', verifier, target },
        logger: { warn: () => {} },
      })
      expect(auth).toMatchObject({ ok: false, status: 403 })
    }
  })
})

describe('when it ends', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 })
  })

  it('with the token, to the second, and says so', async () => {
    const w = world()
    const { end } = await w.connect(w.token({ ttlSec: 100 }))
    await vi.advanceTimersByTimeAsync(99_000)
    expect(end).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(end?.mock.calls).toEqual([['credential-expired']])
  })

  it('a ticket that outlives its token opens nothing', async () => {
    const w = world()
    const principal = await w.principalOf(w.token({ ttlSec: 10 }))
    const { ticket } = await w.ticketAs(principal, MEDIA.prefix)
    await vi.advanceTimersByTimeAsync(11_000)
    const redeemed = w.tickets.redeem(ticket, { addonId: 'stream-broker', prefix: MEDIA.prefix })
    if (!redeemed.ok) throw new Error('the ticket itself is still good')
    expect(await w.follow(redeemed.principal)).toEqual({ refused: 401 })
  })

  it.each<readonly [string, (w: ReturnType<typeof world>) => void, string]>([
    [
      'the camera',
      (w) => (w.state.users = [{ ...w.ann, scopes: grants(OTHER) }]),
      'access-changed',
    ],
    ['the account', (w) => (w.state.users = [{ ...w.ann, disabled: true }]), 'signed-out'],
  ])('at the next review when %s is withdrawn', async (_what, withdraw, reason) => {
    const w = world()
    const { end } = await w.connect(w.token())
    expect(await w.connections.review()).toBe(0)
    withdraw(w)
    expect(await w.connections.review()).toBe(1)
    expect(end?.mock.calls).toEqual([[reason]])
  })
})

describe('the places and the tickets of one person', () => {
  const session: Principal = {
    ...{ subjectId: 'ann', username: 'ann', isAdmin: false, scopes: grants(CAM) },
    ...{ credentialId: 's-1', sessionId: 's-1', auditTag: 'session' },
    ...{ interactive: true, userDelegated: true },
  }

  it('a live view finds a place when their app holds every place', async () => {
    const w = world()
    for (let i = 0; i < FOLLOWED_MAX.perPerson; i += 1) await w.follow(session)
    expect(await w.follow(session)).toEqual({ refused: 429 })
    for (let i = 0; i < LIVE_VIEW_PLACES; i += 1) {
      expect(await w.connect(w.token({ id: `view-${String(i)}` }))).toHaveProperty('admission')
    }
    expect(await w.connect(w.token())).toEqual({ refused: 429 })
  })

  it('live views count against the places of the app', async () => {
    const w = world()
    await w.connect(w.token())
    for (let i = 1; i < FOLLOWED_MAX.perPerson; i += 1) await w.follow(session)
    expect(await w.follow(session)).toEqual({ refused: 429 })
  })

  it('the tickets of their app do not push out the ticket of a live view', async () => {
    const w = world()
    const route = { addonId: 'stream-broker', prefix: MEDIA.prefix }
    const { ticket } = w.tickets.mint(await w.principalOf(w.token()), route)
    for (let i = 0; i < SOCKET_TICKET_MAX_PER_PRINCIPAL; i += 1) w.tickets.mint(session, route)
    expect(w.tickets.redeem(ticket, route).ok).toBe(true)
  })

  it('live views of one person share the tickets of one, however many tokens they have', async () => {
    const w = world()
    const route = { addonId: 'stream-broker', prefix: MEDIA.prefix }
    const view = await w.principalOf(w.token())
    const theirs = [session, { ...view, subjectId: 'ben', credentialId: 'live-view:ben' }].map(
      (principal) => w.tickets.mint(principal, route).ticket,
    )
    const tickets: string[] = []
    for (let i = 0; i <= SOCKET_TICKET_MAX_PER_PRINCIPAL; i += 1) {
      const principal = await w.principalOf(w.token({ id: `view-${String(i)}` }))
      tickets.push(w.tickets.mint(principal, route).ticket)
    }
    const good = tickets.map((ticket) => w.tickets.redeem(ticket, route).ok)
    expect(good).toEqual([false, ...tickets.slice(1).map(() => true)])
    // The person's app and the live view of another person keep theirs.
    expect(theirs.map((ticket) => w.tickets.redeem(ticket, route).ok)).toEqual([true, true])
  })
})
