/** Hub to page, as JSON text. `t` names the message; `stream` is there when it concerns one. */
import { z } from 'zod'
import { CamProfileSchema } from '../capabilities/schemas/streaming-shared.js'
import { WATCH_TALK_REFUSAL_REASONS } from '../watch-live/watch-talk-protocol.js'
import { MediaByeSchema } from './close.js'
import { LiveProtocolDefaultSchema } from './live-protocol-default.js'
import {
  droppable,
  MediaCodecStringSchema,
  MediaCommandIdSchema,
  MediaCounter16Schema,
  MediaCounter32Schema,
  MediaDurationSchema,
  MediaPositionSchema,
  MediaRateSchema,
  MediaStreamIdSchema,
  openWordSchema,
} from './message-fields.js'
import { decodeMediaText, type MediaTextResult } from './message-text.js'
import {
  STREAM_VALUES_MAX_ASKED,
  StreamValueRefusedSchema,
  StreamValueWordSchema,
} from './stream-values.js'

/** The limits in force for THIS connection. The page obeys them and has no number of its own. */
export const MediaLimitsSchema = z.object({ streams: z.number().int().positive() })
export type MediaLimits = z.infer<typeof MediaLimitsSchema>

/** What this hub serves beside the first version. A page asks for nothing that is not named here. */
export const MEDIA_FEATURES = [
  /** `open` with `profile: 'auto'` for a live picture, with all that belongs to it (D1316). */
  'auto',
  /**
   * Sound with a live picture, and with a recording at normal speed. Without the word `opened.audio`
   * says nothing about the camera.
   */
  'sound',
  /** A start in a recording, and every command of the timeline. Without it no camera has recordings here. */
  'recorded',
  /** `talk.start` on a live stream. Whether a camera can be talked to is in its `opened`. */
  'talk',
  /** A start in a clip that a provider keeps, on the camera itself or on a home hub. */
  'clips',
  /** `open` with `pictures: false`: sound and talk of a live camera, and no picture (D1335). */
  'sound-only',
  /**
   * `clock` on a live stream with pictures: where this hub places sound on it. A page that plays the
   * sound of the camera from another stream needs nothing else to keep it with its picture.
   */
  'sound-clock',
  /**
   * `open.values` and `setValues`: the values of a live stream (boxes, motion, the sound level)
   * travel on it as the binary kind `values`, answered by the `values` message. Not asked, not sent.
   */
  'values',
  /** `setAutoHold`: "Automatic" stays where it stands for a while, answered by `autoHold`. */
  'auto-hold',
] as const
export type MediaFeature = (typeof MEDIA_FEATURES)[number]

/** What a reader with this list makes of the words of a hub: one it does not know is left out. */
export const featuresKnownBy = <T extends string>(known: readonly T[]) =>
  z
    .array(z.string().min(1).max(64))
    .max(32)
    .transform((words) => known.filter((feature) => words.includes(feature)))
const KnownFeaturesSchema = featuresKnownBy(MEDIA_FEATURES)

/** The words of the live and talk planes, and what only this protocol can refuse. */
export const MediaRefusalWordSchema = openWordSchema([
  ...WATCH_TALK_REFUSAL_REASONS,
  /** The device said no, and there is no stream or conversion for it. */
  'codec-unsupported',
  /** The device was never asked about `codec`: ask it and open again. */
  'codec-unasked',
  /** This hub does not serve that command, or that quality, here. */
  'command-unsupported',
])
export type MediaRefusalWord = z.infer<typeof MediaRefusalWordSchema>

const onStream = { stream: MediaStreamIdSchema }

/** Where "Automatic" stands (D1316). Only a stream opened with `auto` has it. */
const AutoStateSchema = z.object({
  /** `smallest`: 360 lines, below every quality of the camera. */
  step: openWordSchema([...CamProfileSchema.options, 'smallest']),
  why: openWordSchema([
    /** Every stream begins at the smallest quality of the camera. */
    'start',
    /** Up: the link proved that it carries it. */
    'link-proven',
    /** Down: the link does not keep up. */
    'link-behind',
    /** It would change, but that needs a conversion the busy hub does not start now. */
    'detection-busy',
    /** It would go up, but the device was never asked about `codec`: answer with `accept`. */
    'codec-unasked',
  ]),
  codec: droppable(MediaCodecStringSchema),
})
export type MediaAutoState = z.infer<typeof AutoStateSchema>

const KnownProfilesSchema = z
  .array(z.string())
  .max(32)
  .transform((words) => CamProfileSchema.options.filter((profile) => words.includes(profile)))

/** What is on the wire now. Quality menu and notices are drawn from it. */
const servedPicture = {
  /** `null` for a file that has no quality of its own. */
  served: openWordSchema(CamProfileSchema.options).nullable(),
  codecPath: openWordSchema(['as-is', 'lower-stream', 'converted']),
  /**
   * Smaller than asked. `detection-busy`, `conversion-starting`: for a while, the full quality comes by
   * itself. `conversion-failed`: for as long as this stream is open. `link-slow`: the last step of
   * `auto`; it goes up again with the link.
   */
  reduced: openWordSchema([
    'detection-busy',
    'conversion-starting',
    'conversion-failed',
    'link-slow',
  ]).nullable(),
  auto: droppable(AutoStateSchema),
}

const SilenceReasonSchema = openWordSchema([
  'not-asked',
  'no-track',
  'unsupported-codec',
  /** Sound plays at normal speed only. */
  'rate',
  'failed',
])

export const HubMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('welcome'),
    limits: MediaLimitsSchema,
    /** Absent: a hub from before there were any. */
    features: droppable(KnownFeaturesSchema),
    /** Absent: a hub from before it said one. A word this reader does not know is dropped. */
    liveProtocolDefault: droppable(LiveProtocolDefaultSchema),
  }),
  z.object({ t: z.literal('pong'), id: MediaCounter32Schema }),
  MediaByeSchema,
  z.object({
    t: z.literal('opened'),
    ...onStream,
    /** The qualities this camera has; one the reader does not know is left out. */
    profiles: KnownProfilesSchema,
    ...servedPicture,
    /**
     * Is there sound to ask for, can the camera be talked to, are there recordings. `audio` speaks of
     * what the stream starts with, the camera or its recording; later the `audio` message says it.
     */
    audio: z.boolean(),
    talk: z.boolean(),
    recorded: z.boolean(),
  }),
  z.object({
    t: z.literal('refused'),
    ...onStream,
    /** The `t` of the message that was refused. */
    command: z.string().min(1).max(64),
    reason: MediaRefusalWordSchema,
    /** Take the whole view to the other transport. `false`: show the reason, or ask again. */
    fallback: z.boolean(),
    /** `codec-unasked` and `codec-unsupported`: which one. */
    codec: droppable(MediaCodecStringSchema),
    cmd: MediaCommandIdSchema,
    /** `battery-asleep`: an `open` with `intent: 'play'` would wake it. */
    wakeable: droppable(z.boolean()),
    retryAfterS: droppable(z.number().int().positive()),
  }),
  z.object({
    t: z.literal('state'),
    ...onStream,
    state: openWordSchema(['waking', 'loading', 'converting', 'live', 'playing', 'paused']),
    /** Only on the answer to a `goLive` of a stream that shows live pictures already. */
    cmd: MediaCommandIdSchema,
  }),
  /** What the attach cost and gave, once per attach. */
  z.object({
    t: z.literal('attach'),
    ...onStream,
    burstMs: MediaDurationSchema,
    burstBytes: MediaDurationSchema,
    drainMs: MediaDurationSchema,
    source: openWordSchema(['current-gop', 'next-keyframe', 'recorded', 'clip']),
  }),
  /**
   * A new source, position or speed. The moment of a picture of this run is
   * `atMs + (time - ptsBase) * rate`; pictures of an older run are thrown away.
   */
  z.object({
    t: z.literal('run'),
    ...onStream,
    run: MediaCounter16Schema,
    source: openWordSchema(['live', 'recorded', 'clip']),
    atMs: MediaPositionSchema,
    rate: MediaRateSchema,
    ptsBase: MediaCounter32Schema,
    cmd: MediaCommandIdSchema,
  }),
  /**
   * Where the hub places sound on a live run from now on: what it hears at `atMs` on its clock has
   * time `timeMs` on this stream. Said with the run, and again whenever that place moves. A stream
   * without pictures says the same moment in its own `run`: `atMs` there is its time `ptsBase`.
   */
  z.object({
    t: z.literal('clock'),
    ...onStream,
    run: MediaCounter16Schema,
    atMs: MediaPositionSchema,
    timeMs: MediaCounter32Schema,
  }),
  /** The picture served changed after `opened`. */
  z.object({ t: z.literal('profile'), ...onStream, ...servedPicture }),
  /** Pictures the hub left out because the page fell behind. */
  z.object({
    t: z.literal('drop'),
    ...onStream,
    pictures: z.number().int().positive(),
    durationMs: MediaDurationSchema,
  }),
  /** No footage at `atMs`. `nextAtMs`: where it goes on, `null` when it does not. */
  z.object({
    t: z.literal('gap'),
    ...onStream,
    atMs: MediaPositionSchema,
    nextAtMs: MediaPositionSchema.nullable(),
    cmd: MediaCommandIdSchema,
  }),
  z.object({
    t: z.literal('ended'),
    ...onStream,
    reason: openWordSchema(['closed', 'clip-end', 'recording-end', 'source-lost', 'failed']),
    fallback: z.boolean(),
    cmd: MediaCommandIdSchema,
  }),
  /** What is known of the clip a stream shows: after `opened`, and again each time more is known. */
  z.object({
    t: z.literal('clipInfo'),
    ...onStream,
    /** Measured on the file; `null` while it is not known, or when it could not be, never 0. */
    durationMs: z.number().int().positive().nullable(),
    /** The clip has sound that can be given, whether or not somebody asked for it. */
    audio: z.boolean(),
    audioReason: SilenceReasonSchema.nullable(),
    /** The provider says the file did not arrive whole; `null` when it does not say so. */
    incomplete: openWordSchema(['stream-short', 'stream-empty']).nullable(),
    /**
     * Any position behind the picture that is shown can be asked for. `false`: at most the few
     * seconds the hub still holds. Absent: the hub does not say.
     */
    seekBack: z.boolean().optional(),
    /** `scrubStart` and `scrubTo` are answered. Absent: the hub does not say. */
    drag: z.boolean().optional(),
    /** The speeds this clip plays at, ascending. A faster one is answered with the fastest of them. */
    rates: z.array(z.number().positive()).min(1).readonly().optional(),
  }),
  /** Whether sound is being sent, each time that changes. */
  z.object({
    t: z.literal('audio'),
    ...onStream,
    on: z.boolean(),
    reason: SilenceReasonSchema.nullable(),
  }),
  /**
   * Which of the kinds a stream asked for it gets as the binary kind `values`, and which not and
   * why. Said after every `open` or `setValues` that names any, and again whenever it changes.
   */
  z.object({
    t: z.literal('values'),
    ...onStream,
    given: z.array(StreamValueWordSchema).max(STREAM_VALUES_MAX_ASKED),
    refused: z.array(StreamValueRefusedSchema).max(STREAM_VALUES_MAX_ASKED),
  }),
  /**
   * Whether "Automatic" is held where it stands. The answer to `setAutoHold`, and said again with
   * `on: false` when the hold ends by itself after `forMs`.
   */
  z.object({
    t: z.literal('autoHold'),
    ...onStream,
    on: z.boolean(),
    /** How long the hold lasts at most, from now. Absent when it is off. */
    forMs: droppable(MediaDurationSchema),
  }),
  z.object({ t: z.literal('talk.started'), ...onStream }),
  /** Never says who is talking. */
  z.object({ t: z.literal('talk.refused'), ...onStream, reason: MediaRefusalWordSchema }),
  /** The newest voice frame taken: the page stops sending when too much is unconfirmed. */
  z.object({ t: z.literal('talk.ack'), ...onStream, seq: MediaCounter32Schema }),
  z.object({
    t: z.literal('talk.ended'),
    ...onStream,
    reason: openWordSchema([
      'stopped',
      'silence',
      'time-limit',
      'session-gone',
      'access-changed',
      'failed',
    ]),
  }),
])
export type HubMessage = z.infer<typeof HubMessageSchema>

const NAMES: ReadonlySet<string> = new Set(
  HubMessageSchema.options.map((option) => option.shape.t.value),
)

export const decodeHubMessage = (text: string): MediaTextResult<HubMessage> =>
  decodeMediaText(text, HubMessageSchema, NAMES)
