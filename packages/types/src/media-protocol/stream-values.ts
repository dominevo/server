/**
 * The values of a stream on the live protocol (planning#1769): boxes, motion, the sound level and
 * the like, each at the time of the picture it belongs to.
 *
 * They travel as the binary kind `values`: the usual header, then one JSON object as UTF-8 with one
 * property per kind, {@link STREAM_VALUES_MAX_BYTES} at most and never in pieces. Each property is
 * the whole state of that kind at the time of the message, never a difference.
 *
 * - A property that is missing is no news. `null` is "not known", which is never "nothing there";
 *   an empty list is "known, nothing there".
 * - A property a reader does not know is ignored; one that does not validate is dropped alone.
 * - A rectangle is `[x, y, width, height]`, 0..1 of the picture.
 * - `more` counts what the bound of a list left out, never what the person may not see.
 * - A kind with `holdMs` counts for so long without a newer one. `parked`, `occupancy`, `osd` and
 *   `viewers` are whole states: each counts until the next one, or another run.
 *
 * The cases both ends are tested against are in `vectors/values.json`.
 */
import { z } from 'zod'
import { OsdVirtualLineSchema } from '../capabilities/schemas/osd-virtual-line.js'
import { openWordSchema } from './message-fields.js'

/** Every kind of value there is. A stream gets only those it asked for and may read. */
export const STREAM_VALUE_KINDS = [
  'boxes',
  'motion',
  'motionRaw',
  'parked',
  'occupancy',
  'osd',
  'viewers',
  'ringing',
  'audioLevel',
] as const
export type StreamValueKind = (typeof STREAM_VALUE_KINDS)[number]

export function isStreamValueKind(word: string): word is StreamValueKind {
  return STREAM_VALUE_KINDS.some((kind) => kind === word)
}

/** One message, as UTF-8. What does not fit is left out whole, never cut. */
export const STREAM_VALUES_MAX_BYTES = 16 * 1024
/** The most boxes, regions or parked objects of one list. */
export const STREAM_VALUES_MAX_ITEMS = 64
/** The most text lines. */
export const STREAM_VALUES_MAX_LINES = 32
/** Kinds one stream asks for at once: every kind of this version, and room for later ones. */
export const STREAM_VALUES_MAX_ASKED = 32

/** A kind as a page names it: one this hub does not know is answered, not refused as a message. */
export const StreamValueWordSchema = z.string().min(1).max(64)

/** Why a kind that was asked for is not sent. */
export const STREAM_VALUE_REFUSALS = [
  /** This person may not read it. The page does not ask for it another way. */
  'not-allowed',
  /** This hub does not know the kind. */
  'unknown-kind',
  /** Nothing produces it for this camera now. A new answer follows when that changes. */
  'not-available',
] as const
export type StreamValueRefusal = (typeof STREAM_VALUE_REFUSALS)[number]

export const StreamValueRefusedSchema = z.object({
  kind: StreamValueWordSchema,
  reason: openWordSchema(STREAM_VALUE_REFUSALS),
})

const HoldMsSchema = z.number().int().min(0)
const PartSchema = z.number().min(0).max(1)
/** `[x, y, width, height]`, 0..1 of the picture. */
export const StreamRectSchema = z.tuple([PartSchema, PartSchema, PartSchema, PartSchema])
export type StreamRect = z.infer<typeof StreamRectSchema>
const WordSchema = z.string().min(1).max(64)
const IdSchema = z.string().min(1).max(128)
const CountSchema = z.number().int().min(0)
const MoreSchema = CountSchema.default(0)
const RegionsSchema = z.array(StreamRectSchema).max(STREAM_VALUES_MAX_ITEMS)

export const StreamBoxSchema = z.object({
  id: IdSchema,
  /** What the box is of: `object`, `face`, `plate`. */
  kind: WordSchema,
  cls: WordSchema,
  score: PartSchema,
  /** The name on a face or a plate. `null`: none. */
  label: z.string().max(256).nullable(),
  box: StreamRectSchema,
})
export type StreamBox = z.infer<typeof StreamBoxSchema>

export const BoxesValueSchema = z.object({
  holdMs: HoldMsSchema,
  /** Highest score first. */
  items: z.array(StreamBoxSchema).max(STREAM_VALUES_MAX_ITEMS),
  more: MoreSchema,
})
export type BoxesValue = z.infer<typeof BoxesValueSchema>

export const MotionValueSchema = z.object({
  holdMs: HoldMsSchema,
  on: z.boolean(),
  /** The regions that passed the camera's own bar. */
  passed: RegionsSchema,
  more: MoreSchema,
})
export type MotionValue = z.infer<typeof MotionValueSchema>

export const MotionRawValueSchema = z.object({
  holdMs: HoldMsSchema,
  regions: RegionsSchema,
  more: MoreSchema,
})
export type MotionRawValue = z.infer<typeof MotionRawValueSchema>

export const ParkedItemSchema = z.object({
  id: IdSchema,
  cls: WordSchema,
  box: StreamRectSchema,
  /** How long it had been parked at the time of the message. `null`: not known, never 0. */
  forMs: CountSchema.nullable(),
})
export type ParkedItem = z.infer<typeof ParkedItemSchema>

export const ParkedValueSchema = z.object({
  items: z.array(ParkedItemSchema).max(STREAM_VALUES_MAX_ITEMS),
  more: MoreSchema,
})
export type ParkedValue = z.infer<typeof ParkedValueSchema>

export const OccupancyValueSchema = z.object({
  /** Highest count first. Empty: the scene is known to be empty. */
  counts: z.array(z.object({ cls: WordSchema, count: CountSchema })).max(STREAM_VALUES_MAX_ITEMS),
  /** `null`: not known, on its own. */
  parked: CountSchema.nullable(),
})
export type OccupancyValue = z.infer<typeof OccupancyValueSchema>

/** The rendered virtual lines of the camera, as `osdManager.getVirtualOsd` gives them. */
export const OsdValueSchema = z.object({
  lines: z.array(OsdVirtualLineSchema).max(STREAM_VALUES_MAX_LINES),
})
export type OsdValue = z.infer<typeof OsdValueSchema>

/** How many watch live. Never who. */
export const ViewersValueSchema = z.object({ count: CountSchema })
export type ViewersValue = z.infer<typeof ViewersValueSchema>

/** A doorbell that is pressed. Never the only way a ring is told. */
export const RingingValueSchema = z.object({ on: z.boolean(), holdMs: HoldMsSchema })
export type RingingValue = z.infer<typeof RingingValueSchema>

export const AudioLevelValueSchema = z
  .object({
    /** The range the level counts for, on the stream's own timeline. The message's time is `fromMs`. */
    fromMs: z.number().int().min(0),
    toMs: z.number().int().min(0),
    dbfs: z.number(),
    /** A sound was recognised in it. */
    heard: z.boolean(),
  })
  .refine((level) => level.toMs >= level.fromMs)
export type AudioLevelValue = z.infer<typeof AudioLevelValueSchema>

/** What one message says. A kind that is left out is no news; `null` is "not known". */
export interface StreamValues {
  readonly boxes?: BoxesValue | null
  readonly motion?: MotionValue | null
  readonly motionRaw?: MotionRawValue | null
  readonly parked?: ParkedValue | null
  readonly occupancy?: OccupancyValue | null
  readonly osd?: OsdValue | null
  readonly viewers?: ViewersValue | null
  readonly ringing?: RingingValue | null
  readonly audioLevel?: AudioLevelValue | null
}

const PayloadSchema = z.record(z.string(), z.unknown())
type Payload = z.infer<typeof PayloadSchema>

/** `undefined`: no news of this kind. */
function kindOf<T>(
  payload: Payload,
  kind: StreamValueKind,
  schema: z.ZodType<T>,
): T | null | undefined {
  const said = payload[kind]
  if (said === undefined) return undefined
  if (said === null) return null
  const read = schema.safeParse(said)
  return read.success ? read.data : undefined
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const said = <K extends StreamValueKind>(kind: K, value: StreamValues[K]): StreamValues =>
  value === undefined ? {} : { [kind]: value }

/** `null`: the payload is not one JSON object, so the message is not taken. */
export function readStreamValues(text: string): StreamValues | null {
  const payload = PayloadSchema.safeParse(parsed(text))
  if (!payload.success) return null
  const { data } = payload
  return {
    ...said('boxes', kindOf(data, 'boxes', BoxesValueSchema)),
    ...said('motion', kindOf(data, 'motion', MotionValueSchema)),
    ...said('motionRaw', kindOf(data, 'motionRaw', MotionRawValueSchema)),
    ...said('parked', kindOf(data, 'parked', ParkedValueSchema)),
    ...said('occupancy', kindOf(data, 'occupancy', OccupancyValueSchema)),
    ...said('osd', kindOf(data, 'osd', OsdValueSchema)),
    ...said('viewers', kindOf(data, 'viewers', ViewersValueSchema)),
    ...said('ringing', kindOf(data, 'ringing', RingingValueSchema)),
    ...said('audioLevel', kindOf(data, 'audioLevel', AudioLevelValueSchema)),
  }
}
