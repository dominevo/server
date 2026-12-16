/**
 * The image half of the artifact store: decode what arrived, keep PNG, JPEG or WebP only, drop
 * every metadata block (EXIF, GPS, ICC), and cut a square PNG from a stored body.
 *
 * `sharp` is host-external like in `builtins/snapshot/snapshot-resize.ts`: libvips decodes off
 * the event loop. The pixel count is bounded before a decode allocates anything.
 */
import {
  ARTIFACT_DERIVE_MAX_BYTES,
  ARTIFACT_DERIVE_SIZE,
  ARTIFACT_MAX_BYTES,
  type ArtifactMime,
  type ArtifactRefusal,
  type ArtifactTransform,
} from '@dominevo/types'
import sharp, { type Sharp } from 'sharp'

/** A decoded body larger than this many pixels is refused before it is decoded. */
const MAX_INPUT_PIXELS = 25_000_000

export interface ImageBody {
  readonly bytes: Buffer
  readonly mime: ArtifactMime
  readonly width: number
  readonly height: number
}

export type ImageOutcome =
  | { readonly ok: true; readonly image: ImageBody }
  | { readonly ok: false; readonly reason: ArtifactRefusal; readonly detail?: string }

const MIME_OF_FORMAT: Readonly<Record<string, ArtifactMime>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

function open(bytes: Uint8Array): Sharp {
  return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
}

/** Accept a body: a real PNG, JPEG or WebP within the size limit, re-encoded with no metadata. */
export async function normalizeImage(bytes: Uint8Array): Promise<ImageOutcome> {
  if (bytes.length === 0) return { ok: false, reason: 'empty' }
  if (bytes.length > ARTIFACT_MAX_BYTES) return { ok: false, reason: 'too-large' }
  let format: string | undefined
  try {
    format = (await open(bytes).metadata()).format
  } catch (err: unknown) {
    return { ok: false, reason: 'not-an-image', detail: err instanceof Error ? err.message : '' }
  }
  const mime = format === undefined ? undefined : MIME_OF_FORMAT[format]
  if (mime === undefined) return { ok: false, reason: 'unsupported-format', detail: format ?? '' }
  try {
    // `rotate()` applies the EXIF orientation BEFORE the metadata is dropped, so the picture
    // keeps the way up the camera meant; sharp writes no metadata unless asked.
    const pipeline = open(bytes).rotate()
    const encoded =
      mime === 'image/png'
        ? pipeline.png()
        : mime === 'image/jpeg'
          ? pipeline.jpeg({ quality: 90 })
          : pipeline.webp({ quality: 90 })
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true })
    if (data.length > ARTIFACT_MAX_BYTES) return { ok: false, reason: 'too-large' }
    return { ok: true, image: { bytes: data, mime, width: info.width, height: info.height } }
  } catch (err: unknown) {
    return { ok: false, reason: 'not-an-image', detail: err instanceof Error ? err.message : '' }
  }
}

/** A square PNG cut from `source`: the crop is normalised, the result is capped by `maxBytes`. */
export async function deriveSquarePng(
  source: Uint8Array,
  transform: ArtifactTransform,
): Promise<ImageOutcome> {
  const outputSize = transform.outputSize ?? ARTIFACT_DERIVE_SIZE
  const maxBytes = transform.maxBytes ?? ARTIFACT_DERIVE_MAX_BYTES
  try {
    const rotated = await open(source).rotate().toBuffer({ resolveWithObject: true })
    const { width, height } = rotated.info
    const side = Math.max(1, Math.round(transform.size * Math.min(width, height)))
    const left = Math.min(Math.max(0, Math.round(transform.x * width)), width - side)
    const top = Math.min(Math.max(0, Math.round(transform.y * height)), height - side)
    if (side > width || side > height) return { ok: false, reason: 'bad-crop' }
    const cut = sharp(rotated.data).extract({ left, top, width: side, height: side })
    for (const palette of [false, true]) {
      const { data, info } = await cut
        .clone()
        .resize(outputSize, outputSize)
        .png({ compressionLevel: 9, palette })
        .toBuffer({ resolveWithObject: true })
      if (data.length <= maxBytes) {
        return {
          ok: true,
          image: { bytes: data, mime: 'image/png', width: info.width, height: info.height },
        }
      }
    }
    return { ok: false, reason: 'result-too-large' }
  } catch (err: unknown) {
    return { ok: false, reason: 'not-an-image', detail: err instanceof Error ? err.message : '' }
  }
}
