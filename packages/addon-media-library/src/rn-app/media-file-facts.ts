/**
 * media-file-facts — what a title's page says of its file: the picture, the audio languages and the
 * subtitle languages, read from what the scan already stored. A file nobody has read yet says
 * nothing (not known is not "none"); a file that was read and has no subtitles says so.
 */
import type { MediaItemDetail } from '@dominevo/types'
import { resolutionLabel } from './media-playability.js'
import { languageName } from './media-tracks.js'

export interface FileFact {
  readonly key: 'video' | 'audio' | 'subtitles'
  readonly value: string
}

/** The words the languages are joined with, in the app's language. */
export interface FileFactWords {
  /** Tracks that name no language ("2 tracks without a language"). */
  readonly unnamed: (count: number) => string
  readonly none: string
}

function languages(
  codes: readonly (string | null)[],
  locale: string,
  words: FileFactWords,
): string {
  const names = codes.map((code) => languageName(code, locale))
  const named = [...new Set(names.filter((name) => name !== null))]
  const unnamed = names.length - names.filter((name) => name !== null).length
  if (names.length === 0) return words.none
  return [...named, ...(unnamed > 0 ? [words.unnamed(unnamed)] : [])].join(', ')
}

export function fileFacts(
  detail: Pick<MediaItemDetail, 'file' | 'externalSubtitles'> | null | undefined,
  locale: string,
  words: FileFactWords,
): readonly FileFact[] {
  const file = detail?.file ?? null
  if (detail === null || detail === undefined || file === null || !file.probed) return []
  const of = (kind: 'audio' | 'subtitle'): readonly (string | null)[] =>
    file.streams.filter((stream) => stream.kind === kind).map((stream) => stream.language)
  const video = resolutionLabel(file)
  return [
    ...(video === null ? [] : [{ key: 'video' as const, value: video }]),
    { key: 'audio', value: languages(of('audio'), locale, words) },
    {
      key: 'subtitles',
      value: languages(
        [...of('subtitle'), ...detail.externalSubtitles.map((subtitle) => subtitle.language)],
        locale,
        words,
      ),
    },
  ]
}

export interface EpisodeFileFact {
  readonly key: 'resolution' | 'codec' | 'hdr' | 'audio' | 'subtitles' | 'size'
  readonly value: string
}

const HDR_NAMES = { hdr10: 'HDR10', hlg: 'HLG', 'dolby-vision': 'Dolby Vision' } as const
const CODEC_NAMES: Readonly<Record<string, string>> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' }
const LAYOUTS: Readonly<Record<number, string>> = { 1: '1.0', 2: '2.0', 6: '5.1', 8: '7.1' }
const GIGA = 1_000_000_000
const MEGA = 1_000_000

function sizeLabel(bytes: number, locale: string): string {
  const [unit, divisor] = bytes >= GIGA ? ['GB', GIGA] : ['MB', MEGA]
  const value = (bytes / Number(divisor)).toLocaleString(locale, { maximumFractionDigits: 1 })
  return `${value} ${unit}`
}

/**
 * Everything the scan read of one file, fact by fact; a fact it did not read is not listed. A file
 * nobody has read yet says only its size.
 */
export function episodeFileFacts(
  detail: Pick<MediaItemDetail, 'file' | 'externalSubtitles'> | null | undefined,
  locale: string,
  words: FileFactWords,
): readonly EpisodeFileFact[] {
  const file = detail?.file ?? null
  if (detail === null || detail === undefined || file === null) return []
  const size: readonly EpisodeFileFact[] =
    file.sizeBytes > 0 ? [{ key: 'size', value: sizeLabel(file.sizeBytes, locale) }] : []
  if (!file.probed) return size
  const video = file.streams.find((stream) => stream.kind === 'video')
  const resolution = resolutionLabel(file)
  const audio = file.streams
    .filter((stream) => stream.kind === 'audio')
    .map((stream) => {
      const name = languageName(stream.language, locale) ?? words.unnamed(1)
      const channels = stream.channels
      return channels === null ? name : `${name} ${LAYOUTS[channels] ?? `${channels} ch`}`
    })
  const subtitles = languages(
    [
      ...file.streams.filter((s) => s.kind === 'subtitle').map((s) => s.language),
      ...detail.externalSubtitles.map((s) => s.language),
    ],
    locale,
    words,
  )
  const hdr = video?.hdr ?? null
  return [
    ...(resolution === null ? [] : [{ key: 'resolution' as const, value: resolution }]),
    ...(video === undefined || video.codec === ''
      ? []
      : [{ key: 'codec' as const, value: CODEC_NAMES[video.codec] ?? video.codec.toUpperCase() }]),
    ...(hdr === null ? [] : [{ key: 'hdr' as const, value: HDR_NAMES[hdr] }]),
    { key: 'audio', value: audio.length === 0 ? words.none : audio.join(', ') },
    { key: 'subtitles', value: subtitles },
    ...size,
  ]
}
