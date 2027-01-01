/**
 * The smaller pictures the hub makes of a film: ONE description, used by a film that is being
 * watched and by an offline copy (D1347). Pure: the app reads the same numbers the hub encodes to.
 *
 * A rendition is a box the picture is fitted in, never enlarged to; a bit rate the picture stays
 * under; stereo AAC. The picture is always H.264 High, eight bits, SDR: what every phone plays.
 */
import { z } from 'zod'

export const MEDIA_RENDITION_IDS = ['720p', '480p', '360p'] as const
export const MediaRenditionIdSchema = z.enum(MEDIA_RENDITION_IDS)
export type MediaRenditionId = z.infer<typeof MediaRenditionIdSchema>

export interface MediaRendition {
  readonly id: MediaRenditionId
  /** The box the picture is fitted in, its shape kept. */
  readonly width: number
  readonly height: number
  /** The most the picture takes, a second. */
  readonly videoKbps: number
  /** Stereo AAC. */
  readonly audioKbps: number
}

/** Best first. Together 4, 2 and 1 megabit a second: about 1.8 GB, 900 MB and 450 MB an hour. */
export const MEDIA_RENDITIONS: readonly MediaRendition[] = [
  { id: '720p', width: 1280, height: 720, videoKbps: 3872, audioKbps: 128 },
  { id: '480p', width: 854, height: 480, videoKbps: 1872, audioKbps: 128 },
  { id: '360p', width: 640, height: 360, videoKbps: 904, audioKbps: 96 },
]

/** The picture of every rendition, whatever its size. */
export const MEDIA_RENDITION_PICTURE = {
  encoder: 'libx264',
  profile: 'high',
  level: '4.0',
  pixelFormat: 'yuv420p',
  /** Sound: stereo AAC at this rate. */
  audioSampleRateHz: 48_000,
} as const

export function mediaRenditionOf(id: MediaRenditionId): MediaRendition {
  const found = MEDIA_RENDITIONS.find((rendition) => rendition.id === id)
  if (found === undefined) throw new Error(`no such rendition: ${id}`)
  return found
}

/** Picture and sound together, a second. */
export const mediaRenditionKbps = (rendition: MediaRendition): number =>
  rendition.videoKbps + rendition.audioKbps

/**
 * About how large a film of this length is in a rendition, with `soundTracks` of its sounds kept:
 * the picture's ceiling and each track's own rate, so never an underestimate. `0`: no sound.
 */
export function mediaRenditionBytes(
  id: MediaRenditionId,
  durationSec: number,
  soundTracks: number,
): number {
  const { videoKbps, audioKbps } = mediaRenditionOf(id)
  const kbps = videoKbps + audioKbps * Math.max(0, soundTracks)
  return Math.round((kbps * 1000 * durationSec) / 8)
}

export interface MediaPictureSize {
  readonly width: number | null
  readonly height: number | null
}

/**
 * The renditions a picture of this size offers, best first: only those it is LARGER than. A 480p
 * film offers no 720p, and no 480p either: that one is the film itself. A size that is not known
 * offers none.
 */
export function offeredMediaRenditions({ width, height }: MediaPictureSize): MediaRenditionId[] {
  if (width === null || height === null) return []
  return MEDIA_RENDITIONS.filter(
    (rendition) => width > rendition.width || height > rendition.height,
  ).map((rendition) => rendition.id)
}

// ── Automatic ───────────────────────────────────────────────────────────

/** What a title can be watched as: the film itself, or a rendition. */
export const MEDIA_DELIVERED_QUALITIES = ['original', ...MEDIA_RENDITION_IDS] as const
export const MediaDeliveredQualitySchema = z.enum(MEDIA_DELIVERED_QUALITIES)
export type MediaDeliveredQuality = z.infer<typeof MediaDeliveredQualitySchema>

export const MediaQualityOfferSchema = z.object({
  quality: MediaDeliveredQualitySchema,
  /** What it takes of the line, picture and sound; `null` when the film's own rate is not known. */
  kbps: z.number().int().positive().nullable(),
})
export type MediaQualityOffer = z.infer<typeof MediaQualityOfferSchema>

/** A quality is taken only when the line carries this many times its rate. */
export const AUTOMATIC_UP_HEADROOM = 1.5
/** The quality in use is left only when the line carries less than this many times its rate. */
export const AUTOMATIC_KEEP_HEADROOM = 1.15
/** After any change, none to a better quality for this long. */
export const AUTOMATIC_UP_DWELL_MS = 60_000

export interface AutomaticQualityInput {
  /** What the title offers, best first, as `openStream` answered it. */
  readonly offers: readonly MediaQualityOffer[]
  /** What the line was measured to carry; `null`: not measured yet. */
  readonly measuredKbps: number | null
  /** What is being watched; `null` at the start. */
  readonly current: MediaDeliveredQuality | null
  /** How long ago the quality last changed; `null` at the start. */
  readonly sinceChangeMs: number | null
}

/**
 * The quality Automatic watches at, for the hub at the start and for the app while it plays: one
 * rule, so the two never pull against each other.
 *
 * - Nothing measured: what is being watched stays; at the start, the best offer (at home the film
 *   itself, which costs the hub nothing).
 * - A film whose own rate is not known (`kbps: null`) is judged by the best smaller picture under
 *   it: it is the film itself on a line that carries that one, and only on a line that does not
 *   is a smaller picture made. Not known is not "too heavy": the hub must not encode what the
 *   line would have carried. With nothing smaller offered it is the film itself on any line.
 * - Down at once, as far as needed, when the line carries less than `AUTOMATIC_KEEP_HEADROOM` times
 *   what is being watched.
 * - Up only with `AUTOMATIC_UP_HEADROOM`, and not within `AUTOMATIC_UP_DWELL_MS` of the last change.
 *
 * Between the two factors nothing moves: that band is what keeps it from going back and forth.
 */
export function pickAutomaticQuality(input: AutomaticQualityInput): MediaDeliveredQuality {
  const { offers, measuredKbps, current, sinceChangeMs } = input
  const [best] = offers
  const lowest = offers.at(-1)
  if (best === undefined || lowest === undefined) return current ?? 'original'
  const at = current === null ? -1 : offers.findIndex((offer) => offer.quality === current)
  const held = at === -1 ? undefined : offers[at]
  if (measuredKbps === null) return held?.quality ?? best.quality

  /** What an offer takes of the line; of unknown rate, what the best known one under it takes. */
  const needs = (offer: MediaQualityOffer): number | null =>
    offer.kbps ??
    offers.slice(offers.indexOf(offer) + 1).find((lower) => lower.kbps !== null)?.kbps ??
    null
  const carries = (offer: MediaQualityOffer, headroom: number): boolean => {
    const kbps = needs(offer)
    return kbps === null || kbps * headroom <= measuredKbps
  }
  const bestCarried = (headroom: number, among: readonly MediaQualityOffer[]): MediaQualityOffer =>
    among.find((offer) => carries(offer, headroom)) ?? lowest

  if (held === undefined) return bestCarried(AUTOMATIC_UP_HEADROOM, offers).quality
  if (!carries(held, AUTOMATIC_KEEP_HEADROOM))
    return bestCarried(AUTOMATIC_KEEP_HEADROOM, offers.slice(at + 1)).quality
  if (sinceChangeMs !== null && sinceChangeMs < AUTOMATIC_UP_DWELL_MS) return held.quality
  const better = offers.slice(0, at).find((offer) => carries(offer, AUTOMATIC_UP_HEADROOM))
  return better?.quality ?? held.quality
}
