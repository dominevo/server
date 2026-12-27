/**
 * Tickets that let an addon read as the PERSON whose request it is serving (planning#1665, D1290).
 *
 * An addon's own calls run as the hub, which may read everything. A plane that answers a person with
 * what the home holds has to read as them instead, so the hub writes a ticket into that one request
 * and answers `mcp.functionsFor` / `mcp.callFor` with the person it stands for. What is kept is a way
 * to verify the person's credential AGAIN, not a copy of their rights: a session that ended or a
 * grant that was taken away counts from the next call.
 *
 * A ticket is 32 random bytes held in memory only. It ends when its request does, and after
 * `PERSON_TICKET_TTL_MS` at the latest. A person has a few at a time: their oldest gives way, so
 * nobody's requests push out another person's. No timers. The value is a credential: never log it.
 */
import { randomBytes } from 'node:crypto'
import type { TrpcContext } from '../api/trpc/trpc.context.js'

export const PERSON_TICKET_TTL_MS = 15 * 60_000
export const PERSON_TICKETS_MAX = 1_000
/** Requests of one person at the same time: a chat is one, and their browser and phone may each have some. */
export const PERSON_TICKETS_EACH = 8

/** The person as they stand now; `null` = their credential no longer does. */
export type PersonReader = () => Promise<TrpcContext | null>

export interface MintedPersonTicket {
  readonly ticket: string
  /** The request is over: the ticket reads nobody from here on. */
  end(): void
}

export interface PersonTickets {
  /** `userId`: whose request it is. */
  mint(userId: string, read: PersonReader): MintedPersonTicket
  personOf(ticket: string): Promise<TrpcContext | null>
}

interface Entry {
  readonly userId: string
  readonly read: PersonReader
  readonly expiresAt: number
}

export function createPersonTickets(now: () => number = Date.now): PersonTickets {
  const entries = new Map<string, Entry>()

  const evict = (userId: string): void => {
    const at = now()
    for (const [key, entry] of entries) if (entry.expiresAt <= at) entries.delete(key)
    const theirs = [...entries].filter(([, entry]) => entry.userId === userId)
    for (const [key] of theirs.slice(0, Math.max(0, theirs.length + 1 - PERSON_TICKETS_EACH))) {
      entries.delete(key)
    }
    while (entries.size >= PERSON_TICKETS_MAX) {
      const oldest = entries.keys().next()
      if (oldest.done === true) break
      entries.delete(oldest.value)
    }
  }

  const live = (ticket: string): Entry | null => {
    const entry = entries.get(ticket)
    return entry === undefined || entry.expiresAt <= now() ? null : entry
  }

  return {
    mint(userId, read) {
      evict(userId)
      const ticket = randomBytes(32).toString('base64url')
      entries.set(ticket, { userId, read, expiresAt: now() + PERSON_TICKET_TTL_MS })
      return { ticket, end: () => entries.delete(ticket) }
    },
    async personOf(ticket) {
      const entry = live(ticket)
      if (entry === null) return null
      const person = await entry.read()
      // Verifying waits: the request may have ended meanwhile.
      return live(ticket) === entry ? person : null
    },
  }
}
