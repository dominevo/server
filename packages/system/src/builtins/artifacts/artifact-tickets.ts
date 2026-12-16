import { randomBytes } from 'node:crypto'
import {
  ARTIFACT_UPLOAD_TICKET_TTL_MS,
  type ArtifactOwner,
  type ArtifactReadPolicy,
} from '@dominevo/types'

/** What a one-shot upload ticket stands for: this person may put ONE image under this owner. */
export interface UploadTicket {
  readonly owner: ArtifactOwner
  readonly read: ArtifactReadPolicy
  readonly userId: string
}

const MAX_OPEN_TICKETS = 200

/** In-memory, one-shot, bound to the person who will upload: a ticket is taken once, expired or not. */
export class ArtifactUploadTickets {
  private readonly open = new Map<string, UploadTicket & { readonly expiresAt: number }>()

  constructor(private readonly now: () => number) {}

  mint(ticket: UploadTicket): { readonly id: string; readonly expiresAt: number } {
    this.purge()
    const id = randomBytes(24).toString('base64url')
    const expiresAt = this.now() + ARTIFACT_UPLOAD_TICKET_TTL_MS
    this.open.set(id, { ...ticket, expiresAt })
    return { id, expiresAt }
  }

  /** The ticket, or null when unknown, spent or expired. It is gone after this call either way. */
  take(id: string): UploadTicket | null {
    const found = this.open.get(id)
    this.open.delete(id)
    if (found === undefined || found.expiresAt <= this.now()) return null
    return { owner: found.owner, read: found.read, userId: found.userId }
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
