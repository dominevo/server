/**
 * COPY of the notification center's `delivery-media-resize.ts`, moved here for P1 of planning#1404;
 * the NC copy is deleted in P2 when the NC serves through this store.
 *
 * The `?w=<px>` width of a stored still and GIF (planning#1282 P4): a watch asks for a picture
 * no wider than its own screen instead of the full artifact. Aspect is kept, a source narrower than
 * the ask is never upscaled (the original bytes go out untouched). An ask is snapped UP to a fixed
 * ladder, so a handful of widths exist per artifact; the outcome (resized or unchanged) is
 * remembered per (artifact, width) in a small bounded cache, identical concurrent asks share one
 * resize, and only a few resizes run at once.
 */
import sharp from 'sharp'

export const MIN_MEDIA_WIDTH_PX = 64
export const MAX_MEDIA_WIDTH_PX = 1280
/** The widths a derived copy can have: an ask snaps UP to the next one. */
export const MEDIA_WIDTH_LADDER: readonly number[] = [64, 96, 128, 160, 192, 256, 320, 480, 640, 960, 1280]
/** Resizes running at once; the rest wait their turn. */
export const MAX_CONCURRENT_RESIZES = 2
/** The derived outcomes kept: a handful of watch-sized pictures, far below the artifact shelf. */
export const DERIVED_CACHE_MAX_ENTRIES = 64
export const DERIVED_CACHE_MAX_BYTES: number = 16 * 1024 * 1024

/** The smallest ladder width at or above `px`, the top rung for anything past it. */
export function snapWidth(px: number): number {
  return MEDIA_WIDTH_LADDER.find((rung) => rung >= px) ?? MAX_MEDIA_WIDTH_PX
}

export type WidthParse =
  | { readonly kind: 'absent' }
  | { readonly kind: 'width'; readonly px: number }
  | { readonly kind: 'invalid' }

/** `w` is a plain positive integer, snapped up the ladder; anything else is invalid. */
export function parseWidth(url: string | undefined): WidthParse {
  const query = (url ?? '').split('?')[1]
  if (query === undefined) return { kind: 'absent' }
  const values = new URLSearchParams(query).getAll('w')
  if (values.length === 0) return { kind: 'absent' }
  const raw = values[0] ?? ''
  if (values.length > 1 || !/^[0-9]{1,6}$/.test(raw)) return { kind: 'invalid' }
  const px = Number(raw)
  if (px === 0) return { kind: 'invalid' }
  return { kind: 'width', px: snapWidth(px) }
}

export interface DerivedMedia {
  readonly bytes: Buffer
  readonly mime: string
}

export type ResizeOutcome =
  | { readonly kind: 'resized'; readonly media: DerivedMedia }
  /** The source is no wider than the ask: the original bytes go out as they are. */
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly error: string }

/** What is worth remembering: a failure is retried, never cached. */
export type CachedOutcome = Exclude<ResizeOutcome, { kind: 'failed' }>

/** A bounded, insertion-ordered cache of derived outcomes keyed by artifact and width. */
export class DerivedMediaCache {
  private readonly entries = new Map<string, CachedOutcome>()
  private totalBytes = 0

  get(artifactId: string, width: number): CachedOutcome | undefined {
    const key = `${artifactId}@${width}`
    const hit = this.entries.get(key)
    if (hit === undefined) return undefined
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit
  }

  set(artifactId: string, width: number, value: CachedOutcome): void {
    const key = `${artifactId}@${width}`
    const earlier = this.entries.get(key)
    if (earlier !== undefined) this.totalBytes -= sizeOf(earlier)
    this.entries.delete(key)
    this.entries.set(key, value)
    this.totalBytes += sizeOf(value)
    while (
      this.entries.size > DERIVED_CACHE_MAX_ENTRIES ||
      this.totalBytes > DERIVED_CACHE_MAX_BYTES
    ) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      const gone = this.entries.get(oldest)
      this.entries.delete(oldest)
      this.totalBytes -= gone === undefined ? 0 : sizeOf(gone)
    }
  }

  size(): number {
    return this.entries.size
  }
}

function sizeOf(outcome: CachedOutcome): number {
  return outcome.kind === 'resized' ? outcome.media.bytes.byteLength : 0
}

export type ResizeFn = (source: Buffer, mime: string, width: number) => Promise<ResizeOutcome>

/**
 * Derives widths: a cached outcome answers at once, identical concurrent asks share ONE resize
 * (single-flight per artifact and width), and at most {@link MAX_CONCURRENT_RESIZES} run at a
 * time, the others waiting their turn.
 */
export class MediaResizer {
  private readonly cache = new DerivedMediaCache()
  private readonly inFlight = new Map<string, Promise<ResizeOutcome>>()
  private running = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly resize: ResizeFn = resizeToWidth) {}

  cached(artifactId: string, width: number): CachedOutcome | undefined {
    return this.cache.get(artifactId, width)
  }

  derive(artifactId: string, source: Buffer, mime: string, width: number): Promise<ResizeOutcome> {
    const key = `${artifactId}@${width}`
    const shared = this.inFlight.get(key)
    if (shared !== undefined) return shared
    const run = this.limited(() => this.resize(source, mime, width))
      .then((outcome) => {
        if (outcome.kind !== 'failed') this.cache.set(artifactId, width, outcome)
        return outcome
      })
      .finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, run)
    return run
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= MAX_CONCURRENT_RESIZES) {
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    } else {
      this.running += 1
    }
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next === undefined) this.running -= 1
      else next()
    }
  }
}

/** Downscale `source` to `width` px, keeping its format (a GIF stays an animated GIF). */
export async function resizeToWidth(
  source: Buffer,
  mime: string,
  width: number,
): Promise<ResizeOutcome> {
  try {
    const animated = mime === 'image/gif'
    const meta = await sharp(source, { animated }).metadata()
    // An EXIF orientation of 5..8 turns the picture: its displayed width is the stored height.
    const turned = (meta.orientation ?? 1) >= 5
    const shownWidth = turned ? meta.height : meta.width
    if (shownWidth === undefined || shownWidth <= width) return { kind: 'unchanged' }
    const pipeline = sharp(source, { animated })
      .rotate()
      .resize({ width, withoutEnlargement: true })
    const keepsFormat = mime === 'image/gif' || mime === 'image/png'
    const bytes = await (mime === 'image/gif'
      ? pipeline.gif()
      : mime === 'image/png'
        ? pipeline.png()
        : pipeline.jpeg({ quality: 80 })
    ).toBuffer()
    return { kind: 'resized', media: { bytes, mime: keepsFormat ? mime : 'image/jpeg' } }
  } catch (err: unknown) {
    return { kind: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
}
