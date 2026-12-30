/**
 * The way in to a plane of many cameras over a data channel (planning#1368): the real procedures, the
 * real tickets and reviews, the real addon facility behind them. The plane is a stand-in that answers
 * and holds the line; the WebRTC side is proved in the addon.
 *
 * Disarm: no `isHomeOrMeshCaller` -> "is refused to"; the ticket read before it -> "is still good"; no
 * `isSamePerson` -> "of somebody else"; no `follow` -> "a camera is taken away", "signs out"; no `drop`
 * -> "is not followed"; the offer header kept from a client -> "only the hub"; the signal not heard ->
 * "at once"; not read after the admission -> "has left already"; still heard after the answer -> "takes
 * nothing with it".
 */
import { IncomingMessage, request, type ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import {
  createAddonDataPlaneFacility,
  DataPlaneRegistry,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import {
  CONNECTION_ANSWER_TYPE,
  CONNECTION_OFFER_HEADER,
  type DataPlaneHandler,
  isHubOwnedRequestHeader,
  type MediaConnectionStamp,
  mediaConnectionStampOf,
  type UserScope,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeCtx } from '../../../__tests__/cap-routers/harness.js'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { createRateLimiter } from '../../../auth/auth-rate-limit.js'
import { OpenMediaConnections } from '../../../auth/open-media-connections.js'
import { createPrincipalNow } from '../../../auth/principal-now.js'
import { SessionConnections } from '../../../auth/session-connections.js'
import { createSocketTicketStore, SOCKET_TICKET_TTL_MS } from '../../../auth/socket-ticket-store.js'
import { createSocketTicketProcedures } from '../../core/auth-socket-ticket.procedures.js'
import { trpcRouter } from '../../trpc/trpc.middleware.js'
import { createMediaChannelDoor } from '../media-channel-door.js'

const A = 31
const B = 32
const ROUTE = { addonId: 'cams', prefix: 'many' }
const OFFER = 'v=0 an offer'
const ANSWER = 'v=0 an answer'
const HOME = '192.168.1.20'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
}
const grants = (...ids: readonly number[]): readonly UserScope[] => [
  { type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) },
]

function callFrom(address: string, headers: Record<string, string> = {}): IncomingMessage {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: address })
  const req = new IncomingMessage(socket)
  Object.assign(req.headers, headers)
  return req
}

const cleanups: Array<() => unknown> = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  removePolicy()
  for (const clean of cleanups.splice(0)) await clean()
})

interface Seen {
  readonly offer: string
  readonly stamp: MediaConnectionStamp | null
  readonly userId: unknown
  readonly res: ServerResponse
  /** The hub closed the line. */
  gone: boolean
}

interface RigOptions {
  /** `null`: a plane with a socket and no channel. */
  readonly offer?: DataPlaneHandler | null
  readonly manyCameras?: boolean
  readonly access?: 'viewer' | 'admin'
  readonly followed?: boolean
  readonly offersPerMinute?: number
}

async function rig(options: RigOptions = {}) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const logger = { ...log, child: () => logger, withTags: () => logger }
  const seen: Seen[] = []
  const ended: string[] = []
  const answers: DataPlaneHandler = async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const entry: Seen = {
      offer: Buffer.concat(chunks).toString(),
      stamp: mediaConnectionStampOf(req),
      userId: req.headers['x-dominevo-user-id'],
      res,
      gone: false,
    }
    res.once('close', () => {
      entry.gone = true
    })
    seen.push(entry)
    res.writeHead(200, { 'content-type': CONNECTION_ANSWER_TYPE })
    res.write(`${JSON.stringify({ answer: ANSWER })}\n`)
  }
  const registry = new DataPlaneRegistry()
  const facility = createAddonDataPlaneFacility({
    addonId: ROUTE.addonId,
    logger,
    sink: { set: (id, endpoints) => registry.registerAddon(id, endpoints) },
  })
  cleanups.push(() => {
    for (const { res } of seen) res.destroy()
    return facility.dispose()
  })
  const offer = options.offer === undefined ? answers : options.offer
  await facility.dataPlane.serve({
    prefix: ROUTE.prefix,
    access: options.access ?? 'viewer',
    handler: (_req, res) => void res.writeHead(404).end(),
    websocket: true,
    upgrade: (_req, socket) => void socket.destroy(),
    ...(options.manyCameras === false
      ? {}
      : {
          mediaReach: {
            end: (id: string, reason: string) => {
              const own = seen.find(({ stamp }) => stamp?.connectionId === id)
              if (own === undefined) return false
              ended.push(reason)
              own.res.end()
              return true
            },
            ...(offer !== null ? { offer } : {}),
          },
        }),
  })
  const world = { scopes: grants(A) }
  const sessions = new SessionConnections()
  const connections = new OpenMediaConnections({
    principalsNow: createPrincipalNow({
      users: () => ({
        listUsers: async () =>
          ['ann', 'bob'].map((id) => ({ id, username: id, isAdmin: false, scopes: world.scopes })),
      }),
      tokenRows: () => null,
      sessionRefusal: () => null,
      lookup,
    }),
    fleet: () => [{ id: A }, { id: B }],
    lookup,
    sessions,
    logger,
  })
  const clock = { now: 1_000 }
  const tickets = createSocketTicketStore(() => clock.now)
  const door = createMediaChannelDoor({
    registry,
    tickets,
    connections: () => (options.followed === false ? null : connections),
    logger,
    ...(options.offersPerMinute !== undefined
      ? { limiter: createRateLimiter({ windowMs: 60_000, max: options.offersPerMinute }) }
      : {}),
  })
  const router = trpcRouter(createSocketTicketProcedures({ tickets, registry, mediaChannel: door }))
  const as = (id: string, req: IncomingMessage | null = callFrom(HOME), signal?: AbortSignal) => {
    const ctx = makeCtx('user', {
      id,
      username: id,
      scopes: world.scopes,
      credentialId: `s-${id}`,
      sessionId: `s-${id}`,
      auditTag: 'session',
      interactive: true,
      userDelegated: true,
    })
    return router.createCaller({ ...ctx, req: req ?? undefined }, { signal })
  }
  /** A ticket of theirs that was given before the route was what it is now. */
  const earlierTicket = (id: string) =>
    tickets.mint(
      {
        subjectId: id,
        username: id,
        scopes: world.scopes,
        isAdmin: false,
        credentialId: `s-${id}`,
        sessionId: `s-${id}`,
        auditTag: 'session',
        interactive: true,
        userDelegated: true,
      },
      ROUTE,
    ).ticket
  const ticketOf = async (id: string) => (await as(id).mintSocketTicket(ROUTE)).ticket
  const open = async (id: string, req?: IncomingMessage | null, ticket?: string) =>
    as(id, req).openMediaChannel({
      ...ROUTE,
      ticket: ticket ?? (await ticketOf(id)),
      offer: OFFER,
    })
  return {
    as,
    open,
    ticketOf,
    earlierTicket,
    tickets,
    seen,
    ended,
    world,
    connections,
    sessions,
    clock,
    facility,
    registry,
    log,
  }
}

const refusal = (trpc: string, code: string) => ({
  code: trpc,
  cause: { i18nCode: `auth.media-channel-${code}` },
})

describe('the way in to a data channel', () => {
  it('a person at home with their own ticket gets the answer of the plane, stamped with their reach', async () => {
    const r = await rig()
    expect(await r.open('ann')).toEqual({ answer: ANSWER })
    expect(r.seen).toMatchObject([{ offer: OFFER, userId: 'ann', gone: false }])
    expect([...(r.seen[0]?.stamp?.reach.live ?? [])]).toEqual([A])
    expect(r.connections.size).toBe(1)
  })

  it.each([
    ['at home', HOME],
    ['at home, over IPv6', 'fd12:3456::20'],
    ['on the mesh', '100.101.102.103'],
    ['on the mesh, over IPv6', 'fd7a:115c:a1e0::20'],
  ])('is open to a caller %s', async (_where, address) => {
    const r = await rig()
    expect(await r.open('ann', callFrom(address))).toEqual({ answer: ANSWER })
  })

  it.each<readonly [string, string, Record<string, string>]>([
    ['the internet', '203.0.113.7', {}],
    ['the internet, that says it is at home', '203.0.113.7', { 'x-forwarded-for': HOME }],
    [
      'a proxy on this host that names a public client',
      '127.0.0.1',
      { 'x-forwarded-for': '203.0.113.7' },
    ],
    ['a proxy on this host that names a client at home', '127.0.0.1', { 'x-forwarded-for': HOME }],
    ['a proxy on this host that names nobody', '127.0.0.1', {}],
    ['a proxy at home that the hub does not know', HOME, { 'x-forwarded-for': '203.0.113.7' }],
    ['this host itself', '::1', {}],
  ])('is refused to %s, and the ticket is still good', async (_who, address, headers) => {
    const r = await rig()
    const ticket = await r.ticketOf('ann')
    await expect(r.open('ann', callFrom(address, headers), ticket)).rejects.toMatchObject(
      refusal('FORBIDDEN', 'address'),
    )
    expect(r.seen).toEqual([])
    expect(await r.open('ann', callFrom(HOME), ticket)).toEqual({ answer: ANSWER })
  })

  it('is refused to a call of the cluster itself, which has no address', async () => {
    const r = await rig()
    await expect(r.open('ann', null)).rejects.toMatchObject(refusal('FORBIDDEN', 'address'))
  })
})

describe('the ticket', () => {
  it.each<readonly [string, (r: Awaited<ReturnType<typeof rig>>) => Promise<string>]>([
    ['that nobody gave', async () => 'made-up'],
    ['of somebody else', (r) => r.ticketOf('bob')],
    [
      'that is too old',
      async (r) => {
        const ticket = await r.ticketOf('ann')
        r.clock.now += SOCKET_TICKET_TTL_MS
        return ticket
      },
    ],
    [
      'that was used',
      async (r) => {
        const ticket = await r.ticketOf('ann')
        await r.open('ann', undefined, ticket)
        return ticket
      },
    ],
  ])('one %s opens nothing', async (_which, ticketOf) => {
    const r = await rig()
    const ticket = await ticketOf(r)
    const before = r.seen.length
    await expect(r.open('ann', undefined, ticket)).rejects.toMatchObject(
      refusal('BAD_REQUEST', 'ticket'),
    )
    expect(r.seen).toHaveLength(before)
  })

  it('is never in the log', async () => {
    const r = await rig()
    const ticket = await r.ticketOf('ann')
    await r.open('ann', undefined, ticket)
    await expect(r.open('ann', undefined, ticket)).rejects.toThrow()
    const lines = JSON.stringify(Object.values(r.log).flatMap((fn) => fn.mock.calls))
    expect(lines).not.toContain(ticket)
  })
})

describe('the plane', () => {
  it('has a route for administrators: a ticket from before does not help anybody else', async () => {
    const r = await rig({ access: 'admin' })
    await expect(r.open('ann', undefined, r.earlierTicket('ann'))).rejects.toMatchObject(
      refusal('FORBIDDEN', 'refused'),
    )
    expect(r.seen).toEqual([])
  })

  it('is not one of many cameras: no ticket is read for it', async () => {
    const r = await rig({ manyCameras: false })
    const ticket = await r.ticketOf('ann')
    await expect(r.open('ann', undefined, ticket)).rejects.toMatchObject(
      refusal('NOT_FOUND', 'not-offered'),
    )
    expect(r.tickets.redeem(ticket, ROUTE).ok).toBe(true)
  })

  it.each([
    ['has no data channel', { offer: null }, 'NOT_FOUND', 'not-offered'],
    ['is not judged yet', { followed: false }, 'SERVICE_UNAVAILABLE', 'unavailable'],
  ] as const)('%s: refused', async (_what, options, trpc, code) => {
    const r = await rig(options)
    await expect(r.open('ann')).rejects.toMatchObject(refusal(trpc, code))
    expect(r.connections.size).toBe(0)
  })

  it.each([
    [404, 'NOT_FOUND', 'not-offered'],
    [400, 'BAD_REQUEST', 'offer'],
    [429, 'TOO_MANY_REQUESTS', 'busy'],
    [503, 'SERVICE_UNAVAILABLE', 'unavailable'],
    [403, 'SERVICE_UNAVAILABLE', 'unavailable'],
  ])('answers %i: the app is told in a word, and it is not followed', async (status, trpc, code) => {
    const r = await rig({
      offer: (_req, res) => void res.writeHead(status).end(JSON.stringify({ reason: 'x' })),
    })
    await expect(r.open('ann')).rejects.toMatchObject(refusal(trpc, code))
    expect(r.connections.size).toBe(0)
  })

  it.each([
    ['breaks off', (_req: IncomingMessage, res: ServerResponse) => void res.destroy()],
    [
      'answers with no answer',
      (_req: IncomingMessage, res: ServerResponse) => void res.writeHead(200).write('{}\n'),
    ],
  ])('%s: refused, and it is not followed', async (_what, offer) => {
    const r = await rig({ offer })
    await expect(r.open('ann')).rejects.toMatchObject(refusal('SERVICE_UNAVAILABLE', 'unavailable'))
    expect(r.connections.size).toBe(0)
  })

  it('takes an offer from only the hub', async () => {
    expect(isHubOwnedRequestHeader(CONNECTION_OFFER_HEADER)).toBe(true)
    const r = await rig()
    const base = r.registry.match(ROUTE.addonId, ROUTE.prefix)?.endpoint.baseUrl
    const status = await new Promise((done) => {
      request(`${String(base)}/${ROUTE.prefix}`, { method: 'POST' })
        .on('response', (res) => done(res.resume().statusCode))
        .setHeader(CONNECTION_OFFER_HEADER, '1')
        .end(OFFER)
    })
    expect(status).toBe(403)
    expect(r.seen).toEqual([])
  })
})

describe('an open channel', () => {
  it('ends with the reason when a camera is taken away', async () => {
    const r = await rig()
    r.world.scopes = grants(A, B)
    await r.open('ann')
    expect(await r.connections.review()).toBe(0)
    r.world.scopes = grants(A)
    expect(await r.connections.review()).toBe(1)
    expect(r.ended).toEqual(['access-changed'])
    await vi.waitFor(() => expect(r.connections.size).toBe(0))
  })

  it('ends when the person signs out', async () => {
    const r = await rig()
    await r.open('ann')
    r.sessions.endSessions({
      sessionIds: ['s-ann'],
      userId: 'ann',
      allOfUser: false,
      exceptSessionId: null,
      reason: 'logout',
    })
    await vi.waitFor(() => expect(r.ended).toEqual(['signed-out']))
  })

  it('is over for the hub when the plane says so', async () => {
    const r = await rig()
    await r.open('ann')
    r.seen[0]?.res.end()
    await vi.waitFor(() => expect(r.connections.size).toBe(0))
  })
})

describe('a caller that leaves while the connection is set up', () => {
  /** A plane that takes the offer and does not answer yet. */
  const silent = () => {
    const lines: { gone: boolean }[] = []
    const offer: DataPlaneHandler = async (req, res) => {
      const line = { gone: false }
      res.once('close', () => {
        line.gone = true
      })
      lines.push(line)
      for await (const _chunk of req) void _chunk
    }
    return { lines, offer }
  }
  const call = async (r: Awaited<ReturnType<typeof rig>>, signal: AbortSignal) => {
    const ticket = await r.ticketOf('ann')
    return r.as('ann', undefined, signal).openMediaChannel({ ...ROUTE, ticket, offer: OFFER })
  }

  it('ends the set-up at the plane at once, and gives its place back', async () => {
    const { lines, offer } = silent()
    const r = await rig({ offer })
    const caller = new AbortController()
    const opening = call(r, caller.signal)
    const refused = expect(opening).rejects.toMatchObject(
      refusal('SERVICE_UNAVAILABLE', 'unavailable'),
    )
    await vi.waitFor(() => expect(lines).toEqual([{ gone: false }]))
    expect(r.connections.size).toBe(1)
    caller.abort()
    await vi.waitFor(() => expect(lines).toEqual([{ gone: true }]))
    await refused
    expect(r.connections.size).toBe(0)
  })

  it('asks the plane nothing when it has left already', async () => {
    const { lines, offer } = silent()
    const r = await rig({ offer })
    await expect(call(r, AbortSignal.abort())).rejects.toMatchObject(
      refusal('SERVICE_UNAVAILABLE', 'unavailable'),
    )
    expect(lines).toEqual([])
    expect(r.connections.size).toBe(0)
  })

  it('a call that is over once it has its answer takes nothing with it', async () => {
    const r = await rig()
    const caller = new AbortController()
    expect(await call(r, caller.signal)).toEqual({ answer: ANSWER })
    caller.abort()
    await new Promise((done) => setTimeout(done, 50))
    expect(r.seen).toMatchObject([{ gone: false }])
    expect(r.connections.size).toBe(1)
  })
})

describe('one person', () => {
  it('may send so many offers a minute, whatever became of them; another person may too', async () => {
    const r = await rig({ offersPerMinute: 1 })
    await r.open('ann')
    await expect(r.open('ann')).rejects.toMatchObject(refusal('TOO_MANY_REQUESTS', 'busy'))
    expect(await r.open('bob')).toEqual({ answer: ANSWER })
  })
})
