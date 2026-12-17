/**
 * The `?w=<px>` width of a delivery's still and GIF (planning#1282 P4): a watch asks for a picture
 * no wider than its own screen instead of the full artifact. Aspect is kept, a source narrower than
 * the ask is never upscaled (the original bytes go out untouched), and the derived bytes are
 * remembered per (artifact, width) in a small bounded cache so a re-open costs nothing.
 */
import sharp from 'sharp'

export const MIN_MEDIA_WIDTH_PX = 64
export const MAX_MEDIA_WIDTH_PX = 1280
/** The derived bytes kept: a handful of watch-sized pictures, far below the artifact shelf. */
export const DERIVED_CACHE_MAX_ENTRIES = 64
export const DERIVED_CACHE_MAX_BYTES = 16 * 1024 * 1024

/** The kinds a width applies to; a clip and an audio track ignore it. */
export function isResizableKind(kind: string): boolean {
  return kind === 'still' || kind === 'gif'
}

export type WidthParse =
  | { readonly kind: 'absent' }
  | { readonly kind: 'width'; readonly px: number }
  | { readonly kind: 'invalid' }

/** `w` is a plain positive integer; a valid one outside the range is clamped, anything else is invalid. */
export function parseWidth(url: string | undefined): WidthParse {
  const query = (url ?? '').split('?')[1]
  if (query === undefined) return { kind: 'absent' }
  const values = new URLSearchParams(query).getAll('w')
  if (values.length === 0) return { kind: 'absent' }
  const raw = values[0] ?? ''
  if (values.length > 1 || !/^[0-9]{1,6}$/.test(raw)) return { kind: 'invalid' }
  const px = Number(raw)
  if (px === 0) return { kind: 'invalid' }
  return { kind: 'width', px: Math.min(MAX_MEDIA_WIDTH_PX, Math.max(MIN_MEDIA_WIDTH_PX, px)) }
}

export interface DerivedMedia {
  readonly bytes: Buffer
  readonly mime: string
}

/** A bounded, insertion-ordered cache of derived bytes keyed by artifact and width. */
export class DerivedMediaCache {
  private readonly entries = new Map<string, DerivedMedia>()
  private totalBytes = 0

  get(artifactId: string, width: number): DerivedMedia | undefined {
    const key = `${artifactId}@${width}`
    const hit = this.entries.get(key)
    if (hit === undefined) return undefined
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit
  }

  set(artifactId: string, width: number, value: DerivedMedia): void {
    const key = `${artifactId}@${width}`
    const earlier = this.entries.get(key)
    if (earlier !== undefined) this.totalBytes -= earlier.bytes.byteLength
    this.entries.delete(key)
    this.entries.set(key, value)
    this.totalBytes += value.bytes.byteLength
    while (
      this.entries.size > DERIVED_CACHE_MAX_ENTRIES ||
      this.totalBytes > DERIVED_CACHE_MAX_BYTES
    ) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      const gone = this.entries.get(oldest)
      this.entries.delete(oldest)
      this.totalBytes -= gone?.bytes.byteLength ?? 0
    }
  }

  size(): number {
    return this.entries.size
  }
}

export type ResizeOutcome =
  | { readonly kind: 'resized'; readonly media: DerivedMedia }
  /** The source is no wider than the ask: the original bytes go out as they are. */
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly error: string }

/** Downscale `source` to `width` px, keeping its format (a GIF stays an animated GIF). */
export async function resizeToWidth(
  source: Buffer,
  mime: string,
  width: number,
): Promise<ResizeOutcome> {
  try {
    const animated = mime === 'image/gif'
    const meta = await sharp(source, { animated }).metadata()
    if (meta.width === undefined || meta.width <= width) return { kind: 'unchanged' }
    const pipeline = sharp(source, { animated }).resize({ width, withoutEnlargement: true })
    const bytes = await (mime === 'image/gif'
      ? pipeline.gif()
      : mime === 'image/png'
        ? pipeline.png()
        : pipeline.jpeg({ quality: 80 })
    ).toBuffer()
    return { kind: 'resized', media: { bytes, mime: mime === 'image/gif' || mime === 'image/png' ? mime : 'image/jpeg' } }
  } catch (err: unknown) {
    return { kind: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
}
