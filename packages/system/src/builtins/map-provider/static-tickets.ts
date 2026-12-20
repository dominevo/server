import { randomBytes } from 'node:crypto'

/** How long a rendered picture's path stays valid: it is fetched right after it is handed out. */
export const STATIC_TICKET_TTL_MS = 60_000
const MAX_OPEN_TICKETS = 200

export interface StaticTicket {
  /** The cache key of the rendered picture. */
  readonly pictureKey: string
  /** The person it was rendered for; `null` for an addon's own call (any signed-in holder). */
  readonly userId: string | null
}

/**
 * In-memory, one-shot tickets for the static picture route: taken once, expired or not, and bound
 * to the person who asked. The route's own gate (signed-in) is not enough on its own, because the
 * ticket is the capability to read ONE picture.
 */
export class StaticTickets {
  private readonly open = new Map<string, StaticTicket & { readonly expiresAt: number }>()

  constructor(private readonly now: () => number) {}

  mint(ticket: StaticTicket): { readonly id: string; readonly expiresAt: number } {
    this.purge()
    const id = randomBytes(24).toString('base64url')
    const expiresAt = this.now() + STATIC_TICKET_TTL_MS
    this.open.set(id, { ...ticket, expiresAt })
    return { id, expiresAt }
  }

  /** The ticket without spending it, or null when unknown or expired: lets a route check the owner first. */
  peek(id: string): StaticTicket | null {
    const found = this.open.get(id)
    if (found === undefined || found.expiresAt <= this.now()) return null
    return { pictureKey: found.pictureKey, userId: found.userId }
  }

  /** The ticket, or null when unknown, spent or expired. It is gone after this call either way. */
  take(id: string): StaticTicket | null {
    const found = this.open.get(id)
    this.open.delete(id)
    if (found === undefined || found.expiresAt <= this.now()) return null
    return { pictureKey: found.pictureKey, userId: found.userId }
  }

  private purge(): void {
    const now = this.now()
    for (const [id, ticket] of this.open) if (ticket.expiresAt <= now) this.open.delete(id)
    while (this.open.size >= MAX_OPEN_TICKETS) {
      const oldest = this.open.keys().next()
      if (oldest.done === true) return
      this.open.delete(oldest.value)
    }
  }
}
