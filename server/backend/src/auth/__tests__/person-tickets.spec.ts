/**
 * The ticket a plane reads as the person with (planning#1665): who gets one, and when it ends.
 *
 * Disarm checks: `interactive`, `deviceBinding`, `shareHeaders` or `actsForPerson` dropped from
 * the condition; the client's header let through; `end` left off the response's close; the principal
 * kept instead of verified again; the bound of each person dropped, or counted over everybody; `credentialId` dropped from what must stay the same.
 */
import {
  type AddonDataPlaneEndpoint,
  CALLER_TICKET_HEADER,
  type IScopedLogger,
} from '@dominevo/types'
import { createAddonDataPlaneFacility, DataPlaneRegistry } from '@dominevo/server/system'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { createDataPlaneServer } from '../../api/data-plane/serve-data-plane.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import {
  DEVICE_CREDENTIAL_RATE,
  LIVE_MEDIA_RATE,
  PUBLIC_PLANE_FAILURE_RATE,
  TALK_MEDIA_RATE,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import type { Principal } from '../credential-verifier.js'
import {
  createPersonTickets,
  PERSON_TICKET_TTL_MS,
  PERSON_TICKETS_EACH,
  PERSON_TICKETS_MAX,
} from '../person-tickets.js'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
  personSession,
} from './fake-credential-verifier.js'

const l: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => l,
  withTags: () => l,
}

const open: (() => Promise<void>)[] = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  removePolicy()
  await Promise.all(open.splice(0).map((close) => close()))
})

async function hub(actsForPerson: boolean) {
  const registry = new DataPlaneRegistry()
  const facility = createAddonDataPlaneFacility({
    addonId: 'addon',
    logger: l,
    sink: {
      set: (id, eps: readonly AddonDataPlaneEndpoint[]) => registry.registerAddon(id, eps),
    },
  })
  open.push(() => facility.dispose())
  const tickets = createPersonTickets()
  const seen: { ticket: string | undefined; readsAs: string | null }[] = []
  let during = async (): Promise<void> => undefined
  await facility.dataPlane.serve({
    prefix: 'plane',
    access: 'viewer',
    ...(actsForPerson ? { actsForPerson: true } : {}),
    handler: async (req, res) => {
      await during()
      const header = req.headers[CALLER_TICKET_HEADER]
      const ticket = typeof header === 'string' ? header : undefined
      const person = ticket === undefined ? null : await tickets.personOf(ticket)
      seen.push({ ticket, readsAs: person?.user?.id ?? null })
      res.writeHead(200).end('ok')
    },
  })
  const principals: Record<string, Principal> = {
    person: personSession([]),
    admin: adminSession(),
    token: mintedToken(['*']),
    phone: { ...personSession([]), deviceBinding: 7 },
  }
  const serve = createDataPlaneServer({
    verifier: fakeVerifier(principals),
    lookup: () => ({ getAncestors: () => [], getType: () => null, getLocation: () => null }),
    clientOf: () => 'client',
    limiters: {
      publicPlane: createRateLimiter(PUBLIC_PLANE_FAILURE_RATE),
      deviceCredential: createRateLimiter(DEVICE_CREDENTIAL_RATE),
      live: createRateLimiter(LIVE_MEDIA_RATE),
      talk: createRateLimiter(TALK_MEDIA_RATE),
    },
    people: { tickets, contextOf: async (principal) => ({ user: agentFromPrincipal(principal) }) },
    logger: l,
  })
  const app = Fastify()
  app.all<{ Params: { '*': string } }>('/addon/addon/*', async (request, reply) => {
    const forwardSubPath = request.params['*']
    const match = registry.match('addon', forwardSubPath)
    if (match === null) throw new Error('no plane')
    return serve(request, reply, { addonId: 'addon', match, forwardSubPath })
  })
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  open.push(() => app.close())
  return {
    seen,
    tickets,
    principals,
    whileRunning: (act: () => Promise<void>) => {
      during = act
    },
    ask: (as: string, headers: Record<string, string> = {}, signal?: AbortSignal) =>
      fetch(`${base}/addon/addon/plane/x`, {
        headers: { authorization: `Bearer ${as}`, ...headers },
        ...(signal !== undefined ? { signal } : {}),
      }),
  }
}

describe('who gets a ticket', () => {
  it('a person and an administrator, each to read as themselves', async () => {
    const h = await hub(true)
    for (const who of ['person', 'admin']) {
      await h.ask(who)
      expect(h.seen.at(-1)?.readsAs).toBe(h.principals[who]?.subjectId)
    }
  })

  it('no token and no credential of one device', async () => {
    const h = await hub(true)
    for (const who of ['token', 'phone']) await h.ask(who)
    expect(h.seen.length).toBeGreaterThan(0)
    expect(h.seen.every((one) => one.ticket === undefined)).toBe(true)
  })

  it('no plane that did not ask to act for the person', async () => {
    const h = await hub(false)
    await h.ask('person')
    expect(h.seen).toEqual([{ ticket: undefined, readsAs: null }])
  })

  it('nobody by writing the header themselves', async () => {
    const h = await hub(false)
    await h.ask('person', { [CALLER_TICKET_HEADER]: 'mine' })
    expect(h.seen[0]?.ticket).toBeUndefined()
  })
})

describe('where it is written', () => {
  it('in no log line, no header and no word of an answer', async () => {
    const h = await hub(true)
    const response = await h.ask('person')
    const answered = JSON.stringify([[...response.headers], await response.text()])
    const ticket = h.seen[0]?.ticket ?? ''
    expect(ticket.length).toBeGreaterThan(30)
    expect(answered).not.toContain(ticket)
    const logged = [l.debug, l.info, l.warn, l.error].map((log) => vi.mocked(log).mock.calls)
    expect(JSON.stringify(logged)).not.toContain(ticket)
  })
})

describe('when it ends', () => {
  it('with the answer', async () => {
    const h = await hub(true)
    await (await h.ask('person')).text()
    const ticket = h.seen[0]?.ticket ?? ''
    expect(ticket).not.toBe('')
    await vi.waitFor(async () => expect(await h.tickets.personOf(ticket)).toBeNull())
  })

  it('when the session behind it does, in the middle of the request', async () => {
    const h = await hub(true)
    h.whileRunning(async () => {
      delete h.principals['person']
    })
    await h.ask('person')
    expect(h.seen[0]?.ticket).toBeDefined()
    expect(h.seen[0]?.readsAs).toBeNull()
  })

  it('when the person leaves or stops it, although the addon is still working', async () => {
    const h = await hub(true)
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = false
    h.whileRunning(async () => {
      arrived = true
      await held
    })
    const leaving = new AbortController()
    const asked = h.ask('person', {}, leaving.signal).catch(() => null)
    await vi.waitFor(() => expect(arrived).toBe(true))
    leaving.abort()
    await asked
    await new Promise((resolve) => setTimeout(resolve, 50))
    release()
    await vi.waitFor(() => expect(h.seen).toHaveLength(1))
    expect(h.seen[0]?.ticket).toBeDefined()
    expect(h.seen[0]?.readsAs).toBeNull()
  })

  it('when the same person signed in again: it is the credential of that request, not the name', async () => {
    const h = await hub(true)
    h.whileRunning(async () => {
      const before = h.principals['person']
      if (before !== undefined) h.principals['person'] = { ...before, credentialId: 'another' }
    })
    await h.ask('person')
    expect(h.seen[0]?.readsAs).toBeNull()
  })

  it('when that credential became one of a device, or not of a person any more', async () => {
    for (const change of [{ interactive: false }, { deviceBinding: 31 }]) {
      const h = await hub(true)
      h.whileRunning(async () => {
        const before = h.principals['person']
        if (before !== undefined) h.principals['person'] = { ...before, ...change }
      })
      await h.ask('person')
      expect(h.seen[0]?.readsAs).toBeNull()
    }
  })

  it('and never serves another request: each has its own', async () => {
    const h = await hub(true)
    await (await h.ask('person')).text()
    const [first] = h.seen
    h.whileRunning(async () => {
      expect(await h.tickets.personOf(first?.ticket ?? '')).toBeNull()
    })
    await h.ask('person', { [CALLER_TICKET_HEADER]: first?.ticket ?? '' })
    expect(h.seen[1]?.ticket).not.toBe(first?.ticket)
    expect(h.seen[1]?.readsAs).not.toBeNull()
  })

  it('after a while, whatever its request does', async () => {
    let now = 0
    const tickets = createPersonTickets(() => now)
    const { ticket } = tickets.mint('ann', async () => ({ user: null }))
    now = PERSON_TICKET_TTL_MS - 1
    expect(await tickets.personOf(ticket)).not.toBeNull()
    now = PERSON_TICKET_TTL_MS
    expect(await tickets.personOf(ticket)).toBeNull()
  })
})

describe('how many stand', () => {
  const minted = (tickets: ReturnType<typeof createPersonTickets>, userId: string) =>
    tickets.mint(userId, async () => ({ user: null })).ticket
  const standing = async (tickets: ReturnType<typeof createPersonTickets>, all: string[]) =>
    (await Promise.all(all.map((ticket) => tickets.personOf(ticket)))).map((one) => one !== null)

  it('a few for each person: the oldest of theirs gives way, never another person’s', async () => {
    const tickets = createPersonTickets()
    const bob = minted(tickets, 'bob')
    const anns = Array.from({ length: PERSON_TICKETS_EACH + 2 }, () => minted(tickets, 'ann'))
    expect(await standing(tickets, anns)).toEqual([
      false,
      false,
      ...Array.from({ length: PERSON_TICKETS_EACH }, () => true),
    ])
    expect(await standing(tickets, [bob])).toEqual([true])
  })

  it('and a total for everybody', async () => {
    const tickets = createPersonTickets()
    const all = Array.from({ length: PERSON_TICKETS_MAX + 1 }, (_, at) => minted(tickets, `u${at}`))
    expect((await standing(tickets, all)).filter((stands) => !stands)).toHaveLength(1)
  })
})
