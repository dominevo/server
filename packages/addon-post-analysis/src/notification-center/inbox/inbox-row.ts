/**
 * One row of a person's notification inbox (planning#1426): what the person was sent, with the
 * person's own read state. The outbox stays the only truth for DELIVERY; this is what the person SAW.
 */
import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { NcHistoryRecordKindSchema, NcOwnHistoryMediaSchema } from '@dominevo/types'

/** An inbox row is kept this long (the engine horizon the reconcile and the tombstones share). */
export const INBOX_RETENTION_MS = 35 * 86_400_000
/** The most rows one person keeps (the newest). */
export const INBOX_MAX_PER_PERSON = 5000

export const InboxRowSchema = z.object({
  userId: z.string().min(1),
  /** The opaque id the app sees: a keyed digest of the dedup reference. */
  id: z.string().min(1),
  /** The notification's identity without the target: `<ruleId>:<dedupRef>`. */
  dedup: z.string().min(1),
  createdAt: z.number(),
  groupId: z.string().min(1).optional(),
  groupName: z.string().optional(),
  unread: z.boolean(),
  critical: z.boolean(),
  hasMedia: z.boolean(),
  title: z.string(),
  body: z.string(),
  /** Title and body folded for search (lower case, no accents). */
  search: z.string(),
  deviceId: z.number().int().optional(),
  kind: NcHistoryRecordKindSchema,
  priority: z.number().int().min(1).max(5).optional(),
  ruleName: z.string().optional(),
  trackId: z.string().min(1).optional(),
  media: z.array(NcOwnHistoryMediaSchema),
  /** The outbox ids (or post ids) this row stands for, one per target that reached the person. */
  sources: z.array(z.string().min(1)),
  /** The `dlv_` delivery references of this notification, one per device it was pushed to (resolved by `inbox-refs`). */
  refs: z.array(z.string().min(1)).optional(),
})
export type InboxRow = z.infer<typeof InboxRowSchema>

export const InboxTombstoneSchema = z.object({
  userId: z.string().min(1),
  createdAt: z.number(),
})

/** A person's `dlv_` reference resolved to their inbox row: the key says whose, the body says which row. */
export const InboxRefSchema = z.object({
  userId: z.string().min(1),
  /** The inbox row id the reference stands for. */
  id: z.string().min(1),
  createdAt: z.number(),
})

/** The record key of a delivery reference: another person's reference resolves to nothing under THIS prefix. */
export function inboxRefRecordId(userId: string, ref: string): string {
  return `${userId}|${ref}`
}

/** The record key of a person's row: another person's id resolves to nothing under THIS prefix. */
export function inboxRecordId(userId: string, id: string): string {
  return `${userId}|${id}`
}

/** A row's stable opaque id: a keyed digest of its dedup reference, resolvable to nothing without the key. */
export function opaqueInboxId(key: string, dedup: string): string {
  return `own_${createHmac('sha256', key).update(`own-inbox:${dedup}`).digest('base64url').slice(0, 22)}`
}

/** Case- and accent-insensitive: what a search compares. */
export function foldForSearch(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * The key of the pointer to a person's NEWEST row for one track of one camera. It lives in the
 * `inbox-refs` kind (same lifetime, same removal as a delivery reference) under a prefix no `dlv_`
 * reference can have, so a reference lookup never reaches it.
 */
export function inboxTrackPointerId(userId: string, deviceId: number, trackId: string): string {
  return inboxRefRecordId(userId, `track:${String(deviceId)}:${trackId}`)
}
