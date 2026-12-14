import { describe, expect, it } from 'vitest'
import type { Principal } from '../credential-verifier.js'
import {
  createSocketTicketStore,
  SOCKET_TICKET_MAX_ENTRIES,
  SOCKET_TICKET_MAX_PER_PRINCIPAL,
  SOCKET_TICKET_TTL_MS,
} from '../socket-ticket-store.js'

const P: Principal = {
  subjectId: 'u-1',
  username: 'alice',
  scopes: ['*'],
  isAdmin: true,
  credentialId: 'c-1',
  auditTag: 'session',
  interactive: true,
  userDelegated: true,
}
const ROUTE = { addonId: 'net-tools', prefix: 'terminal' }

describe('socket ticket store', () => {
  it('mints then redeems once, with the bound principal', () => {
    const store = createSocketTicketStore(() => 1000)
    const { ticket, expiresAt } = store.mint(P, ROUTE)
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(expiresAt).toBe(1000 + SOCKET_TICKET_TTL_MS)
    expect(store.redeem(ticket, ROUTE)).toEqual({ ok: true, principal: P })
  })

  it('refuses a second use', () => {
    const store = createSocketTicketStore(() => 1000)
    const { ticket } = store.mint(P, ROUTE)
    store.redeem(ticket, ROUTE)
    expect(store.redeem(ticket, ROUTE)).toEqual({
      ok: false,
      reason: 'unknown',
    })
  })

  it('refuses an expired ticket', () => {
    let t = 1000
    const store = createSocketTicketStore(() => t)
    const { ticket } = store.mint(P, ROUTE)
    t += SOCKET_TICKET_TTL_MS
    expect(store.redeem(ticket, ROUTE)).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('refuses another addon or prefix, and burns the ticket doing so', () => {
    const store = createSocketTicketStore(() => 1000)
    const a = store.mint(P, ROUTE).ticket
    expect(store.redeem(a, { addonId: 'other', prefix: 'terminal' })).toEqual({
      ok: false,
      reason: 'wrong-route',
    })
    expect(store.redeem(a, ROUTE)).toEqual({ ok: false, reason: 'unknown' })
    const b = store.mint(P, ROUTE).ticket
    expect(store.redeem(b, { addonId: 'net-tools', prefix: 'other' }).ok).toBe(false)
  })

  it('stays bounded and drops expired entries on mint', () => {
    let t = 0
    const store = createSocketTicketStore(() => t)
    const first = store.mint(P, ROUTE).ticket
    for (let i = 0; i < SOCKET_TICKET_MAX_ENTRIES + 5; i++) store.mint(P, ROUTE)
    expect(store.redeem(first, ROUTE)).toEqual({
      ok: false,
      reason: 'unknown',
    })
    t += SOCKET_TICKET_TTL_MS + 1
    const fresh = store.mint(P, ROUTE).ticket
    expect(store.redeem(fresh, ROUTE).ok).toBe(true)
  })

  it("one principal cannot evict another principal's tickets", () => {
    const store = createSocketTicketStore(() => 1000)
    const other: Principal = { ...P, subjectId: 'u-2', credentialId: 'c-2' }
    const victim = store.mint(other, ROUTE).ticket
    const mine = Array.from(
      { length: SOCKET_TICKET_MAX_PER_PRINCIPAL + 3 },
      () => store.mint(P, ROUTE).ticket,
    )
    expect(store.redeem(mine[0] ?? '', ROUTE).ok).toBe(false)
    expect(store.redeem(mine[mine.length - 1] ?? '', ROUTE).ok).toBe(true)
    expect(store.redeem(victim, ROUTE).ok).toBe(true)
  })
})
