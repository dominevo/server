import { z } from 'zod'

/**
 * Notification buckets (planning#1042): a named audience a notification is addressed to, instead
 * of one phone. A bucket is a target of the kind `dominevo-bucket`; the hub fans it out to the
 * phones of the people who receive it. These are the shapes the `notification-buckets` cap and the
 * provider that owns the records share.
 */

/** The closed list of icons a bucket may carry; the app maps each to its own symbol. */
export const BUCKET_GLYPHS = [
  'bell',
  'shield',
  'gear',
  'alarm',
  'home',
  'camera',
  'door',
  'package',
  'car',
  'flame',
  'droplet',
  'thermometer',
  'users',
  'star',
  'megaphone',
] as const
export const BucketGlyphSchema = z.enum(BUCKET_GLYPHS)
export type BucketGlyph = z.infer<typeof BucketGlyphSchema>

/** The mime of a bucket or group image: a PNG, the only format the phone's notification extension draws. */
export const BUCKET_IMAGE_MIME = 'image/png'
/** The largest image a bucket or group may carry (planning#1281). */
export const BUCKET_IMAGE_MAX_BYTES = 512 * 1024
/** An image's hash: the first 12 lowercase hex characters of the sha256 of its PNG bytes. */
export const BUCKET_IMAGE_HASH_PATTERN = /^[0-9a-f]{12}$/

/** An image in place of a glyph: its content address and its mime. The bytes sit in the provider's asset store. */
export const BucketImageSchema = z.object({
  hash: z.string().regex(BUCKET_IMAGE_HASH_PATTERN),
  mime: z.literal(BUCKET_IMAGE_MIME),
})
export type BucketImage = z.infer<typeof BucketImageSchema>

/** What the push's `bi` key says for an image: the phone fetches it from the bucket-asset route. */
export function bucketImagePushRef(image: BucketImage): string {
  return `asset:${image.hash}`
}

/** The buckets every hub has: seeded once, never overwritten, never deleted. */
export const SYSTEM_BUCKET_IDS = {
  admin: '5a7b0c1e-0000-4000-8000-000000000001',
  alarm: '5a7b0c1e-0000-4000-8000-000000000002',
  regular: '5a7b0c1e-0000-4000-8000-000000000003',
  /** The Media category's id (planning#1042): a push for a timelapse, a digest or a ready clip files under it. */
  media: '5a7b0c1e-0000-4000-8000-000000000004',
  /** The Home category's id (planning#1259): what happened to a device the person sees. */
  home: '5a7b0c1e-0000-4000-8000-000000000005',
} as const
export type SystemBucketKey = keyof typeof SYSTEM_BUCKET_IDS

/** The names the system buckets are seeded with: a user bucket may not take one (it would read as the system's). */
export const SYSTEM_BUCKET_NAMES = ['Admin', 'Alarm', 'Regular', 'Media', 'Home'] as const

/** The default colour of a bucket made without one, as `#RRGGBB`. */
export const BUCKET_DEFAULT_COLOR = '#3B82F6'
export const BucketColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)

/** What a grantee may do: `receive` gets the messages; `manage` also posts and edits the bucket. */
export const BUCKET_GRANT_LEVELS = ['receive', 'manage'] as const
export const BucketGrantLevelSchema = z.enum(BUCKET_GRANT_LEVELS)
export type BucketGrantLevel = z.infer<typeof BucketGrantLevelSchema>

/** `'*'` is every user. */
export const BUCKET_EVERY_USER = '*'

export const BucketGrantSchema = z.object({
  userId: z.string().min(1),
  level: BucketGrantLevelSchema,
})
export type BucketGrant = z.infer<typeof BucketGrantSchema>

export const BUCKET_NAME_MAX = 60
/** How many user buckets one person may own; an administrator is exempt. */
export const BUCKET_MAX_PER_OWNER = 50
export const BUCKET_MAX_GRANTS = 200
export const BUCKET_CUSTOM_NAME_MAX = 60
export const BUCKET_MESSAGE_TITLE_MAX = 120
export const BUCKET_MESSAGE_BODY_MAX = 1000

export const BucketNameSchema = z.string().trim().min(1).max(BUCKET_NAME_MAX)
export const BucketGrantsSchema = z.array(BucketGrantSchema).max(BUCKET_MAX_GRANTS)

/** The stored bucket. `ownerUserId` is null for a system bucket. */
export const NotificationBucketSchema = z.object({
  id: z.string().min(1),
  name: BucketNameSchema,
  glyph: BucketGlyphSchema,
  color: BucketColorSchema,
  /** An image drawn in place of the glyph; absent = the glyph. */
  image: BucketImageSchema.optional(),
  system: z.boolean(),
  ownerUserId: z.string().nullable(),
  grants: BucketGrantsSchema,
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type NotificationBucket = z.infer<typeof NotificationBucketSchema>

/**
 * One user's own settings of one bucket. A muted bucket is silent for that user only. `muted` with
 * no `mutedUntil` is muted forever (every row written before the snooze); a `mutedUntil` is an
 * instant in epoch ms and nothing flips at it: `bucketMuteAt` reads the row against the clock.
 */
export const BucketUserStateSchema = z.object({
  bucketId: z.string().min(1),
  userId: z.string().min(1),
  muted: z.boolean(),
  mutedUntil: z.number().nullable().optional(),
  customName: z.string().max(BUCKET_CUSTOM_NAME_MAX).nullable(),
})
export type BucketUserState = z.infer<typeof BucketUserStateSchema>

/** What a caller asks of the mute of one bucket: off, forever, or until an instant. */
export const BucketMuteInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('off') }),
  z.object({ mode: z.literal('forever') }),
  z.object({ mode: z.literal('until'), until: z.number().int().positive() }),
])
export type BucketMuteInput = z.infer<typeof BucketMuteInputSchema>

/** The mute of a bucket at one instant: `until` is null when it is forever or not muted. */
export interface BucketMuteReading {
  readonly muted: boolean
  readonly until: number | null
}

/**
 * The ONE interpreter of a user's mute row. Not muted unless `muted`; muted forever without a
 * `mutedUntil`; otherwise muted strictly before it (the instant itself is already unmuted).
 */
export function bucketMuteAt(
  state: Pick<BucketUserState, 'muted' | 'mutedUntil'> | null | undefined,
  now: number,
): BucketMuteReading {
  if (state?.muted !== true) return { muted: false, until: null }
  const until = state.mutedUntil
  if (until === null || until === undefined) return { muted: true, until: null }
  return until > now ? { muted: true, until } : { muted: false, until: null }
}

/** A bucket as the caller sees it: the record, their own state and what they may do with it. */
export const BucketViewSchema = NotificationBucketSchema.extend({
  /** Derived at read time: an expired timed mute reads false. */
  muted: z.boolean(),
  /** When a timed mute ends (epoch ms); null when forever or not muted. */
  mutedUntil: z.number().nullable(),
  customName: z.string().nullable(),
  /** The caller edits the bucket and posts to it. */
  canManage: z.boolean(),
})
export type BucketView = z.infer<typeof BucketViewSchema>

/**
 * The tap link of a posted message: `https:` only. A message is posted by an integration holding
 * a bearer token, so a scheme the phone would open (`javascript:`, `intent:`, `file:`, `data:`, an
 * app's own scheme, plain `http:`) is refused rather than trusted.
 */
export const BucketClickUrlSchema = z
  .string()
  .max(2048)
  .refine(
    (value) => {
      try {
        return new URL(value).protocol === 'https:'
      } catch {
        return false
      }
    },
    { message: 'the click url must be an https: link' },
  )

/** What a person or an integration posts to a bucket. */
export const BucketMessageSchema = z.object({
  title: z.string().max(BUCKET_MESSAGE_TITLE_MAX).optional(),
  body: z.string().min(1).max(BUCKET_MESSAGE_BODY_MAX),
  /** 1 (lowest) to 5; any poster may use any of them, like the push services this mirrors. */
  priority: z.number().int().min(1).max(5).optional(),
  clickUrl: BucketClickUrlSchema.optional(),
})
export type BucketMessage = z.infer<typeof BucketMessageSchema>

/** How many phones one post reached, and how many were left out and why. */
export const BucketSendSummarySchema = z.object({
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  muted: z.number().int().nonnegative(),
  /** Recipients with no registered phone, or who may not see the camera. */
  skipped: z.number().int().nonnegative(),
})
export type BucketSendSummary = z.infer<typeof BucketSendSummarySchema>

/** What happened to one recipient of a post. */
export const BUCKET_RECIPIENT_STATUSES = ['sent', 'failed', 'muted', 'skipped'] as const
export const BucketRecipientOutcomeSchema = z.object({
  userId: z.string().min(1),
  status: z.enum(BUCKET_RECIPIENT_STATUSES),
  /** Why a recipient was skipped or failed: `no-phone`, `disabled-user`, `cannot-see-camera`, a push error. */
  reason: z.string().optional(),
})
export type BucketRecipientOutcome = z.infer<typeof BucketRecipientOutcomeSchema>

/** One external post, as the provider keeps it for the notification history. */
export const BucketPostSchema = z.object({
  id: z.string().min(1),
  bucketId: z.string().min(1),
  bucketName: z.string(),
  senderUserId: z.string().min(1),
  title: z.string().optional(),
  body: z.string(),
  priority: z.number().int().min(1).max(5),
  createdAt: z.number(),
  recipients: z.array(BucketRecipientOutcomeSchema),
})
export type BucketPost = z.infer<typeof BucketPostSchema>

/** A post as one person reads it: their own outcome, and every recipient's for an administrator. */
export const BucketPostViewSchema = BucketPostSchema.omit({ recipients: true }).extend({
  /** The caller's own outcome; null for the sender or an administrator who was not a recipient. */
  mine: BucketRecipientOutcomeSchema.nullable(),
  /** Every recipient: filled for an administrator, empty for anyone else. */
  recipients: z.array(BucketRecipientOutcomeSchema),
})
export type BucketPostView = z.infer<typeof BucketPostViewSchema>

/** Whether a name is one of the system buckets', ignoring case and edge spaces: a user bucket may not take it. */
export function isSystemBucketName(name: string, systemNames: readonly string[]): boolean {
  const wanted = name.trim().toLowerCase()
  return systemNames.some((system) => system.trim().toLowerCase() === wanted)
}

/** The target id of a bucket in `notification-output`: derived, never stored. */
export const BUCKET_TARGET_KIND = 'dominevo-bucket'
const BUCKET_TARGET_PREFIX = `${BUCKET_TARGET_KIND}-`

export function bucketTargetId(bucketId: string): string {
  return `${BUCKET_TARGET_PREFIX}${bucketId}`
}

/** The bucket id a target id names, or null when it is not a bucket target. */
export function bucketIdOfTarget(targetId: string): string | null {
  if (!targetId.startsWith(BUCKET_TARGET_PREFIX)) return null
  const id = targetId.slice(BUCKET_TARGET_PREFIX.length)
  return id === '' ? null : id
}

/** Who may do what with a bucket: the one reading, shared by the provider and the target list. */
export interface BucketPerson {
  readonly userId: string
  readonly isAdmin: boolean
}

function grantLevelOf(bucket: NotificationBucket, userId: string): BucketGrantLevel | null {
  let level: BucketGrantLevel | null = null
  for (const grant of bucket.grants) {
    if (grant.userId !== userId && grant.userId !== BUCKET_EVERY_USER) continue
    if (grant.level === 'manage') return 'manage'
    level = 'receive'
  }
  return level
}

/**
 * Whether a user's phones get the bucket's messages. The Admin bucket reaches administrators
 * only; Alarm and Regular reach every user; a user bucket reaches its owner and its grantees.
 */
export function bucketReaches(bucket: NotificationBucket, person: BucketPerson): boolean {
  if (bucket.system) return bucket.id === SYSTEM_BUCKET_IDS.admin ? person.isAdmin : true
  return bucket.ownerUserId === person.userId || grantLevelOf(bucket, person.userId) !== null
}

/** Whether the user posts to and edits the bucket. Only administrators post to a system bucket. */
export function bucketManagedBy(bucket: NotificationBucket, person: BucketPerson): boolean {
  if (person.isAdmin) return true
  if (bucket.system) return false
  return bucket.ownerUserId === person.userId || grantLevelOf(bucket, person.userId) === 'manage'
}

/** Whether the user may see the bucket in a list: they receive it or manage it. */
export function bucketVisibleTo(bucket: NotificationBucket, person: BucketPerson): boolean {
  return bucketReaches(bucket, person) || bucketManagedBy(bucket, person)
}
