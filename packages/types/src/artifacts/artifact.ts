import { z } from 'zod'

/**
 * The protected ARTIFACT store's shared vocabulary (planning#1259): an immutable byte body (an
 * image today) kept by the hub, owned by one record of one addon, read by anyone the row's read
 * policy admits through ONE route (`GET /addon/artifacts/a/<id>`).
 */

/** The data-plane prefix the artifact store serves under `/addon/artifacts/`. */
export const ARTIFACT_PLANE_PREFIX = 'a'

/** `art_` + 22 base64url characters: 128 random bits. Checked before an id touches a path. */
export const ARTIFACT_ID_PATTERN = /^art_[A-Za-z0-9_-]{22}$/
export const ArtifactIdSchema = z.string().regex(ARTIFACT_ID_PATTERN)
export type ArtifactId = z.infer<typeof ArtifactIdSchema>

/** The reference a push or a record keeps for an artifact: `artifact:<id>`. */
export const ARTIFACT_PUSH_REF_PREFIX = 'artifact:'

export function artifactPushRef(id: string): string {
  return `${ARTIFACT_PUSH_REF_PREFIX}${id}`
}

/** The id inside a push reference, or null when the text is not one. */
export function artifactIdFromPushRef(ref: string): string | null {
  if (!ref.startsWith(ARTIFACT_PUSH_REF_PREFIX)) return null
  const id = ref.slice(ARTIFACT_PUSH_REF_PREFIX.length)
  return ARTIFACT_ID_PATTERN.test(id) ? id : null
}

/** What the store accepts and keeps: stills, and (media placement) a GIF, a clip, an audio track. */
export const ARTIFACT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const ARTIFACT_MEDIA_MIMES = [
  ...ARTIFACT_IMAGE_MIMES,
  'image/gif',
  'video/mp4',
  'audio/mp4',
] as const
export const ArtifactMimeSchema = z.enum(ARTIFACT_MEDIA_MIMES)
export type ArtifactMime = z.infer<typeof ArtifactMimeSchema>

/** The largest still the store accepts, uploaded, imported or shipped. */
export const ARTIFACT_MAX_BYTES = 5 * 1024 * 1024

/** The largest animated GIF. */
export const ARTIFACT_GIF_MAX_BYTES = 20 * 1024 * 1024

/**
 * The largest clip (`video/mp4`) and audio track (`audio/mp4`). NOT measured: these two bounds
 * are estimates and MUST be checked against the sizes the production timelapses and mosaics
 * actually reach before a consumer writes them (planning#1404).
 */
export const ARTIFACT_VIDEO_MAX_BYTES = 128 * 1024 * 1024
export const ARTIFACT_AUDIO_MAX_BYTES = 32 * 1024 * 1024

/** The byte bound of one mime. */
export function artifactMaxBytes(mime: ArtifactMime): number {
  switch (mime) {
    case 'image/gif':
      return ARTIFACT_GIF_MAX_BYTES
    case 'video/mp4':
      return ARTIFACT_VIDEO_MAX_BYTES
    case 'audio/mp4':
      return ARTIFACT_AUDIO_MAX_BYTES
    default:
      return ARTIFACT_MAX_BYTES
  }
}

/** The mimes a `?w=` width applies to; a clip and an audio track ignore it. */
export function isResizableArtifactMime(mime: ArtifactMime): boolean {
  return mime === 'image/gif' || (ARTIFACT_IMAGE_MIMES as readonly string[]).includes(mime)
}

/** At most this many artifacts per owner record. */
export const ARTIFACT_MAX_PER_OWNER = 16

/** A minted link lives at most this long and serves at most this many reads. */
export const ARTIFACT_LINK_MAX_TTL_MS = 24 * 60 * 60 * 1000
export const ARTIFACT_LINK_MAX_USES = 20

/** The data-plane prefix a link ticket is read under, `/addon/artifacts/t/<ticket>`, no session. */
export const ARTIFACT_LINK_PLANE_PREFIX = 't'

/**
 * Where a body lives. `config`: an image kept with the addon's own data (a notifier's icon).
 * `media`: a body of one device kept on the hub's `artifacts` storage class, at
 * `<root>/<deviceId>/store/<id>`, with the device (removed with it).
 */
export const ArtifactPlacementSchema = z.enum(['config', 'media'])
export type ArtifactPlacement = z.infer<typeof ArtifactPlacementSchema>

/** The side of a derived square, and the largest derived body, when the caller names neither. */
export const ARTIFACT_DERIVE_SIZE = 256
export const ARTIFACT_DERIVE_MAX_BYTES = 512 * 1024

/** A staged artifact nobody committed is swept after this long. */
export const ARTIFACT_STAGED_TTL_MS = 60 * 60 * 1000

/** An upload ticket lives this long. */
export const ARTIFACT_UPLOAD_TICKET_TTL_MS = 60_000

/** Which record an artifact belongs to. `addonId` is supplied by the caller (see the cap). */
export const ArtifactOwnerSchema = z.object({
  addonId: z.string().min(1).max(128),
  kind: z.string().min(1).max(128),
  recordId: z.string().min(1).max(256),
})
export type ArtifactOwner = z.infer<typeof ArtifactOwnerSchema>

/** Who may read the bytes besides an administrator. */
export const ArtifactReadPolicySchema = z.discriminatedUnion('kind', [
  /** Any authenticated principal holding the id, a device credential included. */
  z.object({ kind: z.literal('signed-in') }),
  /** Only these users. */
  z.object({ kind: z.literal('users'), userIds: z.array(z.string().min(1)).min(1).max(256) }),
])
export type ArtifactReadPolicy = z.infer<typeof ArtifactReadPolicySchema>

/**
 * One minted link. The row id is the SHA-256 (hex) of the ticket: the ticket itself is shown once
 * to the minter and never stored, so a read of this table cannot be turned into a working URL.
 */
export const ArtifactLinkRowSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  artifactId: ArtifactIdSchema,
  expiresAt: z.number(),
  usesLeft: z.number().int().nonnegative(),
  createdBy: z.string().min(1),
})
export type ArtifactLinkRow = z.infer<typeof ArtifactLinkRowSchema>

/** The longest a body may still be waited for when its id is reserved. */
export const ARTIFACT_RESERVATION_MAX_MS = 10 * 60 * 1000

/** How long the store remembers a reserved id, so one that was never filled answers "not made". */
export const ARTIFACT_RESERVATION_KEPT_MS = 24 * 60 * 60 * 1000

/**
 * An id handed out BEFORE its body exists (D1334): whose the body will be, who may read it, and
 * until when it is waited for. `making` past `giveUpAtMs` reads as given up, whatever the row says,
 * so a reservation a restart left behind ends by the clock.
 */
export const ArtifactReservationSchema = z.object({
  id: ArtifactIdSchema,
  owner: ArtifactOwnerSchema,
  read: ArtifactReadPolicySchema,
  /** What the body is expected to be; the stored body says what it is. */
  mime: ArtifactMimeSchema,
  /** The device the body will belong to (0 = no camera). */
  deviceId: z.number().int().nonnegative(),
  createdBy: z.string().min(1),
  createdAt: z.number(),
  readyAtMs: z.number().int(),
  giveUpAtMs: z.number().int(),
  state: z.enum(['making', 'filled', 'gone']),
})
export type ArtifactReservation = z.infer<typeof ArtifactReservationSchema>

export const ArtifactStateSchema = z.enum(['staged', 'committed'])
export type ArtifactState = z.infer<typeof ArtifactStateSchema>

export const ArtifactRowSchema = z.object({
  id: ArtifactIdSchema,
  owner: ArtifactOwnerSchema,
  mime: ArtifactMimeSchema,
  /** Absent means `config` (a row written before placement existed). */
  placement: ArtifactPlacementSchema.optional(),
  /** The device a `media` body belongs to (0 = no camera); absent on `config`. */
  deviceId: z.number().int().nonnegative().optional(),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  read: ArtifactReadPolicySchema,
  state: ArtifactStateSchema,
  /** The user the upload or import was made for; the operator of an addon-made one. */
  createdBy: z.string().min(1),
  createdAt: z.number(),
})
export type ArtifactRow = z.infer<typeof ArtifactRowSchema>

/** Why an artifact was not stored. A refusal is an answer, not a failure of the call. */
export const ArtifactRefusalSchema = z.enum([
  'too-large',
  'empty',
  'not-an-image',
  'unsupported-format',
  'too-many-for-owner',
  'unknown-source',
  'not-yours',
  'bad-crop',
  'result-too-large',
  'url-not-https',
  'url-invalid',
  'url-refused-target',
  'url-too-many-redirects',
  'url-unreachable',
  'url-not-an-image',
  'ticket-refused',
  'mime-mismatch',
  'device-required',
  'device-removed',
  'media-unavailable',
  'reservation-closed',
])
export type ArtifactRefusal = z.infer<typeof ArtifactRefusalSchema>

export const ArtifactStoreResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), artifact: ArtifactRowSchema }),
  z.object({ ok: z.literal(false), reason: ArtifactRefusalSchema, detail: z.string().optional() }),
])
export type ArtifactStoreResult = z.infer<typeof ArtifactStoreResultSchema>

/** A square PNG cut from a stored image; the source is never touched. */
export const ArtifactTransformSchema = z.object({
  kind: z.literal('square-png'),
  /** Top-left corner as a fraction of the width and height, 0..1. */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Side as a fraction of the SHORTER side of the source, above 0 and at most 1. */
  size: z.number().gt(0).max(1),
  /** Output side in pixels; {@link ARTIFACT_DERIVE_SIZE} when absent (a nested default would not reach an addon caller). */
  outputSize: z.number().int().min(16).max(1024).optional(),
  /** Largest result; {@link ARTIFACT_DERIVE_MAX_BYTES} when absent. */
  maxBytes: z.number().int().positive().max(ARTIFACT_MAX_BYTES).optional(),
})
export type ArtifactTransform = z.infer<typeof ArtifactTransformSchema>
