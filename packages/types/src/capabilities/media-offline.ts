/**
 * The shapes of a film or an episode taken offline on a phone (D1346): the choices, the copies a
 * person asked for, the files of a package, and what the converter is asked to make.
 *
 * A copy is ONE finished set of files. A file's address carries a single-purpose ticket: nothing else.
 */
import { z } from 'zod'
import { NonEmptyString, NonNegativeInt } from '../schema-parts.js'
import { MediaRenditionIdSchema } from './media-renditions.js'

/**
 * `original`: the picture as it is. `good` and `light`: a smaller one the hub makes, the `720p` and
 * the `480p` of `media-renditions`; offered only for a film larger than that.
 */
export const MEDIA_OFFLINE_CHOICES = ['original', 'good', 'light'] as const
export const MediaOfflineChoiceSchema = z.enum(MEDIA_OFFLINE_CHOICES)
export type MediaOfflineChoice = z.infer<typeof MediaOfflineChoiceSchema>

/** What a copy is asked and answered by: a copy id is a digest, and names a folder. */
export const MediaOfflineCopyIdSchema = z.string().regex(/^[a-f0-9]{32}$/)

export const MediaOfflineOptionSchema = z.object({
  choice: MediaOfflineChoiceSchema,
  /**
   * `null` when it is not known. Of a smaller copy: with the one sound track a copy has when none
   * is chosen; every track chosen beyond it adds its own rate (`mediaRenditionBytes`).
   */
  sizeBytes: NonNegativeInt.nullable(),
  /** The size is a guess, not the size of a file that exists. */
  sizeEstimated: z.boolean(),
  /** A file has to be made before it can be fetched. */
  mustPrepare: z.boolean(),
})
export type MediaOfflineOption = z.infer<typeof MediaOfflineOptionSchema>

export const MediaOfflineAudioTrackSchema = z.object({
  /** The index of the track in the film. */
  index: NonNegativeInt,
  language: z.string().nullable(),
  title: z.string().nullable(),
  channels: NonNegativeInt.nullable(),
  isDefault: z.boolean(),
})
export type MediaOfflineAudioTrack = z.infer<typeof MediaOfflineAudioTrackSchema>

export const MediaOfflineSubtitleSchema = z.object({
  /** What `prepareOfflineCopy` is asked by: a track inside the film, or a file beside it. */
  id: NonEmptyString,
  name: NonEmptyString,
  language: z.string().nullable(),
  forced: z.boolean(),
  /** Choosing it makes the copy one that has to be prepared: a track inside the film. */
  mustPrepare: z.boolean(),
})
export type MediaOfflineSubtitle = z.infer<typeof MediaOfflineSubtitleSchema>

/** Why a title offers no choice. */
export const MEDIA_OFFLINE_UNAVAILABLE = ['not-probed', 'picture-conversion-needed'] as const
export const MediaOfflineUnavailableSchema = z.enum(MEDIA_OFFLINE_UNAVAILABLE)
export type MediaOfflineUnavailable = z.infer<typeof MediaOfflineUnavailableSchema>

export const MediaOfflineOptionsSchema = z.object({
  choices: z.array(MediaOfflineOptionSchema).readonly(),
  audioTracks: z.array(MediaOfflineAudioTrackSchema).readonly(),
  subtitles: z.array(MediaOfflineSubtitleSchema).readonly(),
  /** With no choice: why; else `null`. */
  unavailable: MediaOfflineUnavailableSchema.nullable(),
})
export type MediaOfflineOptions = z.infer<typeof MediaOfflineOptionsSchema>

export const MEDIA_OFFLINE_REFUSALS = [
  'not-offered',
  'unknown-track',
  'conversion-off',
  'converter-unavailable',
  /** This person holds as many copies, or as many made bytes, as one may. */
  'person-limit',
] as const
export const MediaOfflineRefusalSchema = z.enum(MEDIA_OFFLINE_REFUSALS)
export type MediaOfflineRefusal = z.infer<typeof MediaOfflineRefusalSchema>

export const MediaOfflinePrepareResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), copyId: MediaOfflineCopyIdSchema }),
  z.object({ ok: z.literal(false), reason: MediaOfflineRefusalSchema }),
])
export type MediaOfflinePrepareResult = z.infer<typeof MediaOfflinePrepareResultSchema>

export const MEDIA_OFFLINE_STATES = ['waiting', 'preparing', 'ready', 'failed'] as const
export const MediaOfflineStateSchema = z.enum(MEDIA_OFFLINE_STATES)
export type MediaOfflineState = z.infer<typeof MediaOfflineStateSchema>

export const MEDIA_OFFLINE_FAILURES = [
  'source-changed',
  'source-gone',
  'not-allowed',
  'too-large',
  'disk-full',
  'disk-unknown',
  'converter-failed',
] as const
export const MediaOfflineFailureSchema = z.enum(MEDIA_OFFLINE_FAILURES)
export type MediaOfflineFailure = z.infer<typeof MediaOfflineFailureSchema>

export const MediaOfflineCopySchema = z.object({
  copyId: MediaOfflineCopyIdSchema,
  itemId: NonEmptyString,
  choice: MediaOfflineChoiceSchema,
  state: MediaOfflineStateSchema,
  /** While `preparing`; `null` when it is not known. */
  percent: z.number().min(0).max(100).nullable(),
  /** With `failed`; else `null`. */
  reason: MediaOfflineFailureSchema.nullable(),
})
export type MediaOfflineCopy = z.infer<typeof MediaOfflineCopySchema>

export const MEDIA_OFFLINE_FILE_KINDS = ['video', 'subtitle', 'cover', 'details'] as const
export const MediaOfflineFileKindSchema = z.enum(MEDIA_OFFLINE_FILE_KINDS)
export type MediaOfflineFileKind = z.infer<typeof MediaOfflineFileKindSchema>

export const MediaOfflineFileSchema = z.object({
  /** The same for the same file of a copy, whatever its address. */
  fileId: NonEmptyString,
  kind: MediaOfflineFileKindSchema,
  name: NonEmptyString,
  /** Hub-relative, its own proof for this file, person and device: written to no log. */
  url: NonEmptyString,
  sizeBytes: NonNegativeInt,
  contentType: NonEmptyString,
  /** The strong tag the address answers: another one is other bytes. */
  etag: NonEmptyString,
  /** Subtitles only. */
  language: z.string().nullable(),
  forced: z.boolean().nullable(),
})
export type MediaOfflineFile = z.infer<typeof MediaOfflineFileSchema>

export const MediaOfflinePackageSchema = z.object({
  copyId: MediaOfflineCopyIdSchema,
  files: z.array(MediaOfflineFileSchema).readonly(),
  /** Until when the addresses work (epoch ms). */
  expiresAt: NonNegativeInt,
})
export type MediaOfflinePackage = z.infer<typeof MediaOfflinePackageSchema>

export const MEDIA_OFFLINE_REMOVALS = [
  'no-longer-allowed',
  'age-limit',
  'signed-out-elsewhere',
] as const
export const MediaOfflineRemovalSchema = z.enum(MEDIA_OFFLINE_REMOVALS)
export type MediaOfflineRemoval = z.infer<typeof MediaOfflineRemovalSchema>

export const MediaOfflineVerdictSchema = z.discriminatedUnion('verdict', [
  z.object({ copyId: MediaOfflineCopyIdSchema, verdict: z.literal('keep') }),
  z.object({
    copyId: MediaOfflineCopyIdSchema,
    verdict: z.literal('remove'),
    reason: MediaOfflineRemovalSchema,
  }),
])
export type MediaOfflineVerdict = z.infer<typeof MediaOfflineVerdictSchema>

// ── what the converter is asked to make ─────────────────────────────────

export const MediaOfflinePlanSchema = z.object({
  /**
   * The video to make; `null`: the file is taken as it is. Its picture is copied bit for bit, or made
   * smaller when `rendition` is named: the sound is then stereo AAC, and `tonemap` says the source
   * is HDR and is mapped to SDR.
   */
  video: z
    .object({
      stream: NonNegativeInt,
      codec: z.enum(['h264', 'hevc']),
      rendition: MediaRenditionIdSchema.optional(),
      tonemap: z.boolean().optional(),
      audio: z
        .array(
          z.object({
            stream: NonNegativeInt,
            convert: z.boolean(),
            language: z.string().nullable(),
          }),
        )
        .max(16),
    })
    .nullable(),
  /** The text subtitles inside the film to write beside it. */
  subtitles: z.array(z.object({ stream: NonNegativeInt, format: z.enum(['ass', 'srt']) })).max(32),
  /** `null` when the probe could not read it. */
  durationSec: z.number().positive().nullable(),
  /** The file the plan was made from. Another size or date is another film. */
  size: NonNegativeInt,
  mtimeMs: NonNegativeInt,
})
export type MediaOfflinePlan = z.infer<typeof MediaOfflinePlanSchema>

export const MediaOfflineJobSchema = z.object({
  jobId: MediaOfflineCopyIdSchema,
  state: MediaOfflineStateSchema,
  percent: z.number().min(0).max(100).nullable(),
  reason: MediaOfflineFailureSchema.nullable(),
  readyAt: NonNegativeInt.nullable(),
  /** The made video, once ready; `null` for a file taken as it is. */
  video: z.object({ path: z.string(), size: NonNegativeInt }).nullable(),
  /** The made subtitles, once ready, as WebVTT. */
  subtitles: z.array(z.object({ stream: NonNegativeInt, path: z.string() })),
})
export type MediaOfflineJob = z.infer<typeof MediaOfflineJobSchema>
