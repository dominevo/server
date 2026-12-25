/**
 * The frozen content of one notification (planning#1502): the answer `content/<dlv>` serves, kept as
 * JSON bytes next to the review frames, in the store the review sets live in.
 *
 * It belongs to the DELIVERY: with personal reminder times two people get different content for one
 * event, so there is one content per delivery and its id is derived from the delivery id.
 *
 * Pure: this file builds the row, the store (`review-set-store.ts`) keeps it.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { REVIEW_SET_TTL_MS } from './review-set.js'

/** The most frozen contents kept; the oldest go first. Its own cap: review sets are counted apart. */
export const CONTENT_SET_MAX = 500
/**
 * The same for the contents of group posts, which come from outside: counted apart, so no number of
 * them drops the content of an alarm or of a digest.
 */
export const CONTENT_SET_POSTS_MAX = 100

/** A content id starts with this; a review set id is bare hex, so the two never meet. */
const CONTENT_SET_ID_PREFIX = 'c-'
/** The content of a group post; what follows the other prefix is hex, so the two never meet. */
const POST_CONTENT_ID_PREFIX = `${CONTENT_SET_ID_PREFIX}p`

const GROUP_POST_PREFIX = 'group-post:'
/** What a post into a notifier group is delivered under, here and in the delivery index. */
export function groupPostDeliveryId(postId: string): string {
  return `${GROUP_POST_PREFIX}${postId}`
}
export function isGroupPostDelivery(deliveryId: string): boolean {
  return deliveryId.startsWith(GROUP_POST_PREFIX)
}

export const ContentSetRowSchema = z.object({
  kind: z.literal('content'),
  id: z.string().min(1),
  deliveryId: z.string().min(1),
  /** The device the notification is about; 0 for one that is about no device. */
  deviceId: z.number().int().nonnegative(),
  /** The size of the stored answer. */
  bytes: z.number().int().positive(),
  createdAt: z.number(),
  expiresAt: z.number(),
  /** False from the first write until the answer is stored: a reader treats it as absent. */
  ready: z.boolean(),
  /**
   * The content carries a question (planning#1504): it is not dropped by the cap, only by age,
   * because a phone told `expired` deletes the answers it kept.
   */
  asks: z.boolean().optional(),
})
export type ContentSetRow = z.infer<typeof ContentSetRowSchema>

/** What the store holds for a content id, with why it holds nothing usable. */
export type ContentSetState =
  | { readonly state: 'ready'; readonly row: ContentSetRow }
  /** Its 24 h are over. */
  | { readonly state: 'expired' }
  /** No row: never written, swept after its day, or dropped by the cap. */
  | { readonly state: 'absent' }
  /** A row the hub cannot use now: it does not parse, or its bytes are still being written. */
  | { readonly state: 'unreadable'; readonly why: 'row-does-not-parse' | 'not-ready' }

/** The content id of a delivery: derived, so a retry of the send finds the first. */
export function contentSetIdOf(deliveryId: string): string {
  const hash = createHash('sha256').update(`content|${deliveryId}`).digest('hex')
  const prefix = isGroupPostDelivery(deliveryId) ? POST_CONTENT_ID_PREFIX : CONTENT_SET_ID_PREFIX
  return `${prefix}${hash.slice(0, 30)}`
}

export function isPostContentId(id: string): boolean {
  return id.startsWith(POST_CONTENT_ID_PREFIX)
}

export function isContentSetId(id: string): boolean {
  return id.startsWith(CONTENT_SET_ID_PREFIX)
}

/** Where a content's answer lives, relative to the review-set storage location. */
export function contentSetBlobPath(id: string): string {
  return `review-sets/content/${id}.json`
}

export interface BuildContentSetInput {
  readonly deliveryId: string
  readonly deviceId: number
  readonly bytes: number
  readonly now: number
  readonly asks?: boolean
}

export function buildContentSet(input: BuildContentSetInput): ContentSetRow {
  return {
    kind: 'content',
    id: contentSetIdOf(input.deliveryId),
    deliveryId: input.deliveryId,
    deviceId: input.deviceId,
    bytes: input.bytes,
    createdAt: input.now,
    expiresAt: input.now + REVIEW_SET_TTL_MS,
    ready: false,
    ...(input.asks === true ? { asks: true } : {}),
  }
}
