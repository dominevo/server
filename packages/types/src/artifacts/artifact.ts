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

/** What the store accepts and keeps. */
export const ARTIFACT_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const ArtifactMimeSchema = z.enum(ARTIFACT_IMAGE_MIMES)
export type ArtifactMime = z.infer<typeof ArtifactMimeSchema>

/** The largest body the store accepts, uploaded, imported or shipped. */
export const ARTIFACT_MAX_BYTES = 5 * 1024 * 1024

/** At most this many artifacts per owner record. */
export const ARTIFACT_MAX_PER_OWNER = 8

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

export const ArtifactStateSchema = z.enum(['staged', 'committed'])
export type ArtifactState = z.infer<typeof ArtifactStateSchema>

export const ArtifactRowSchema = z.object({
  id: ArtifactIdSchema,
  owner: ArtifactOwnerSchema,
  mime: ArtifactMimeSchema,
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
