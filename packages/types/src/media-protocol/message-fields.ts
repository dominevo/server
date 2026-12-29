/** Fields the text messages of both directions share. */
import { z } from 'zod'
import { CamProfileSchema } from '../capabilities/schemas/streaming-shared.js'
import { CODEC_STRING, MAX_CODEC_STRING } from './payloads.js'

/** A field a message can do without: a value the reader cannot use is left out, the message stays. */
export const droppable = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined)

/** Chosen by the page, never reused on a connection: what is still on the way belongs to nobody else. */
export const MediaStreamIdSchema = z.number().int().min(1).max(0xffff)
export const MediaCounter32Schema = z.number().int().min(0).max(0xffff_ffff)
export const MediaCounter16Schema = z.number().int().min(0).max(0xffff)
export const MediaDurationSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

/**
 * The number a page gives a command of the timeline, so that it knows which one is answered. The
 * `run`, `gap`, `ended` or `refused` that answers it repeats it; a command that is overtaken gets no
 * answer, and what nobody asked for has no number. A hub or a page of before this leaves it out.
 */
export const MediaCommandIdSchema = droppable(MediaCounter32Schema)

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
 * One of a list of words. Hub and page are released apart, so a word the reader does not know becomes
 * `other`: the message that carries it must never be lost with it.
 */
export function openWordSchema<const T extends readonly string[]>(words: T) {
  return z.union([
    z.enum(words),
    z
      .string()
      .min(1)
      .max(64)
      .transform((): 'other' => 'other'),
  ])
}
