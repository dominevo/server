/**
 * What of a film a phone can take offline, and what has to be made for it. Pure: the ladder of the
 * live conversion (`stream-decision`), asked for a file instead of a stream.
 */
import { createHash } from 'node:crypto'
import type {
  LibraryStream,
  MediaOfflineAudioTrack,
  MediaOfflineChoice,
  MediaOfflinePlan,
  MediaOfflineSubtitle,
  MediaOfflineUnavailable,
  MediaRenditionId,
  MediaStreamPlayer,
} from '@dominevo/types'
import { CARRIED_SOUND, decideStream, pictureOf, renditionsOf } from '../stream-decision.js'
import { streamSubtitles, type SubtitleFile } from '../stream-subtitles.js'

export interface OfflineFilm {
  readonly container: string | null
  readonly probed: boolean
  readonly streams: readonly LibraryStream[]
}

/** `video: null`: the file is taken as it is. */
export type OfflineVideo =
  | { readonly ok: true; readonly video: MediaOfflinePlan['video'] }
  | { readonly ok: false; readonly reason: MediaOfflineUnavailable | 'unknown-track' }

export interface OfferedSubtitle extends MediaOfflineSubtitle {
  readonly source:
    | { readonly kind: 'track'; readonly stream: number; readonly format: 'ass' | 'srt' }
    | { readonly kind: 'file'; readonly id: string }
}

/** The smaller copies, as renditions of the one description (D1347). */
export const OFFLINE_RENDITIONS: Readonly<
  Record<Exclude<MediaOfflineChoice, 'original'>, MediaRenditionId>
> = { good: '720p', light: '480p' }

/**
 * The smaller copies this film offers: only those it is larger than, and none on a hub that makes
 * no smaller picture.
 */
export function reducedChoices(
  film: OfflineFilm,
  makesSmaller = true,
): Exclude<MediaOfflineChoice, 'original'>[] {
  const offered = makesSmaller ? renditionsOf(film) : []
  return (['good', 'light'] as const).filter((choice) =>
    offered.includes(OFFLINE_RENDITIONS[choice]),
  )
}

/** A smaller picture with the chosen sounds, each stereo AAC. */
function reducedVideo(
  film: OfflineFilm,
  choice: Exclude<MediaOfflineChoice, 'original'>,
  audioTracks: readonly number[],
): OfflineVideo {
  if (!film.probed) return { ok: false, reason: 'not-probed' }
  const rendition = OFFLINE_RENDITIONS[choice]
  const picture = pictureOf(film.streams)
  if (picture === undefined || !renditionsOf(film).includes(rendition))
    return { ok: false, reason: 'picture-conversion-needed' }
  const sounds = film.streams.filter((stream) => stream.kind === 'audio')
  const wanted = [...new Set(audioTracks)].toSorted((a, b) => a - b)
  if (wanted.some((index) => !sounds.some((sound) => sound.index === index)))
    return { ok: false, reason: 'unknown-track' }
  const first = sounds.find((sound) => sound.isDefault) ?? sounds[0]
  const tracks = wanted.length === 0 ? (first === undefined ? [] : [first.index]) : wanted
  return {
    ok: true,
    video: {
      stream: picture.index,
      // Not read for a rendition: the picture is made, as H.264.
      codec: 'h264',
      rendition,
      tonemap: picture.hdr === 'hdr10' || picture.hdr === 'hlg',
      audio: tracks.map((index) => ({
        stream: index,
        convert: true,
        language: sounds.find((sound) => sound.index === index)?.language ?? null,
      })),
    },
  }
}

export function offlineVideo(
  film: OfflineFilm,
  player: MediaStreamPlayer,
  audioTracks: readonly number[],
  choice: MediaOfflineChoice = 'original',
): OfflineVideo {
  if (choice !== 'original') return reducedVideo(film, choice, audioTracks)
  if (!film.probed) return { ok: false, reason: 'not-probed' }
  const ask = (audioStream: number | undefined) =>
    decideStream({ file: film, player, quality: 'original', audioStream })
  const wanted = [...new Set(audioTracks)].toSorted((a, b) => a - b)
  const decisions = wanted.length === 0 ? [ask(undefined)] : wanted.map(ask)

  for (const decision of decisions) {
    if (decision.rung !== 'refused') continue
    return {
      ok: false,
      reason:
        decision.reason === 'unknown-audio-track'
          ? 'unknown-track'
          : decision.reason === 'not-probed'
            ? 'not-probed'
            : 'picture-conversion-needed',
    }
  }
  const copy = decisions.find((decision) => decision.rung === 'copy')
  if (copy === undefined) return { ok: true, video: null }

  const tracks = wanted.length === 0 ? (copy.audio === null ? [] : [copy.audio.stream]) : wanted
  return {
    ok: true,
    video: {
      stream: copy.video.stream,
      codec: copy.video.codec,
      audio: tracks.map((index) => {
        const sound = film.streams.find((stream) => stream.index === index)
        return {
          stream: index,
          convert: !CARRIED_SOUND[player].includes(sound?.codec ?? ''),
          language: sound?.language ?? null,
        }
      }),
    },
  }
}

export function audioTracksOf(film: OfflineFilm): MediaOfflineAudioTrack[] {
  return film.streams
    .filter((stream) => stream.kind === 'audio')
    .map((stream) => ({
      index: stream.index,
      language: stream.language,
      title: stream.title ?? null,
      channels: stream.channels,
      isDefault: stream.isDefault,
    }))
}

/** The text subtitles, each with the id it is asked by. */
export function offeredSubtitles(
  film: OfflineFilm,
  files: readonly SubtitleFile[],
): OfferedSubtitle[] {
  return streamSubtitles(film.streams, files).map(({ name, language, forced, source }) => ({
    id: source.kind === 'embedded' ? `track-${String(source.stream)}` : `file-${source.id}`,
    name,
    language,
    forced,
    mustPrepare: source.kind === 'embedded',
    source:
      source.kind === 'embedded'
        ? { kind: 'track', stream: source.stream, format: source.format }
        : { kind: 'file', id: source.id },
  }))
}

/** The same title, choice, tracks and file bytes are the same copy. */
export function copyIdOf(input: {
  readonly itemId: string
  readonly choice: MediaOfflineChoice
  readonly video: MediaOfflinePlan['video']
  readonly subtitles: readonly string[]
  readonly size: number
  readonly mtimeMs: number
}): string {
  const { itemId, choice, video, subtitles, size, mtimeMs } = input
  const said = [itemId, choice, video, [...new Set(subtitles)].toSorted(), size, mtimeMs]
  return createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 32)
}
