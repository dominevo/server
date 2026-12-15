/**
 * Signed, expiring links to a camera's JPEG live picture.
 *
 * The scheme is the snapshot link plane's, on the same primitive
 * (`signExpiringUrl` / `verifyExpiringUrl` in `@dominevo/types/node`): an HMAC
 * over an identity string and the expiry, expiry checked before the constant-
 * time compare, one answer for every refusal so a public route cannot be
 * probed.
 *
 * What is SIGNED is everything that decides which child serves the link and
 * what it costs: `(deviceId, slot, width, fps, liveIntent)`. A link minted for
 * a 240 px thumbnail cannot be replayed as a 960 px one, a low-slot link cannot
 * be turned into a main-slot one, and a link without live intent cannot be
 * given intent by its holder. What is NOT signed is `after` — the poller's own
 * cursor — and nothing else is read from the query.
 */
import { signExpiringUrl, verifyExpiringUrl } from '@dominevo/types/node'
import {
  CamProfileSchema,
  JPEG_LIVE_MAX_FPS,
  JPEG_LIVE_MIN_FPS,
  JPEG_LIVE_WIDTH_LADDER,
  type CamProfile,
} from '@dominevo/types'

/** How long a minted link stays valid. A watch re-mints well inside it. */
export const JPEG_LIVE_LINK_TTL_MS = 300_000

/** Quantum the expiry is rounded UP to, so a re-mint inside it is byte-identical. */
export const JPEG_LIVE_EXP_BUCKET_MS = 60_000

/** What a link names. */
export interface JpegLiveLinkClaims {
  readonly deviceId: number
  readonly slot: CamProfile
  readonly width: number
  readonly fps: number
  readonly liveIntent: boolean
}

/** The ladder rung at or above `width`, or the top rung. */
export function snapJpegLiveWidth(width: number): number {
  const rung = JPEG_LIVE_WIDTH_LADDER.find((candidate) => candidate >= width)
  return rung ?? JPEG_LIVE_WIDTH_LADDER[JPEG_LIVE_WIDTH_LADDER.length - 1] ?? width
}

/** The token the signature is computed over. */
export function jpegLiveLinkId(claims: JpegLiveLinkClaims): string {
  return [
    'jpeg',
    String(claims.deviceId),
    claims.slot,
    String(claims.width),
    String(claims.fps),
    claims.liveIntent ? '1' : '0',
  ].join(':')
}

export function jpegLiveLinkExpiry(
  nowMs: number,
  ttlMs: number = JPEG_LIVE_LINK_TTL_MS,
  bucketMs: number = JPEG_LIVE_EXP_BUCKET_MS,
): number {
  return Math.ceil((nowMs + ttlMs) / bucketMs) * bucketMs
}

export interface BuildJpegLiveLinkInput {
  /** Root-relative plane prefix, e.g. `/addon/stream-broker/jpeg`. */
  readonly routePrefix: string
  readonly claims: JpegLiveLinkClaims
  readonly secret: string
  readonly expMs: number
}

/**
 * The link, as a ROOT-RELATIVE path: the fetcher is already connected to the
 * hub and holds its own base, so a path cannot point somewhere it cannot reach.
 * Ends in `&sig=…`; the holder appends `&after=<seq>`.
 */
export function buildJpegLiveLinkUrl(input: BuildJpegLiveLinkInput): string {
  const prefix = input.routePrefix.startsWith('/') ? input.routePrefix : `/${input.routePrefix}`
  const base = prefix.replace(/\/+$/, '')
  const { claims } = input
  const sig = signExpiringUrl(input.secret, jpegLiveLinkId(claims), input.expMs)
  const params = new URLSearchParams()
  params.set('slot', claims.slot)
  params.set('w', String(claims.width))
  params.set('fps', String(claims.fps))
  if (claims.liveIntent) params.set('intent', '1')
  params.set('exp', String(input.expMs))
  params.set('sig', sig)
  return `${base}/${String(claims.deviceId)}.jpg?${params.toString()}`
}

export interface ParsedJpegLiveRequest {
  readonly claims: JpegLiveLinkClaims
  /** The poller's cursor, the last `seq` it holds. `0` = none. */
  readonly after: number
}

export interface ParseJpegLiveRequestInput {
  /** Handler-relative url, e.g. `/101.jpg?slot=low&w=320&fps=2&exp=…&sig=…&after=7`. */
  readonly url: string
  readonly secret: string
  readonly nowMs: number
}

function strictInt(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null
  const value = Number.parseInt(raw, 10)
  return Number.isSafeInteger(value) ? value : null
}

/**
 * Parse and VERIFY in one step, so a caller cannot use the device id before
 * the signature is checked. `null` = refuse, with no way to tell malformed from
 * forged from expired.
 */
export function parseVerifiedJpegLiveRequest(
  input: ParseJpegLiveRequestInput,
): ParsedJpegLiveRequest | null {
  const qIdx = input.url.indexOf('?')
  const rawPath = qIdx === -1 ? input.url : input.url.slice(0, qIdx)
  const query = qIdx === -1 ? '' : input.url.slice(qIdx + 1)
  const segment = rawPath.replace(/^\/+/, '')
  if (segment.length === 0 || segment.includes('/')) return null
  const deviceId = strictInt(segment.replace(/\.jpe?g$/i, ''))
  if (deviceId === null || deviceId <= 0) return null

  const params = new URLSearchParams(query)
  const slot = CamProfileSchema.safeParse(params.get('slot'))
  // Taken VERBATIM, never snapped: a tampered value would sign a different id
  // than the one minted and merely produce a confusing refusal.
  const width = strictInt(params.get('w'))
  const fps = strictInt(params.get('fps'))
  if (!slot.success || width === null || fps === null) return null
  if (!JPEG_LIVE_WIDTH_LADDER.includes(width)) return null
  if (fps < JPEG_LIVE_MIN_FPS || fps > JPEG_LIVE_MAX_FPS) return null
  const claims: JpegLiveLinkClaims = {
    deviceId,
    slot: slot.data,
    width,
    fps,
    liveIntent: params.get('intent') === '1',
  }
  const ok = verifyExpiringUrl({
    secret: input.secret,
    id: jpegLiveLinkId(claims),
    exp: params.get('exp') ?? undefined,
    sig: params.get('sig') ?? undefined,
    nowMs: input.nowMs,
  })
  if (!ok) return null
  const afterRaw = params.get('after')
  const after = afterRaw === null ? 0 : strictInt(afterRaw)
  if (after === null) return null
  return { claims, after }
}
