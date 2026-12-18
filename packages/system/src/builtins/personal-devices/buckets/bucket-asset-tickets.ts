import { randomBytes } from 'node:crypto'
import type { NotificationBucketImageTarget } from '@dominevo/types'

/** What a one-shot upload ticket stands for: this person may put one image on this target. */
export interface ImageTicket {
  readonly target: NotificationBucketImageTarget
  readonly userId: string
}

/** A ticket lives this long: the app asks for it right before it sends the PNG. */
export const IMAGE_TICKET_TTL_MS = 60_000
const MAX_OPEN_TICKETS = 200

/** In-memory, one-shot, bound to the person who asked: a ticket is taken once, expired or not. */
export class BucketImageTickets {
  private readonly open = new Map<string, ImageTicket & { readonly expiresAt: number }>()

  constructor(private readonly now: () => number) {}

  mint(ticket: ImageTicket): { readonly id: string; readonly expiresAt: number } {
    this.purge()
    const id = randomBytes(24).toString('base64url')
    const expiresAt = this.now() + IMAGE_TICKET_TTL_MS
    this.open.set(id, { ...ticket, expiresAt })
    return { id, expiresAt }
  }

  /** The ticket, or null when unknown, spent or expired. It is gone after this call either way. */
  take(id: string): ImageTicket | null {
    const found = this.open.get(id)
    this.open.delete(id)
    if (found === undefined || found.expiresAt <= this.now()) return null
    return { target: found.target, userId: found.userId }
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
