import { z } from 'zod'
import { ArtifactIdSchema, artifactPushRef } from '../artifacts/artifact.js'

/**
 * What a notification wears on a phone, and what a sender posts: the vocabulary the notifier groups,
 * the notification categories and the push payload share. A group is the audience an outside sender
 * posts to (planning#1259).
 */

/** The closed list of icons a notification face may carry; the app maps each to its own symbol. */
export const NOTIFICATION_GLYPHS = [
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
export const NotificationGlyphSchema = z.enum(NOTIFICATION_GLYPHS)
export type NotificationGlyph = z.infer<typeof NotificationGlyphSchema>

/** A face's image kept in the artifact store (planning#1259 S2.3c): the derived square the phone draws. */
export const ArtifactImageRefSchema = z.object({ artifactId: ArtifactIdSchema })
export type ArtifactImageRef = z.infer<typeof ArtifactImageRefSchema>

/** The image a sender face carries: an artifact, the only image store there is (`bi = artifact:<id>`). */
export const FaceImageSchema = ArtifactImageRefSchema
export type FaceImage = z.infer<typeof FaceImageSchema>

/** The `bi` of a face image: `artifact:<id>`. */
export function faceImagePushRef(image: FaceImage): string {
  return artifactPushRef(image.artifactId)
}

/**
 * The id each notification category's push files under on a phone. They are the ids the first
 * phones shipped with, so a phone keeps filing (and muting) a category under the id it knows.
 */
export const CATEGORY_FACE_IDS = {
  admin: '5a7b0c1e-0000-4000-8000-000000000001',
  alarm: '5a7b0c1e-0000-4000-8000-000000000002',
  regular: '5a7b0c1e-0000-4000-8000-000000000003',
  /** The Media category's id (planning#1042): a push for a timelapse, a digest or a ready clip files under it. */
  media: '5a7b0c1e-0000-4000-8000-000000000004',
  /** The Home category's id (planning#1259): what happened to a device the person sees. */
  home: '5a7b0c1e-0000-4000-8000-000000000005',
} as const

/** The colour a face wears when it chose none, as `#RRGGBB`. */
export const FACE_DEFAULT_COLOR = '#3B82F6'
/** The one colour form a look carries: `#RRGGBB`, no alpha. */
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
export const HexColorSchema = z.string().regex(HEX_COLOR_PATTERN)

export const POST_TITLE_MAX = 120
export const POST_BODY_MAX = 1000

/**
 * The tap link of a posted message: `https:` only. A message is posted by an integration holding
 * a bearer token, so a scheme the phone would open (`javascript:`, `intent:`, `file:`, `data:`, an
 * app's own scheme, plain `http:`) is refused rather than trusted.
 */
export const PostClickUrlSchema = z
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

/** What a person or an integration posts to a notification group. */
export const PostMessageSchema = z.object({
  title: z.string().max(POST_TITLE_MAX).optional(),
  body: z.string().min(1).max(POST_BODY_MAX),
  /** 1 (lowest) to 5; any poster may use any of them, like the push services this mirrors. */
  priority: z.number().int().min(1).max(5).optional(),
  clickUrl: PostClickUrlSchema.optional(),
})
export type PostMessage = z.infer<typeof PostMessageSchema>
