/**
 * inbox-schemas — what the `notification-own-history` cap answers, read by this app (planning#1426). The client
 * entry of `@dominevo/types` carries no runtime schema of this cap, so the answers are parsed by the shapes below,
 * and a type-level check pins each to the cap's own type: a field the cap renames stops compiling here.
 */
import { z } from 'zod'
import type {
  NcOwnHistoryEntry,
  NcOwnHistoryMedia,
  NotificationDeleteOwnResult,
  NotificationMarkOwnReadResult,
  NotificationOwnUnreadResult,
} from '@dominevo/types'

export const InboxMediaSchema = z.object({
  kind: z.enum(['still', 'crop', 'gif', 'clip', 'audio']),
  cropOf: z.enum(['person', 'face']).optional(),
  /** `artifact:<id>`. */
  ref: z.string().min(1),
})
export type InboxMedia = z.infer<typeof InboxMediaSchema>

export const InboxEntrySchema = z.object({
  id: z.string(),
  ref: z.string().optional(),
  at: z.number(),
  title: z.string(),
  body: z.string(),
  deviceId: z.number().optional(),
  kind: z.string(),
  thumbnail: z.string().optional(),
  read: z.boolean().optional(),
  critical: z.boolean().optional(),
  priority: z.number().int().min(1).max(5).optional(),
  group: z.object({ id: z.string().min(1), name: z.string() }).optional(),
  ruleName: z.string().optional(),
  trackId: z.string().optional(),
  media: z.array(InboxMediaSchema).optional(),
})
export type InboxEntry = z.infer<typeof InboxEntrySchema>

export const InboxPageSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    revision: z.string(),
    entries: z.array(InboxEntrySchema),
    nextCursor: z.string().optional(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type InboxPage = z.infer<typeof InboxPageSchema>

export const InboxUnreadSchema = z.object({
  total: z.number().int().nonnegative(),
  groups: z.array(
    z.object({
      groupId: z.string().min(1),
      name: z.string(),
      unread: z.number().int().nonnegative(),
    }),
  ),
})

export const InboxMarkResultSchema = z.object({
  updated: z.number().int().nonnegative(),
  notFound: z.array(z.string()),
})

export const InboxDeleteResultSchema = z.object({
  deleted: z.number().int().nonnegative(),
  notFound: z.array(z.string()),
})

export const InboxEntryAnswerSchema = z.object({ entry: InboxEntrySchema.nullable() })

// What the cap serves must be readable by the local shape AND name the same fields: a field the cap adds, renames
// or drops (optional ones included) stops compiling here, which a one-way assignability check lets through.
type SameKeys<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : never
  : never
type Serves<Cap, Local> = [Cap] extends [Local] ? SameKeys<Cap, Local> : never
export const SCHEMAS_READ_THE_CAP: [
  Serves<NcOwnHistoryEntry, InboxEntry>,
  Serves<NonNullable<NcOwnHistoryEntry['group']>, NonNullable<InboxEntry['group']>>,
  Serves<NcOwnHistoryMedia, InboxMedia>,
  Serves<NotificationOwnUnreadResult, z.infer<typeof InboxUnreadSchema>>,
  Serves<NotificationMarkOwnReadResult, z.infer<typeof InboxMarkResultSchema>>,
  Serves<NotificationDeleteOwnResult, z.infer<typeof InboxDeleteResultSchema>>,
] = [true, true, true, true, true, true]
