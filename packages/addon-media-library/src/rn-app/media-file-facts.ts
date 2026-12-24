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
