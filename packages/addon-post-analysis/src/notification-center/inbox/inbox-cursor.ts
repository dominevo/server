import { z } from 'zod'

/** The filters a page was asked with: a cursor is valid only for the very same ones. */
export interface InboxFilters {
  readonly groupId?: string
  readonly unread?: true
  readonly withMedia?: true
  readonly critical?: true
  readonly search?: string
  readonly since?: number
  readonly until?: number
}
export type InboxOrder = 'newest' | 'oldest'

export interface InboxPosition {
  readonly at: number
  readonly id: string
}

const CursorSchema = z.tuple([
  z.literal(1),
  z.string(),
  z.enum(['newest', 'oldest']),
  z.number().finite(),
  z.string().min(1),
])

export function filterFingerprint(filters: InboxFilters, order: InboxOrder): string {
  return JSON.stringify([
    filters.groupId ?? null,
    filters.unread === true,
    filters.withMedia === true,
    filters.critical === true,
    filters.search ?? null,
    filters.since ?? null,
    filters.until ?? null,
    order,
  ])
}

export function encodeInboxCursor(
  fingerprint: string,
  order: InboxOrder,
  position: InboxPosition,
): string {
  return Buffer.from(JSON.stringify([1, fingerprint, order, position.at, position.id])).toString(
    'base64url',
  )
}

/**
 * A cursor of another FORMAT (one an older release issued, or text that is not a cursor) answers
 * `'restart'`: the list starts from the top rather than failing a person who held a page across an
 * update. A cursor of THIS format issued for other filters or another order is still refused by
 * name: that is a caller bug, and starting over would repeat rows under a different filter.
 */
export function decodeInboxCursor(
  raw: string,
  fingerprint: string,
  order: InboxOrder,
): InboxPosition | 'restart' {
  let parsed: z.infer<typeof CursorSchema>
  try {
    parsed = CursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')))
  } catch {
    return 'restart'
  }
  if (parsed[1] !== fingerprint || parsed[2] !== order) {
    throw new Error(
      'notification-own-history.getOwnHistory: the cursor was issued for other filters or another order',
    )
  }
  return { at: parsed[3], id: parsed[4] }
}
