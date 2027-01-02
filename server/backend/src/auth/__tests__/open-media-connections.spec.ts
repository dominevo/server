/**
 * The stamp of a socket that serves many cameras, and its review while it is open (planning#1368).
 *
 * Disarm: `verdict` answering null -> "ended with access-changed"; one probe for the three lists ->
 * "three answers"; `trackSocket` left out -> "with its login session"; no `destroy` when the plane
 * does not know the connection -> "loses its socket"; no `unjudged` -> "cannot be judged for long"; the
 * bounds left out of `follow` -> "so many at once"; no `widerReach` -> "gained cameras".
 */
import { EventEmitter } from 'node:events'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { SHARE_VIEW_KINDS, type UserScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import type { Principal, VerifiedTokenRow } from '../credential-verifier.js'
import {
  CONNECTION_END_GRACE_MS,
  FOLLOWED_MAX,
  OpenMediaConnections,
  UNJUDGED_REVIEWS_MAX,
} from '../open-media-connections.js'
import { mediaValuesOf } from '../media-values-reach.js'
import { createPrincipalNow, type DirectoryPerson } from '../principal-now.js'
import { SessionConnections } from '../session-connections.js'

const A = 31
const B = 32
const PLUG = 40
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === PLUG ? 'switch' : 'camera'),
  getLocation: () => null,
}
const grants = (...ids: readonly number[]): readonly UserScope[] => [
  { type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) },
]
const session = (extra: Partial<Principal> = {}): Principal => ({
  subjectId: 'ann',
  username: 'ann',
  scopes: grants(A, B),
  isAdmin: false,
  credentialId: 's-1',
  auditTag: 'session',
  interactive: true,
  userDelegated: true,
  sessionId: 's-1',
  ...extra,
})

interface World {
  users: DirectoryPerson[]
  fleet: { readonly id: number }[]
  fails: boolean
  hangs: boolean
  refusal: string | null
  row: VerifiedTokenRow | null
  rowRefusal: 'expired' | 'revoked' | null
}

function rig() {
  const ann = { id: 'ann', username: 'ann', isAdmin: false, disabled: false, scopes: grants(A, B) }
  const world: World = {
    users: [ann],
    fleet: [{ id: A }, { id: B }, { id: PLUG }],
    fails: false,
    hangs: false,
    refusal: null,
    row: null,
    rowRefusal: null,
  }
  const sessions = new SessionConnections()
  const logger = { info: vi.fn(), warn: vi.fn() }
  const connections = new OpenMediaConnections({
    principalsNow: createPrincipalNow({
      users: () => ({
        listUsers: async () => {
          if (world.hangs) return new Promise(() => {})
          if (world.fails) throw new Error('directory busy')
          return world.users
        },
      }),
      tokenRows: () => ({
        lookupLive: async () => world.row,
        refusalOf: async () => world.rowRefusal,
      }),
      sessionRefusal: () => world.refusal,
      lookup,
    }),
    fleet: () => world.fleet,
    lookup,
    sessions,
    logger,
  })
  const open = async (principal: Principal, known = true) => {
    const admission = await connections.admit(principal)
    if (!admission.ok) throw new Error(admission.reason)
    const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    const end = vi.fn(async () => known)
    const drop = connections.follow({ admission, addonId: 'x', socket, end })
    return { admission, socket, end, drop }
  }
  return { ann, world, sessions, connections, open, logger }
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => {
  removePolicy()
  vi.useRealTimers()
})

describe('the stamp of a media connection', () => {
  it('is the cameras the person may watch now, not what the ticket was minted with', async () => {
    const { ann, world, connections } = rig()
    world.users = [{ ...ann, scopes: grants(A) }]
    const admission = await connections.admit(session())
    expect(admission).toMatchObject({ ok: true, stamp: 'live=31;recordings=31;clips=31;talk=31' })
  })

  it('gives an administrator every camera, and no other device', async () => {
    const { ann, world, connections } = rig()
    world.users = [{ ...ann, isAdmin: true, scopes: [] }]
    expect(await connections.admit(session())).toMatchObject({
      stamp: 'live=31-32;recordings=31-32;clips=31-32;talk=31-32',
    })
  })

  it('keeps three answers apart: a token that views cameras does not open a live view', async () => {
    const { ann, world, connections } = rig()
    world.users = [{ ...ann, isAdmin: true, scopes: [] }]
    world.row = {
      id: 't-1',
      subjectId: 'ann',
      label: 'x',
      scopes: [{ type: 'device', selector: { kind: 'ids', ids: [B] }, access: ['view'] }],
    }
    const token = session({ auditTag: 'token', interactive: false, credentialId: 't-1' })
    expect(await connections.admit(token)).toMatchObject({
      stamp: 'live=;recordings=32;clips=32;talk=',
    })
  })

  it('admits nobody who is gone, and nobody while the answer cannot be read', async () => {
    const { ann, world, connections } = rig()
    world.refusal = 'session-revoked'
    expect(await connections.admit(session())).toMatchObject({ ok: false, status: 401 })
    world.refusal = null
    world.users = [{ ...ann, disabled: true }]
    expect(await connections.admit(session())).toMatchObject({ ok: false, status: 401 })
    world.users = [ann]
    world.fails = true
    expect(await connections.admit(session())).toMatchObject({ ok: false, status: 503 })
    world.fails = false
    world.fleet = []
    expect(await connections.admit(session())).toMatchObject({ ok: false, status: 503 })
  })
})

/**
 * Disarm (D1354): `readsNoValues` answering false -> each of the three "reads none" cases;
 * `mediaValuesOf` answering `{ events: live }` for everybody -> "a token that plays".
 * NOT discriminating for the `lostValues` branch of `verdict` alone: with today's rules whoever
 * loses a camera's events loses its recordings too, so the last case ends through the reach.
 */
describe('the values a media connection may read', () => {
  const VIEWS_EVENTS: readonly UserScope[] = [
    { type: 'device', selector: { kind: 'ids', ids: [A, B] }, access: ['view', 'create'] },
  ]
  /** Plays both cameras, is given the events of the first only. */
  const PLAYS_BOTH_VIEWS_ONE: readonly UserScope[] = [
    { type: 'device', selector: { kind: 'ids', ids: [A, B] }, access: ['create'] },
    { type: 'device', selector: { kind: 'ids', ids: [A] }, access: ['view'] },
  ]

  it('are the cameras whose events the person is given today, among those they watch', async () => {
    const { ann, world, connections } = rig()
    expect(await connections.admit(session())).toMatchObject({ valuesStamp: 'events=31-32' })
    world.users = [{ ...ann, isAdmin: true, scopes: [] }]
    expect(await connections.admit(session())).toMatchObject({ valuesStamp: 'events=31-32' })
  })

  it('a notification pass reads none, though it watches', async () => {
    const { connections } = rig()
    const pass = session({ liveViewTokenId: 'v-1', liveViewExpiresAt: Date.now() / 1000 + 600 })
    const admission = await connections.admit(pass)
    expect(admission).toMatchObject({ ok: true, valuesStamp: 'events=' })
    if (admission.ok) expect(admission.reach.live.size).toBeGreaterThan(0)
  })

  it('a device credential reads none of what its owner watches', () => {
    const phone = session({
      auditTag: 'token',
      interactive: false,
      deviceBinding: PLUG,
      liveViewOwner: { isAdmin: false, scopes: grants(A, B) },
    })
    expect([...mediaValuesOf(phone, new Set([A, B]), lookup).events]).toEqual([])
    const ofAdmin = { ...phone, liveViewOwner: { isAdmin: true, scopes: [] } }
    expect([...mediaValuesOf(ofAdmin, new Set([A, B]), lookup).events]).toEqual([])
  })

  it('a share link reads none, and a session with the same cameras reads them', () => {
    const grant = { kind: SHARE_VIEW_KINDS[0], deviceIds: [A] }
    const link = session({
      auditTag: 'token',
      interactive: false,
      scopes: [{ type: 'share-view', grant }],
    })
    expect([...mediaValuesOf(link, new Set([A]), lookup).events]).toEqual([])
    expect([...mediaValuesOf(session(), new Set([A]), lookup).events]).toEqual([A])
  })

  it('a token that plays a camera without its events reads none of that camera', async () => {
    const { ann, world, connections } = rig()
    world.users = [{ ...ann, isAdmin: true, scopes: [] }]
    const scopes = PLAYS_BOTH_VIEWS_ONE
    world.row = { id: 't-1', subjectId: 'ann', label: 'x', scopes }
    const token = session({ auditTag: 'token', interactive: false, credentialId: 't-1', scopes })
    const admission = await connections.admit(token)
    expect(admission).toMatchObject({ ok: true, stamp: expect.stringContaining('live=31-32;') })
    expect(admission).toMatchObject({ valuesStamp: 'events=31' })
  })

  it('loses the events of a camera it still watches live: ended with access-changed', async () => {
    const { ann, world, connections, open } = rig()
    world.users = [{ ...ann, isAdmin: true, scopes: [] }]
    world.row = { id: 't-1', subjectId: 'ann', label: 'x', scopes: VIEWS_EVENTS }
    const token = session({
      ...{ auditTag: 'token', interactive: false, credentialId: 't-1', scopes: VIEWS_EVENTS },
    })
    const { end, admission } = await open(token)
    expect(admission.valuesStamp).toBe('events=31-32')
    expect(await connections.review()).toBe(0)
    world.row = { ...world.row, scopes: PLAYS_BOTH_VIEWS_ONE }
    expect(await connections.review()).toBe(1)
    expect(end.mock.calls).toEqual([['access-changed']])
  })
})

describe('who gets no media connection', () => {
  it('an account link: it holds what its owner agreed to, and no review could judge it', async () => {
    const { connections } = rig()
    const link = session({ auditTag: 'integration', interactive: false, sessionId: undefined })
    expect(await connections.admit(link)).toMatchObject({ ok: false, status: 403 })
  })

  it('so many at once: one person over the bound, then everybody', async () => {
    const { ann, world, connections, open } = rig()
    const first = await open(session())
    for (let n = 1; n < FOLLOWED_MAX.perPerson; n += 1) await open(session())
    expect(await connections.admit(session())).toMatchObject({ ok: false, status: 429 })
    // Two that were admitted together: the place is taken where it is counted.
    first.socket.emit('close')
    const [one, two] = await Promise.all([
      connections.admit(session()),
      connections.admit(session()),
    ])
    const follow = (admission: typeof one): unknown => {
      if (!admission.ok) throw new Error(admission.reason)
      const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() })
      return connections.follow({ admission, addonId: 'x', socket, end: async () => true })
    }
    expect(follow(one)).not.toBeNull()
    expect(follow(two)).toBeNull()
    expect(connections.size).toBe(FOLLOWED_MAX.perPerson)
    const people = Math.ceil(FOLLOWED_MAX.total / FOLLOWED_MAX.perPerson)
    world.users = Array.from({ length: people + 1 }, (_, n) => ({ ...ann, id: `p-${n}` }))
    for (let n = 0; connections.size < FOLLOWED_MAX.total; n += 1) {
      await open(session({ subjectId: `p-${Math.floor(n / FOLLOWED_MAX.perPerson)}` }))
    }
    expect(await connections.admit(session({ subjectId: `p-${people}` }))).toMatchObject({
      ok: false,
      status: 429,
    })
  })
})

describe('an open media connection is judged again', () => {
  it('cannot be judged for long: it stays for the bound, and is then ended with access-changed', async () => {
    const { world, connections, open } = rig()
    const { end } = await open(session())
    const reviews = async (count: number): Promise<void> => {
      for (let n = 0; n < count; n += 1) await connections.review()
    }
    world.fails = true
    await reviews(UNJUDGED_REVIEWS_MAX - 1)
    expect(end).not.toHaveBeenCalled()
    // One whole answer, and the count starts again.
    world.fails = false
    await reviews(1)
    world.refusal = 'session-store-unavailable'
    await reviews(UNJUDGED_REVIEWS_MAX - 1)
    expect(end).not.toHaveBeenCalled()
    await reviews(1)
    expect(end.mock.calls).toEqual([['access-changed']])
  })

  it('a read that never answers counts as one that failed', async () => {
    const { world, connections, open } = rig()
    const { end } = await open(session())
    world.hangs = true
    for (let n = 0; n <= UNJUDGED_REVIEWS_MAX; n += 1) void connections.review()
    await vi.waitFor(() => expect(end.mock.calls).toEqual([['access-changed']]))
  })

  it('one the plane did not take is dropped at once', async () => {
    const { connections, open } = rig()
    const { drop, end, socket } = await open(session())
    drop?.()
    expect(connections.size).toBe(0)
    drop?.()
    socket.emit('close')
    expect(connections.size).toBe(0)
    expect(end).not.toHaveBeenCalled()
  })

  it('stays while the reach holds, and is ended with access-changed when a camera is lost', async () => {
    const { ann, world, connections, open } = rig()
    const { end } = await open(session())
    expect(await connections.review()).toBe(0)
    world.users = [{ ...ann, scopes: grants(A) }]
    expect(await connections.review()).toBe(1)
    await connections.review()
    expect(end.mock.calls).toEqual([['access-changed']])
  })

  it('gained cameras: ended once, with access-changed, when two reviews in a row find the same', async () => {
    const { ann, world, connections, open } = rig()
    const { end } = await open(session())
    world.fleet = [{ id: A }, { id: B }, { id: 33 }, { id: 34 }]
    world.users = [{ ...ann, scopes: grants(A, B, 33) }]
    expect(await connections.review()).toBe(0)
    world.users = [{ ...ann, scopes: grants(A, B, 33, 34) }]
    expect(await connections.review()).toBe(0)
    expect(await connections.review()).toBe(1)
    await connections.review()
    expect(end.mock.calls).toEqual([['access-changed']])
    const again = await open(session())
    expect(again.admission.stamp).toBe('live=31-34;recordings=31-34;clips=31-34;talk=31-34')
    await connections.review()
    await connections.review()
    expect(again.end).not.toHaveBeenCalled()
  })

  it('stays when a camera came and went, and when what it gained is no camera', async () => {
    const { ann, world, connections, open } = rig()
    const { end } = await open(session())
    const with33 = [{ id: A }, { id: B }, { id: 33 }]
    world.users = [{ ...ann, scopes: grants(A, B, 33, PLUG) }]
    for (const fleet of [with33, [{ id: A }, { id: B }], with33]) {
      world.fleet = fleet
      expect(await connections.review()).toBe(0)
    }
    world.fleet = [{ id: A }, { id: B }, { id: PLUG }]
    await connections.review()
    expect(await connections.review()).toBe(0)
    expect(end).not.toHaveBeenCalled()
  })

  it('stays when one was removed from the hub, and on a failed read', async () => {
    const { ann, world, connections, open } = rig()
    const { end } = await open(session())
    world.fleet = [{ id: A }]
    world.users = [{ ...ann, scopes: grants(A) }]
    expect(await connections.review()).toBe(0)
    world.users = []
    world.fails = true
    expect(await connections.review()).toBe(0)
    world.fails = false
    world.fleet = []
    expect(await connections.review()).toBe(0)
    world.fleet = [{ id: A }]
    world.refusal = 'session-store-unavailable'
    world.users = [ann]
    expect(await connections.review()).toBe(0)
    expect(end).not.toHaveBeenCalled()
  })

  it('names why: the user is gone, the session ended, the session or the token expired', async () => {
    const reasonOf = async (change: (r: ReturnType<typeof rig>) => void, principal = session()) => {
      const r = rig()
      r.world.row = { id: 't-1', subjectId: 'ann', label: 'x', scopes: grants(A) }
      const { end } = await r.open(principal)
      change(r)
      await r.connections.review()
      return end.mock.calls
    }
    const token = session({ auditTag: 'token', interactive: false, credentialId: 't-1' })
    expect(await reasonOf((r) => (r.world.users = []))).toEqual([['signed-out']])
    expect(await reasonOf((r) => (r.world.refusal = 'session-revoked'))).toEqual([['signed-out']])
    expect(await reasonOf((r) => (r.world.refusal = 'session-expired'))).toEqual([
      ['credential-expired'],
    ])
    const expire = (r: ReturnType<typeof rig>): void => {
      r.world.row = null
      r.world.rowRefusal = 'expired'
    }
    expect(await reasonOf(expire, token)).toEqual([['credential-expired']])
    expect(await reasonOf((r) => (r.world.row = null), token)).toEqual([['signed-out']])
  })

  it('ends with its login session at once, not at the next review', async () => {
    const { sessions, open } = rig()
    const { end } = await open(session())
    const input = { userId: 'ann', allOfUser: false, exceptSessionId: null, reason: 'logout' }
    sessions.endSessions({ ...input, sessionIds: ['another'] })
    expect(end).not.toHaveBeenCalled()
    sessions.endSessions({ ...input, sessionIds: ['s-1'] })
    expect(end.mock.calls).toEqual([['signed-out']])
  })

  it('loses its socket at once when the plane does not know it, after a grace when it was told', async () => {
    vi.useFakeTimers()
    const { ann, world, connections, open } = rig()
    const unknown = await open(session(), false)
    const told = await open(session())
    world.users = [{ ...ann, scopes: [] }]
    await connections.review()
    expect(unknown.socket.destroy).toHaveBeenCalledTimes(1)
    expect(told.socket.destroy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(CONNECTION_END_GRACE_MS)
    expect(told.socket.destroy).toHaveBeenCalledTimes(1)
  })

  it('is forgotten when its socket closes', async () => {
    const { connections, sessions, open } = rig()
    const { socket, end } = await open(session())
    expect(connections.size).toBe(1)
    socket.emit('close')
    expect(connections.size).toBe(0)
    sessions.endSessions({
      sessionIds: ['s-1'],
      userId: 'ann',
      allOfUser: true,
      exceptSessionId: null,
      reason: 'logout',
    })
    expect(end).not.toHaveBeenCalled()
  })
})
