/** Fields the text messages of both directions share. */
import { z } from 'zod'
import { CamProfileSchema } from '../capabilities/schemas/streaming-shared.js'
import { CODEC_STRING, MAX_CODEC_STRING } from './payloads.js'

/** Chosen by the page, unique on its connection while the stream is open. */
export const MediaStreamIdSchema = z.number().int().min(1).max(0xffff)
export const MediaCounter32Schema = z.number().int().min(0).max(0xffff_ffff)
export const MediaCounter16Schema = z.number().int().min(0).max(0xffff)
export const MediaDurationSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

/** A position: epoch ms, or ms from the first picture while the stream shows a clip. */
export const MediaPositionSchema = z.number().int().min(0).max(8_640_000_000_000_000)
export const MediaCodecStringSchema = z.string().max(MAX_CODEC_STRING).regex(CODEC_STRING)

/** What a person can choose. A hub that does not serve `auto` here refuses it with `fallback`. */
export const MediaQualitySchema = z.enum([...CamProfileSchema.options, 'auto'])
export type MediaQuality = z.infer<typeof MediaQualitySchema>

export const MEDIA_MIN_RATE = 0.25
export const MEDIA_MAX_RATE = 64
/** Negative is backwards. Never 0: standing still is `pause`. */
export const MediaRateSchema = z
  .number()
  .min(-MEDIA_MAX_RATE)
  .max(MEDIA_MAX_RATE)
  .refine((rate) => Math.abs(rate) >= MEDIA_MIN_RATE)

/**
 * A reason word. Hub and page are released apart, so a word the reader does not know becomes
 * `other`: the refusal or the end it explains must never be lost with it.
 */
export function openReasonSchema<const T extends readonly [string, ...string[]]>(words: T) {
  return z.union([
    z.enum(words),
    z
      .string()
      .min(1)
      .max(64)
      .transform((): 'other' => 'other'),
  ])
}
