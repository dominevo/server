import { z } from 'zod'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import {
  MediaOfflineCopyIdSchema,
  MediaOfflineJobSchema,
  MediaOfflinePlanSchema,
} from './media-offline.js'
import { MediaRenditionIdSchema } from './media-renditions.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `media-transcode` — a library film that a player cannot take as it is, delivered as a segmented
 * playlist. A hub-placed singleton owned by the `media-transcode` addon of `addon-media-library`; `media-library` is its only
 * caller, and stays the only judge of who may see a title: this side asks it again while a session
 * is being read (`conversionSource`): a hidden title stops within ten seconds, a disabled account or a
 * withdrawn right within about fifteen (D1261).
 *
 * The picture is copied, or made smaller when the plan names a rendition (`media-renditions`,
 * D1347). The sound is copied, or converted when it alone is what the player cannot take; beside a
 * smaller picture it is always stereo AAC.
 *
 * A session is a random token in the path of its playlist. It lives in memory: a restart of the
 * addon ends every session.
 */

/**
 * Why a start was refused. `converter-busy`: every slot this person may have is taken.
 * `encoder-busy`: there is a slot, and as many smaller pictures as this hub makes at once are being
 * made. `detection-busy`:
 * the cameras' detection on this node is slower than normal, and conversions wait for it (D1282).
 * `disk-unknown`: the free space could not be read, which is not "enough".
 */
export const MEDIA_TRANSCODE_REFUSALS = [
  'conversion-off',
  'converter-busy',
  'encoder-busy',
  'detection-busy',
  'disk-full',
  'disk-unknown',
  'file-changed',
  'not-found',
  'access-unreadable',
] as const
export const MediaTranscodeRefusalSchema = z.enum(MEDIA_TRANSCODE_REFUSALS)
export type MediaTranscodeRefusal = z.infer<typeof MediaTranscodeRefusalSchema>

/**
 * Which limit refused a person, as numbers only: never who holds the slots, or for what. `everybody`:
 * every slot is taken. `person`: this person holds all they may, which says nothing about others.
 */
export const MediaConversionSlotsSchema = z.discriminatedUnion('of', [
  z.object({ of: z.literal('everybody'), used: NonNegativeInt, limit: NonNegativeInt }),
  z.object({ of: z.literal('person'), own: NonNegativeInt, ownLimit: NonNegativeInt }),
])
export type MediaConversionSlots = z.infer<typeof MediaConversionSlotsSchema>

/**
 * How a session ended: exactly one reason each. `detection-busy`: stopped to give the cameras way.
 * `too-slow`: this hub makes the smaller picture slower than the film plays.
 */
export const MEDIA_STREAM_END_REASONS = [
  'closed',
  'replaced',
  'lease-expired',
  'title-hidden',
  'file-changed',
  'disk-full',
  'format-changed',
  'converter-failed',
  'detection-busy',
  'too-slow',
  'max-age',
  'shutdown',
] as const
export const MediaStreamEndReasonSchema = z.enum(MEDIA_STREAM_END_REASONS)
export type MediaStreamEndReason = z.infer<typeof MediaStreamEndReasonSchema>

/**
 * `running`: the session holds a conversion slot. `sleeping`: nobody renewed it, its slot is free
 * and its address still works: the next segment asked for wakes it. An ended session, and one this
 * caller does not own, is `ended`; `endReason` is `null` when it is not known here any more.
 * `waitingFor`: a sleeping session was asked for and could not wake, and why; else `null`.
 */
export const MediaStreamStateSchema = z.object({
  state: z.enum(['running', 'sleeping', 'ended']),
  endReason: MediaStreamEndReasonSchema.nullable(),
  waitingFor: z.enum(['converter-busy', 'encoder-busy', 'detection-busy']).nullable(),
})
export type MediaStreamState = z.infer<typeof MediaStreamStateSchema>

/**
 * One text subtitle the stream offers as a rendition: a track inside the file, or a file beside it
 * (named by its id; the path comes from `conversionSource`, and only to whom may see the title).
 */
export const MediaTranscodeSubtitleSchema = z.object({
  /** What a player lists it as: readable, and unlike every other of this stream. */
  name: NonEmptyString,
  /** A language tag (`it`), `null` when the track says none. */
  language: z.string().nullable(),
  forced: z.boolean(),
  source: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('embedded'),
      /** The index of the track in the file. */
      stream: NonNegativeInt,
      /** `ass`: copied out as it is; `srt`: written as SRT. */
      format: z.enum(['ass', 'srt']),
    }),
    z.object({ kind: z.literal('file'), id: NonEmptyString }),
  ]),
})
export type MediaTranscodeSubtitle = z.infer<typeof MediaTranscodeSubtitleSchema>

/** What to make of the file. Decided by the library; nothing here names a path. */
export const MediaTranscodePlanSchema = z.object({
  /** The index of the picture in the file, and what it is; copied bit for bit without `rendition`. */
  videoStream: NonNegativeInt,
  videoCodec: z.enum(['h264', 'hevc']),
  /**
   * The smaller picture to make; absent: the picture is copied. With it `videoCodec` is not read,
   * the sound is stereo AAC, and `resolution` and `videoRange` are the source's, not the stream's:
   * a source that is `PQ` or `HLG` is mapped to SDR.
   */
  rendition: MediaRenditionIdSchema.optional(),
  /** The sound track to carry, by its index in the file; `null` for a film without sound. */
  audioStream: NonNegativeInt.nullable(),
  convertSound: z.boolean(),
  /** Where each segment starts, in the file's own time: 0, then keyframes only. */
  segmentStartsSec: z.array(z.number()).min(1).max(20_000),
  durationSec: z.number().positive(),
  startSec: z.number(),
  /** The file the segments were read from. Another size or date is another film. */
  size: NonNegativeInt,
  mtimeMs: NonNegativeInt,
  /** Why the film is not played as it is; for the log. */
  cause: z.string(),
  /** The size of the picture, as the probe read it; absent when not known. */
  resolution: z
    .object({ width: z.number().int().positive(), height: z.number().int().positive() })
    .optional(),
  /** The transfer of the picture; absent when not known for certain. */
  videoRange: z.enum(['SDR', 'PQ', 'HLG']).optional(),
  /** The text subtitles of the stream; absent or empty: the playlist has none. */
  subtitles: z.array(MediaTranscodeSubtitleSchema).max(64).optional(),
})
export type MediaTranscodePlan = z.infer<typeof MediaTranscodePlanSchema>

export const MediaTranscodeStartResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    streamId: z.string(),
    /** Hub-relative, and its own proof: it is written to no log. */
    url: z.string(),
    /** How often to renew. */
    renewEveryMs: NonNegativeInt,
  }),
  z.object({
    ok: z.literal(false),
    reason: MediaTranscodeRefusalSchema,
    /** With `converter-busy`; `null` for every other reason. */
    slots: MediaConversionSlotsSchema.nullable(),
  }),
])
export type MediaTranscodeStartResult = z.infer<typeof MediaTranscodeStartResultSchema>

/** What this hub makes at once, for what the library offers. */
export const MediaTranscodeLimitsSchema = z.object({
  /** Smaller pictures made at once; `0`: this hub makes none, and none is offered. */
  maxEncodes: NonNegativeInt,
})
export type MediaTranscodeLimits = z.infer<typeof MediaTranscodeLimitsSchema>

const SessionOfInputSchema = z.object({ streamId: NonEmptyString, userId: NonEmptyString })

export const mediaTranscodeCapability = {
  name: 'media-transcode',
  scope: 'system',
  mode: 'singleton',
  internal: true,
  mount: { kind: 'hub-only' },
  methods: {
    /**
     * Open a stream of one title for one person on one device; the one that device had is replaced.
     * For the media library's own use.
     */
    start: method(
      z.object({
        itemId: NonEmptyString,
        userId: NonEmptyString,
        /** What the device calls itself: one conversion per person and device. */
        clientId: NonEmptyString,
        plan: MediaTranscodePlanSchema,
      }),
      MediaTranscodeStartResultSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
    /** Keep a stream's conversion slot. For the media library's own use. */
    renew: method(SessionOfInputSchema, MediaStreamStateSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
    /** End a stream and delete what it wrote. For the media library's own use. */
    close: method(SessionOfInputSchema, MediaStreamStateSchema, {
      kind: 'mutation',
      auth: 'admin',
      role: 'admin',
    }),
    /**
     * How many smaller pictures this hub makes at once. The library asks before it offers one:
     * `0` offers none. For the media library's own use.
     */
    limits: method(z.object({}), MediaTranscodeLimitsSchema, { auth: 'admin', role: 'admin' }),
    /**
     * Queue the files of an offline copy; asked again for the same job it changes nothing but a
     * failed one, which is tried again. For the media library's own use.
     */
    makeOffline: method(
      z.object({
        jobId: MediaOfflineCopyIdSchema,
        itemId: NonEmptyString,
        userIds: z.array(NonEmptyString).min(1),
        plan: MediaOfflinePlanSchema,
      }),
      z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true) }),
        z.object({ ok: z.literal(false), reason: z.literal('conversion-off') }),
      ]),
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
    /** Where each job stands; one this converter does not hold is left out. */
    offlineJobs: method(
      z.object({ jobIds: z.array(MediaOfflineCopyIdSchema).max(500) }),
      z.array(MediaOfflineJobSchema),
      { auth: 'admin', role: 'admin' },
    ),
    /** Stop a job and delete its files. For the media library's own use. */
    removeOffline: method(
      z.object({ jobId: MediaOfflineCopyIdSchema }),
      z.object({ removed: z.boolean() }),
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'converting a film is how the media app plays it, not a device action',
  },
} as const satisfies CapabilityDefinition

export type IMediaTranscodeProvider = InferProvider<typeof mediaTranscodeCapability>
