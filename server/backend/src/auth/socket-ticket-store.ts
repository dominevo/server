/**
 * One-shot tickets that let a web client off the hub's origin open an addon
 * data-plane WebSocket (planning#1247). The page's session cookie does not
 * reach the hub from another origin, and a browser socket cannot send a bearer
 * header, so an authenticated call mints a ticket and the upgrade redeems it
 * in place of the bearer.
 *
 * A ticket is 32 random bytes, held in memory only, bound to the principal and
 * the route it was minted for, valid for `SOCKET_TICKET_TTL_MS`, and consumed by
 * its first redemption whether that redemption succeeds or not. The store is
 * bounded: expired entries are evicted when one is minted, and the oldest goes
 * first if it is still full. No timers. The value is a credential: never log it.
 */
import { randomBytes } from 'node:crypto'
import { personKeyOf, type Principal } from './credential-verifier.js'

export const SOCKET_TICKET_TTL_MS = 30_000
export const SOCKET_TICKET_MAX_ENTRIES = 1_000
/** Live tickets one principal may hold; past it, its OLDEST is dropped, never another user's. */
export const SOCKET_TICKET_MAX_PER_PRINCIPAL = 16

export interface SocketTicketRoute {
  readonly addonId: string
  readonly prefix: string
}

export interface MintedSocketTicket {
  readonly ticket: string
  readonly expiresAt: number
}

export type SocketTicketRefusal = 'unknown' | 'expired' | 'wrong-route'

export type SocketTicketRedemption =
  | { readonly ok: true; readonly principal: Principal }
  | { readonly ok: false; readonly reason: SocketTicketRefusal }

export interface SocketTicketStore {
  mint(principal: Principal, route: SocketTicketRoute): MintedSocketTicket
  /** Consumes the ticket, success or not. */
  redeem(ticket: string, route: SocketTicketRoute): SocketTicketRedemption
}

interface Entry {
  readonly principal: Principal
  readonly route: SocketTicketRoute
  readonly expiresAt: number
}

const trimSlashes = (prefix: string): string => prefix.replace(/^\/+|\/+$/g, '')

export function createSocketTicketStore(now: () => number = Date.now): SocketTicketStore {
  const entries = new Map<string, Entry>()

  const evict = (): void => {
    const t = now()
    for (const [key, entry] of entries) if (entry.expiresAt <= t) entries.delete(key)
    while (entries.size >= SOCKET_TICKET_MAX_ENTRIES) {
      const oldest = entries.keys().next()
      if (oldest.done === true) break
      entries.delete(oldest.value)
    }
  }

  const makeRoomFor = (principal: Principal): void => {
    const key = personKeyOf(principal)
    const own = [...entries].filter(([, entry]) => personKeyOf(entry.principal) === key)
    for (const [ticket] of own.slice(
      0,
      Math.max(0, own.length - SOCKET_TICKET_MAX_PER_PRINCIPAL + 1),
    ))
      entries.delete(ticket)
  }

  return {
    mint(principal, route) {
      evict()
      makeRoomFor(principal)
      const ticket = randomBytes(32).toString('base64url')
      const expiresAt = now() + SOCKET_TICKET_TTL_MS
      entries.set(ticket, {
        principal,
        route: { addonId: route.addonId, prefix: trimSlashes(route.prefix) },
        expiresAt,
      })
      return { ticket, expiresAt }
    },
    redeem(ticket, route) {
      const entry = entries.get(ticket)
      if (entry === undefined) return { ok: false, reason: 'unknown' }
      entries.delete(ticket)
      if (entry.expiresAt <= now()) return { ok: false, reason: 'expired' }
      if (
        entry.route.addonId !== route.addonId ||
        entry.route.prefix !== trimSlashes(route.prefix)
      ) {
        return { ok: false, reason: 'wrong-route' }
      }
      return { ok: true, principal: entry.principal }
    },
  }
}
