/** Page to hub, as JSON text. `t` names the message; `stream` is there when it concerns one. */
import { z } from 'zod'
import { WatchLiveIntentSchema } from '../watch-live/watch-live-protocol.js'
import { MediaByeSchema } from './close.js'
import {
  droppable,
  MediaCodecStringSchema,
  MediaCommandIdSchema,
  MediaCounter32Schema,
  MediaDurationSchema,
  MediaPositionSchema,
  MediaQualitySchema,
  MediaRateSchema,
  MediaStreamIdSchema,
} from './message-fields.js'
import { decodeMediaText, type MediaTextResult } from './message-text.js'
import { STREAM_VALUES_MAX_ASKED, StreamValueWordSchema } from './stream-values.js'

/** An id of the provider's own making: any text, without what no id has. */
const ClipIdSchema = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^\P{C}+$/u)
/** The id of an addon. */
const ClipProviderSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9@/._-]+$/)

/** Where a stream starts. One that starts in a recording or a clip never touches the live camera. */
export const MediaStartSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('live'),
    /** `play`: a person asked, a sleeping camera may be woken. `glance`: anything else, a reopen too. */
    intent: WatchLiveIntentSchema,
  }),
  z.object({ kind: z.literal('recorded'), atMs: MediaPositionSchema }),
  z.object({
    kind: z.literal('clip'),
    clipId: ClipIdSchema,
    /** Which provider holds the file. */
    provider: ClipProviderSchema,
    /** From the first picture of the clip. Required: a missing position is not zero. */
    offsetMs: MediaDurationSchema,
  }),
])
export type MediaStart = z.infer<typeof MediaStartSchema>

/**
 * The device's own answers for exact codec strings. A string in neither list was never asked: the hub
 * refuses with `codec-unasked` and names it, the page asks its decoder and opens again.
 */
export const MediaAcceptSchema = z.object({
  yes: z.array(MediaCodecStringSchema).max(32),
  no: z.array(MediaCodecStringSchema).max(32),
})
export type MediaAccept = z.infer<typeof MediaAcceptSchema>

/** The size of the view on the screen, in CSS px. */
export const MediaViewSizeSchema = z.object({
  width: z.number().positive().max(100_000),
  height: z.number().positive().max(100_000),
})
export type MediaViewSize = z.infer<typeof MediaViewSizeSchema>

/** The id the page gives a gesture, so that its lines and the hub's can be joined. */
const GestureIdSchema = z.string().min(1).max(128)
const onStream = { stream: MediaStreamIdSchema }
/** The kinds of values a stream wants, all of them each time. One the hub does not know is answered. */
const AskedValuesSchema = z.array(StreamValueWordSchema).max(STREAM_VALUES_MAX_ASKED)
/** A command of the timeline that is answered by its number. */
const onTimeline = { ...onStream, cmd: MediaCommandIdSchema }

export const PageMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), caps: z.array(z.string().min(1).max(64)).max(32) }),
  z.object({ t: z.literal('ping'), id: MediaCounter32Schema }),
  MediaByeSchema,
  z.object({
    t: z.literal('open'),
    ...onStream,
    /** The numeric device id. */
    camera: z.number().int().positive(),
    start: MediaStartSchema,
    profile: MediaQualitySchema,
    accept: MediaAcceptSchema,
    /** For `auto`: a view the size of a tile stays on the smallest quality. Without it, any size. */
    view: droppable(MediaViewSizeSchema),
    /** Send sound from the start. */
    audio: z.boolean(),
    /** The page can talk: answer whether the camera can be talked to. */
    talk: z.boolean(),
    /**
     * `false`: a live stream without pictures, sound and talk only, where `welcome` names
     * `sound-only` (D1335). The page need not send `ack` for it. Absent or `true`: pictures.
     */
    pictures: z.boolean().optional(),
    /**
     * The values of the stream to send with it, where `welcome` names `values`. Absent: none.
     * Only a live stream with pictures has any.
     */
    values: droppable(AskedValuesSchema),
  }),
  z.object({ t: z.literal('close'), ...onStream }),
  z.object({
    t: z.literal('ack'),
    ...onStream,
    /**
     * The newest `video-unit` taken, whole. Pictures only: sound and stills overtake the pieces of
     * a picture, so their numbers say nothing about the pictures before them.
     */
    seq: MediaCounter32Schema,
    /** Picture time waiting in the page. */
    bufferMs: MediaDurationSchema,
  }),
  z.object({ t: z.literal('setProfile'), ...onStream, profile: MediaQualitySchema }),
  /**
   * More answers of the device, for a stream that is open: `auto` named a codec string it was never
   * asked about (`why: 'codec-unasked'`). They are added to those of `open`.
   */
  z.object({ t: z.literal('accept'), ...onStream, ...MediaAcceptSchema.shape }),
  z.object({ t: z.literal('setAudio'), ...onStream, on: z.boolean() }),
  /** The kinds of values wanted from now on, replacing those asked before. Empty: none. */
  z.object({ t: z.literal('setValues'), ...onStream, values: AskedValuesSchema }),
  /**
   * `on`: leave "Automatic" where it stands, as while the page writes the stream to a file. The hub
   * holds it for a bounded time and says for how long (`autoHold`); saying it again starts that time
   * again. `false`: judge again.
   */
  z.object({ t: z.literal('setAutoHold'), ...onStream, on: z.boolean() }),
  z.object({ t: z.literal('keyframe'), ...onStream }),
  z.object({ t: z.literal('warm'), ...onStream, atMs: MediaPositionSchema }),
  z.object({ t: z.literal('scrubStart'), ...onStream, dragId: droppable(GestureIdSchema) }),
  z.object({
    t: z.literal('scrubTo'),
    ...onTimeline,
    atMs: MediaPositionSchema,
    /** How the finger was read (jog dial or absolute) and its speed in CSS px/s: for the log. */
    mode: droppable(z.enum(['fine', 'coarse'])),
    velocity: droppable(z.number()),
  }),
  z.object({
    t: z.literal('scrubCommit'),
    ...onTimeline,
    atMs: MediaPositionSchema,
    dragId: droppable(GestureIdSchema),
  }),
  z.object({ t: z.literal('seek'), ...onTimeline, atMs: MediaPositionSchema }),
  z.object({ t: z.literal('setRate'), ...onTimeline, rate: MediaRateSchema }),
  z.object({ t: z.literal('pause'), ...onTimeline }),
  z.object({ t: z.literal('resume'), ...onTimeline }),
  z.object({
    t: z.literal('step'),
    ...onTimeline,
    dir: z.union([z.literal(1), z.literal(-1)]),
    stepId: droppable(GestureIdSchema),
  }),
  z.object({ t: z.literal('goLive'), ...onTimeline }),
  /** `talkSid`: the session the gated talk request opened. */
  z.object({ t: z.literal('talk.start'), ...onStream, talkSid: z.string().min(1).max(128) }),
  z.object({ t: z.literal('talk.stop'), ...onStream }),
])
export type PageMessage = z.infer<typeof PageMessageSchema>

const NAMES: ReadonlySet<string> = new Set(
  PageMessageSchema.options.map((option) => option.shape.t.value),
)

export const decodePageMessage = (text: string): MediaTextResult<PageMessage> =>
  decodeMediaText(text, PageMessageSchema, NAMES)
