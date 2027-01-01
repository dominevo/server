/**
 * How a film reaches a player: the FIRST way that works, from the least work to the most.
 *
 *   1. `original`: the file as it is.
 *   2. `copy`: the same picture, bit for bit, in a segmented stream; the sound copied, or converted
 *      when it is what the player cannot take.
 *   3. `encode`: a smaller picture, only when the person asked for one and the film is larger
 *      (D1347). A size the film is not larger than is the film itself: ways 1 and 2.
 *   4. any other new picture: not made here. It is refused by name, with what it would be needed for.
 *
 * Pure. What each kind of player accepts is the one table of `media-playability`.
 */
import {
  type LibraryStream,
  type MediaDeliveredQuality,
  type MediaQualityOffer,
  type MediaRenditionId,
  type MediaStreamCause,
  type MediaStreamPlayer,
  type MediaStreamQuality,
  MEDIA_RENDITIONS,
  mediaRenditionKbps,
  offeredMediaRenditions,
} from '@dominevo/types'
import { type FilePart, formatSupport, type Support } from './rn-app/media-playability.js'

export interface StreamRequest {
  readonly file: {
    readonly container: string | null
    readonly probed: boolean
    readonly streams: readonly LibraryStream[]
  }
  readonly player: MediaStreamPlayer
  readonly quality: MediaStreamQuality
  /** The sound track the person chose, by its index in the file. */
  readonly audioStream?: number | undefined
  /** What the player was already given and gave up on. */
  readonly failed?: 'original' | 'stream' | undefined
}

export interface CopyPlan {
  readonly rung: 'copy'
  readonly cause: MediaStreamCause
  readonly video: { readonly stream: number; readonly codec: 'h264' | 'hevc' }
  readonly audio: { readonly stream: number; readonly convert: boolean } | null
}

/** A smaller picture made from the film's own; the sound beside it is always stereo AAC. */
export interface EncodePlan {
  readonly rung: 'encode'
  readonly cause: 'quality'
  readonly rendition: MediaRenditionId
  readonly video: { readonly stream: number }
  readonly audio: { readonly stream: number } | null
}

export type StreamDecision =
  | { readonly rung: 'original' }
  | CopyPlan
  | EncodePlan
  | {
      readonly rung: 'refused'
      readonly reason: 'picture-conversion-needed' | 'not-probed' | 'unknown-audio-track'
      readonly cause: MediaStreamCause | null
    }

/** A cover kept in the file as a stream of its own: not the film. */
const COVER_CODECS: readonly string[] = ['mjpeg', 'png', 'bmp', 'gif', 'webp']

/** The sounds each player takes INSIDE a segmented stream; every other one is converted. */
export const CARRIED_SOUND: Readonly<Record<MediaStreamPlayer, readonly string[]>> = {
  ios: ['aac', 'ac3', 'eac3', 'alac', 'flac'],
  android: ['aac', 'opus', 'flac'],
  web: ['aac'],
}

const CAUSE_OF: Readonly<Record<FilePart, MediaStreamCause>> = {
  container: 'container',
  video: 'video-codec',
  audio: 'audio-codec',
}

const needsPicture = (cause: MediaStreamCause): StreamDecision => ({
  rung: 'refused',
  reason: 'picture-conversion-needed',
  cause,
})

/** The film's own picture: not a cover kept in the file. */
export const pictureOf = (streams: readonly LibraryStream[]): LibraryStream | undefined =>
  streams.find((s) => s.kind === 'video' && !COVER_CODECS.includes(s.codec))

/**
 * The smaller pictures the hub can make of this film, best first. None of a film that was not
 * probed, and none of Dolby Vision: its colours cannot be mapped safely.
 */
export function renditionsOf(file: StreamRequest['file']): MediaRenditionId[] {
  const video = file.probed ? pictureOf(file.streams) : undefined
  if (video === undefined || video.hdr === 'dolby-vision') return []
  return offeredMediaRenditions(video)
}

/**
 * What a title can be watched as on this player, best first, with what each takes of the line.
 * `bytesPerSec`: the file's own rate, `null` when its length is not known. `makesSmaller`: whether
 * this hub makes smaller pictures at all; one that makes none offers none.
 */
export function qualityOffers(
  request: Omit<StreamRequest, 'quality'>,
  bytesPerSec: number | null,
  makesSmaller = true,
): MediaQualityOffer[] {
  const asItIs = decideStream({ ...request, quality: 'original' })
  const offered = makesSmaller ? renditionsOf(request.file) : []
  return [
    ...(asItIs.rung === 'refused'
      ? []
      : [
          {
            quality: 'original' as const,
            kbps: bytesPerSec === null ? null : Math.max(1, Math.ceil((bytesPerSec * 8) / 1000)),
          },
        ]),
    ...MEDIA_RENDITIONS.filter(({ id }) => offered.includes(id)).map((rendition) => ({
      quality: rendition.id,
      kbps: mediaRenditionKbps(rendition),
    })),
  ]
}

/** What a decision delivers, when it delivers. */
export const deliveredQuality = (decision: StreamDecision): MediaDeliveredQuality | null =>
  decision.rung === 'refused' ? null : decision.rung === 'encode' ? decision.rendition : 'original'

export function decideStream(request: StreamRequest): StreamDecision {
  const { file, player, quality, audioStream, failed } = request
  const reduced = quality === 'automatic' || quality === 'original' ? null : quality
  if (!file.probed) {
    // Whether it is larger than what was asked for is not known: it is not played large instead.
    if (reduced !== null) return { rung: 'refused', reason: 'not-probed', cause: 'quality' }
    return failed === undefined
      ? { rung: 'original' }
      : { rung: 'refused', reason: 'not-probed', cause: 'player-failed' }
  }

  const video = pictureOf(file.streams)
  const sounds = file.streams.filter((s) => s.kind === 'audio')
  const first = sounds.find((s) => s.isDefault) ?? sounds[0]
  const chosen = audioStream === undefined ? first : sounds.find((s) => s.index === audioStream)
  if (audioStream !== undefined && chosen === undefined)
    return { rung: 'refused', reason: 'unknown-audio-track', cause: null }

  if (reduced !== null && video !== undefined && failed !== 'stream') {
    if (video.hdr === 'dolby-vision') return needsPicture('dynamic-range')
    if (renditionsOf(file).includes(reduced))
      return {
        rung: 'encode',
        cause: 'quality',
        rendition: reduced,
        video: { stream: video.index },
        audio: chosen === undefined ? null : { stream: chosen.index },
      }
  }

  const cause =
    failed === undefined ? obstacle(request, video, sounds, chosen, first) : 'player-failed'
  if (cause === null) return { rung: 'original' }
  if (failed === 'stream') return needsPicture('player-failed')
  if (video === undefined) return { rung: 'refused', reason: 'not-probed', cause }

  const picture = pictureObstacle(player, video)
  if (picture !== null) return needsPicture(picture)
  return {
    rung: 'copy',
    cause,
    video: { stream: video.index, codec: video.codec === 'hevc' ? 'hevc' : 'h264' },
    audio:
      chosen === undefined
        ? null
        : { stream: chosen.index, convert: !CARRIED_SOUND[player].includes(chosen.codec) },
  }
}

/** What certainly keeps the file from playing as it is; `null` when it plays, or is worth trying. */
function obstacle(
  { file, player, audioStream }: StreamRequest,
  video: LibraryStream | undefined,
  sounds: readonly LibraryStream[],
  chosen: LibraryStream | undefined,
  first: LibraryStream | undefined,
): MediaStreamCause | null {
  const supports = (part: FilePart, name: string): Support => formatSupport(player, part, name)
  if (file.container !== null && supports('container', file.container) === 'no')
    return CAUSE_OF.container
  if (video !== undefined && supports('video', video.codec) === 'no') return CAUSE_OF.video
  // Without a choice one track that may play is enough: the player switches to it.
  const heard = audioStream === undefined ? sounds : sounds.filter((s) => s === chosen)
  if (heard.length > 0 && heard.every((s) => supports('audio', s.codec) === 'no'))
    return CAUSE_OF.audio
  // A browser plays the first track of a file and offers no way to another.
  if (player === 'web' && audioStream !== undefined && chosen !== first) return 'audio-track'
  return null
}

/** Why this picture cannot be copied for this player; `null` when it can. */
function pictureObstacle(player: MediaStreamPlayer, video: LibraryStream): MediaStreamCause | null {
  if (video.codec !== 'h264' && video.codec !== 'hevc') return 'video-codec'
  const support = formatSupport(player, 'video', video.codec)
  if (support === 'no') return 'video-codec'
  const depth = video.bitDepth ?? 8
  if (video.codec === 'h264' && depth > 8 && player !== 'android') return 'video-codec'
  if (depth > 10) return 'video-codec'
  if (video.hdr === 'dolby-vision' && support !== 'yes') return 'dynamic-range'
  return null
}
