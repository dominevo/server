/**
 * The library's half of a film delivered as a stream: who may have it, how, and from which file. The
 * other half (the conversion, the segments, the address) is the converter's, reached by RPC only.
 */
import { stat } from 'node:fs/promises'
import {
  type AddonApi,
  type IMediaLibraryProvider,
  type IScopedLogger,
  type LibraryStream,
  type MediaConversionSlots,
  type MediaStreamCause,
  type MediaStreamQuality,
  type MediaStreamRefusal,
  type MediaTranscodeLimits,
  type MediaTranscodePlan,
  type MediaTranscodeStartResult,
  pickAutomaticQuality,
} from '@dominevo/types'
import { groupSegments, type KeyframeIndex, type KeyframeIndexResult } from './keyframe-index.js'
import type { PlayableFile } from './library-store.js'
import { streamsOf } from './rows.js'
import {
  type CopyPlan,
  decideStream,
  deliveredQuality,
  type EncodePlan,
  qualityOffers,
  renditionsOf,
  type StreamDecision,
} from './stream-decision.js'
import { type SubtitleFile, streamSubtitles } from './stream-subtitles.js'

/** A segment is at least this long: short enough to seek, long enough not to flood the hub. */
export const SEGMENT_SEC = 6
/** Films whose index is kept in memory. Reading one again costs a few reads. */
const INDEXES_KEPT = 32

export type MediaStreams = Pick<
  IMediaLibraryProvider,
  'openStream' | 'renewStream' | 'closeStream' | 'conversionSource'
>

type Transcoder = AddonApi['mediaTranscode']
type Call<M extends keyof Transcoder> = Transcoder[M] extends {
  mutate: (input: infer I, ...rest: never[]) => Promise<infer O>
}
  ? (input: I) => Promise<O>
  : never

export interface FileVersion {
  readonly size: number
  readonly mtimeMs: number
}

/**
 * The file as it is now, its date in whole milliseconds (a contract carries whole numbers); `null` when it
 * is not there. Any other failure throws: it is not "gone".
 */
export async function fileVersionOf(path: string): Promise<FileVersion | null> {
  try {
    const found = await stat(path)
    return { size: found.size, mtimeMs: Math.trunc(found.mtimeMs) }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

export interface StreamDeps {
  /** The film `userId` may see, or `null`; it throws when that cannot be read. */
  readonly file: (userId: string, itemId: string) => Promise<PlayableFile | null>
  /** The real path when it is inside a library folder, else `null`. */
  readonly servable: (path: string) => Promise<string | null>
  /** `null`: the file is not there. */
  readonly stat: (path: string) => Promise<FileVersion | null>
  readonly readIndex: (path: string) => Promise<KeyframeIndexResult>
  /** The subtitle files beside a title `userId` may see; it throws when they cannot be listed. */
  readonly subtitleFiles: (userId: string, itemId: string) => Promise<readonly SubtitleFile[]>
  /** An enabled account that holds the Media right; it throws when that cannot be read. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
  readonly transcode: {
    readonly start: Call<'start'>
    readonly renew: Call<'renew'>
    readonly close: Call<'close'>
    /** What the converter makes at once; it throws when the converter does not answer. */
    readonly limits: () => Promise<MediaTranscodeLimits>
  }
  readonly logger: IScopedLogger
}

/** A stream that began at the converter, or why it did not. */
type Begun =
  | {
      readonly ok: true
      readonly started: Extract<MediaTranscodeStartResult, { ok: true }>
      readonly soundConverted: boolean
      readonly subtitles: ReturnType<typeof streamSubtitles>
    }
  | {
      readonly ok: false
      readonly reason: MediaStreamRefusal
      readonly detail: Readonly<Record<string, unknown>>
      readonly slots: MediaConversionSlots | null
    }

/** What was decided for a quality, and how the converter took it when it had to make something. */
type Attempt =
  | { readonly made: true; readonly decision: CopyPlan | EncodePlan; readonly begun: Begun }
  | { readonly made: false; readonly decision: Exclude<StreamDecision, CopyPlan | EncodePlan> }

const errorCode = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown'
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name
}

/**
 * What a player may be told of the picture: only what the probe read. No transfer named is SDR for
 * eight bits; for more bits, and for Dolby Vision, it is not known.
 */
function pictureFacts(
  picture: LibraryStream | undefined,
): Pick<MediaTranscodePlan, 'resolution' | 'videoRange'> {
  if (picture === undefined) return {}
  const { width, height, bitDepth, hdr } = picture
  const videoRange =
    hdr === 'hdr10'
      ? 'PQ'
      : hdr === 'hlg'
        ? 'HLG'
        : hdr === null && bitDepth === 8
          ? 'SDR'
          : undefined
  return {
    ...(width === null || height === null ? {} : { resolution: { width, height } }),
    ...(videoRange === undefined ? {} : { videoRange }),
  }
}

export function createMediaStreams(deps: StreamDeps): MediaStreams {
  const { logger } = deps
  const indexes = new Map<string, KeyframeIndex>()

  const indexOf = async (path: string, version: FileVersion): Promise<KeyframeIndexResult> => {
    const key = JSON.stringify([path, version.size, version.mtimeMs])
    const held = indexes.get(key)
    if (held !== undefined) return { ok: true, index: held }
    const read = await deps.readIndex(path)
    // Only a good answer is kept: a disk that did not answer once may answer now.
    if (!read.ok) return read
    indexes.set(key, read.index)
    const [oldest] = indexes.keys()
    if (indexes.size > INDEXES_KEPT && oldest !== undefined) indexes.delete(oldest)
    return read
  }

  /** A list that cannot be read costs the files, never the film; `null`: it was not read. */
  const filesOf = async (
    userId: string,
    itemId: string,
  ): Promise<readonly SubtitleFile[] | null> => {
    try {
      return await deps.subtitleFiles(userId, itemId)
    } catch (error) {
      logger.warn('the subtitle files of a film could not be listed', {
        tags: { itemId },
        // The code alone: the message of a disk carries the full path.
        meta: { code: errorCode(error) },
      })
      return null
    }
  }

  /**
   * Whether this hub makes smaller pictures at all. A converter that does not say is not one that
   * makes none: the offers stay, and asking for one meets the converter's own answer.
   */
  const makesSmaller = async (itemId: string): Promise<boolean> => {
    try {
      return (await deps.transcode.limits()).maxEncodes > 0
    } catch (error) {
      logger.warn('what the converter makes at once could not be read', {
        tags: { itemId },
        meta: { code: errorCode(error) },
      })
      return true
    }
  }

  return {
    openStream: async (input) => {
      const { itemId, clientId, player, audioStream, failed, caller } = input
      const tags = { itemId }
      const refused = (
        reason: MediaStreamRefusal,
        cause: MediaStreamCause | null,
        detail: Record<string, unknown> = {},
        slots: MediaConversionSlots | null = null,
      ) => {
        logger.info('conversion refused', { tags, meta: { reason, cause, player, ...detail } })
        return { delivery: 'refused' as const, reason, cause, slots }
      }

      const catalogued = await deps.file(caller.userId, itemId)
      if (catalogued === null) return null
      const path = await deps.servable(catalogued.path)
      const version = path === null ? null : await deps.stat(path)
      if (path === null || version === null) {
        logger.warn('film not opened: its file is not there, or is outside the library', {
          tags,
          meta: { reason: path === null ? 'not-servable' : 'gone' },
        })
        return null
      }

      const { row } = catalogued
      const film = {
        file: { container: row.container, probed: row.probeOk, streams: streamsOf(row) },
        player,
        audioStream,
        failed,
      }
      const qualities = qualityOffers(
        film,
        row.durationMs === null || row.durationMs <= 0
          ? null
          : version.size / (row.durationMs / 1000),
        // Asked only of a film that has a smaller picture to offer.
        renditionsOf(film.file).length === 0 || (await makesSmaller(itemId)),
      )
      const asked = input.quality ?? 'automatic'
      // Automatic with a measured line: the one rule the app follows while it plays (D1347).
      const quality: MediaStreamQuality =
        asked === 'automatic' && input.bandwidthKbps !== undefined && failed === undefined
          ? pickAutomaticQuality({
              offers: qualities,
              measuredKbps: input.bandwidthKbps,
              current: null,
              sinceChangeMs: null,
            })
          : asked
      const streams = streamsOf(row)

      /** `started`, or why not: what the film cannot be read for, or what the converter said. */
      const begin = async (decision: CopyPlan | EncodePlan): Promise<Begun> => {
        const { cause, video, audio } = decision
        // Beside a smaller picture the sound is always made again.
        const soundConverted =
          decision.rung === 'encode' ? decision.audio !== null : (decision.audio?.convert ?? false)
        const index = await indexOf(path, version)
        if (!index.ok)
          return {
            ok: false,
            reason: index.reason === 'unreadable' ? 'file-unreadable' : 'no-keyframe-index',
            detail: { index: index.reason },
            slots: null,
          }
        const durationSec =
          index.index.durationSec ?? (row.durationMs === null ? null : row.durationMs / 1000)
        if (durationSec === null)
          return {
            ...{ ok: false, reason: 'no-keyframe-index' },
            ...{ detail: { index: 'no-length' }, slots: null },
          }
        const subtitles = streamSubtitles(streams, (await filesOf(caller.userId, itemId)) ?? [])
        try {
          const started = await deps.transcode.start({
            itemId,
            userId: caller.userId,
            clientId,
            plan: {
              videoStream: video.stream,
              videoCodec: decision.rung === 'encode' ? 'h264' : decision.video.codec,
              ...(decision.rung === 'encode' ? { rendition: decision.rendition } : {}),
              audioStream: audio?.stream ?? null,
              convertSound: soundConverted,
              segmentStartsSec: [...groupSegments(index.index.timesSec, durationSec, SEGMENT_SEC)],
              durationSec,
              startSec: Math.min((input.positionMs ?? 0) / 1000, durationSec),
              size: version.size,
              mtimeMs: version.mtimeMs,
              cause,
              ...pictureFacts(streams.find((stream) => stream.index === video.stream)),
              ...(subtitles.length === 0 ? {} : { subtitles }),
            },
          })
          if (!started.ok)
            return { ok: false, reason: started.reason, detail: {}, slots: started.slots }
          return { ok: true, started, soundConverted, subtitles }
        } catch (error) {
          return {
            ...{ ok: false, reason: 'converter-unavailable', slots: null },
            detail: { error: error instanceof Error ? error.message : String(error) },
          }
        }
      }

      const attempt = async (of: MediaStreamQuality): Promise<Attempt> => {
        const decision = decideStream({ ...film, quality: of })
        return decision.rung === 'copy' || decision.rung === 'encode'
          ? { made: true, decision, begun: await begin(decision) }
          : { made: false, decision }
      }
      let tried = await attempt(quality)
      // Automatic chose the smaller picture, not the person: when it cannot be had the film is not
      // refused for it. Decided again for the film itself, which stands or falls on its own.
      if (
        asked === 'automatic' &&
        tried.made &&
        tried.decision.rung === 'encode' &&
        !tried.begun.ok
      ) {
        logger.info('automatic: no smaller picture, decided again', {
          tags,
          meta: {
            ...{ reason: tried.begun.reason, quality: tried.decision.rendition, player },
            ...tried.begun.detail,
          },
        })
        tried = await attempt('original')
      }
      if (!tried.made)
        return tried.decision.rung === 'original'
          ? { delivery: 'original', qualities }
          : refused(tried.decision.reason, tried.decision.cause)
      const { decision, begun } = tried
      const { cause, audio } = decision
      if (!begun.ok) return refused(begun.reason, cause, begun.detail, begun.slots)
      const { started, soundConverted, subtitles } = begun
      logger.info('film opened as a stream', {
        tags: { ...tags, sessionId: started.streamId },
        meta: { cause, player, soundConverted, quality: deliveredQuality(decision) },
      })
      return {
        delivery: 'stream',
        streamId: started.streamId,
        url: started.url,
        renewEveryMs: started.renewEveryMs,
        cause,
        quality: decision.rung === 'encode' ? decision.rendition : 'original',
        qualities,
        soundConverted,
        audioStream: audio?.stream ?? null,
        ...(subtitles.length === 0
          ? {}
          : {
              subtitles: subtitles.map(({ name, forced, source }) => ({
                name,
                fileId: source.kind === 'file' ? source.id : null,
                forced,
                title:
                  source.kind === 'embedded'
                    ? (streams.find((stream) => stream.index === source.stream)?.title ?? null)
                    : null,
              })),
            }),
      }
    },

    renewStream: ({ streamId, caller }) =>
      deps.transcode.renew({ streamId, userId: caller.userId }),
    closeStream: ({ streamId, caller }) =>
      deps.transcode.close({ streamId, userId: caller.userId }),

    conversionSource: async ({ itemId, userId }) => {
      if (!(await deps.mayUseMedia(userId))) return { state: 'hidden' }
      const catalogued = await deps.file(userId, itemId)
      if (catalogued === null) return { state: 'hidden' }
      const path = await deps.servable(catalogued.path)
      const version = path === null ? null : await deps.stat(path)
      if (path === null || version === null) return { state: 'gone' }
      const subtitleFiles = await filesOf(userId, itemId)
      return {
        state: 'visible',
        path,
        ...version,
        ...(subtitleFiles === null ? { subtitleFilesUnknown: true as const } : {}),
        ...(subtitleFiles === null || subtitleFiles.length === 0
          ? {}
          : { subtitleFiles: [...subtitleFiles] }),
      }
    },
  }
}
