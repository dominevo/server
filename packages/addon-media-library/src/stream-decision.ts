/**
 * How a film reaches a player: the FIRST way that works, from the least work to the most.
 *
 *   1. `original`: the file as it is.
 *   2. `copy`: the same picture, bit for bit, in a segmented stream; the sound copied, or converted
 *      when it is what the player cannot take.
 *   3. a new picture: not made here. It is refused by name, with what it would be needed for.
 *
 * Pure. What each kind of player accepts is the one table of `media-playability`.
 */
import type {
  LibraryStream,
  MediaStreamCause,
  MediaStreamPlayer,
  MediaStreamQuality,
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

export type StreamDecision =
  | { readonly rung: 'original' }
  | CopyPlan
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

export function decideStream(request: StreamRequest): StreamDecision {
  const { file, player, quality, audioStream, failed } = request
  if (quality !== 'automatic' && quality !== 'original') return needsPicture('quality')
  if (!file.probed)
    return failed === undefined
      ? { rung: 'original' }
      : { rung: 'refused', reason: 'not-probed', cause: 'player-failed' }

  const video = file.streams.find((s) => s.kind === 'video' && !COVER_CODECS.includes(s.codec))
  const sounds = file.streams.filter((s) => s.kind === 'audio')
  const first = sounds.find((s) => s.isDefault) ?? sounds[0]
  const chosen = audioStream === undefined ? first : sounds.find((s) => s.index === audioStream)
  if (audioStream !== undefined && chosen === undefined)
    return { rung: 'refused', reason: 'unknown-audio-track', cause: null }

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
