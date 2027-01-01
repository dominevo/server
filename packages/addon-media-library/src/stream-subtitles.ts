/**
 * Which subtitles a stream offers as renditions: the TEXT tracks inside the film, in file order, then
 * the files beside it. Pictures (PGS, VobSub) are not text and are left out. The order is the one the
 * app counts a language's tracks in, so a pick made on a title's page finds the same track.
 */
import { stat } from 'node:fs/promises'
import type { LibraryStream, MediaConversionSource, MediaTranscodeSubtitle } from '@dominevo/types'
import { resolveServable } from './servable.js'
import { SUBTITLE_MAX_BYTES } from './subtitle-plane.js'
import type { SubtitleSidecar } from './subtitle-sidecars.js'

/** A player's menu longer than this helps nobody, and the plan has a bound. */
export const MAX_SUBTITLE_RENDITIONS = 32

const TEXT_CODECS: Readonly<Record<string, 'ass' | 'srt'>> = {
  ass: 'ass',
  ssa: 'ass',
  subrip: 'srt',
  srt: 'srt',
  mov_text: 'srt',
  webvtt: 'srt',
  text: 'srt',
}

/** A subtitle file beside a film, as the converter is told of it. */
export type SubtitleFile = NonNullable<
  Extract<MediaConversionSource, { state: 'visible' }>['subtitleFiles']
>[number]

/** The sidecars that may be read: inside `roots`, there, and of a subtitle's size. */
export async function servableSubtitleFiles(
  sidecars: readonly SubtitleSidecar[],
  roots: readonly string[],
): Promise<SubtitleFile[]> {
  const found = await Promise.all(
    sidecars.map(async ({ id, filePath, format, language, forced }) => {
      const path = await resolveServable(filePath, roots)
      if (path === null || (await stat(path)).size > SUBTITLE_MAX_BYTES) return null
      return { id, path, format, language, forced }
    }),
  )
  return found.filter((file) => file !== null)
}

/** A longer title than this is a menu nobody can read. */
const TITLE_MAX_LENGTH = 60

/**
 * A file's title as a rendition name may carry it: the name goes inside a quoted attribute of the
 * playlist, so no quote and no line break.
 */
function safeTitle(title: string | null): string {
  return (title ?? '')
    .replace(/["\\]/g, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim()
    .slice(0, TITLE_MAX_LENGTH)
    .trim()
}

interface Wanted {
  readonly title: string | null
  readonly language: string | null
  readonly forced: boolean
  readonly source: MediaTranscodeSubtitle['source']
}

/** `it` for `ita` or `it-sub`, `de` for `de-ger`; `null` for anything that names no language. */
function languageTag(code: string | null): string | null {
  // The language subtag alone: what a file writes after it may make no tag at all, which throws.
  const [base = ''] = code?.split(/[-_]/) ?? []
  if (!/^[a-z]{2,3}$/i.test(base)) return null
  const tag = new Intl.Locale(base).language
  return tag === 'und' ? null : tag
}

function readableName(language: string | null): string {
  if (language === null) return 'Subtitles'
  const name = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(language)
  return name ?? language.toUpperCase()
}

export function streamSubtitles(
  streams: readonly LibraryStream[],
  files: readonly Pick<SubtitleFile, 'id' | 'language' | 'forced'>[],
): MediaTranscodeSubtitle[] {
  const inside: Wanted[] = streams.flatMap((stream) => {
    if (stream.kind !== 'subtitle') return []
    const format = TEXT_CODECS[stream.codec.toLowerCase()]
    if (format === undefined) return []
    return [
      {
        title: stream.title,
        language: languageTag(stream.language),
        forced: stream.isForced,
        source: { kind: 'embedded' as const, stream: stream.index, format },
      },
    ]
  })
  const beside: Wanted[] = files.map((file) => ({
    title: null,
    language: languageTag(file.language),
    forced: file.forced,
    source: { kind: 'file', id: file.id },
  }))

  const taken = new Set<string>()
  return [...inside, ...beside].slice(0, MAX_SUBTITLE_RENDITIONS).map(({ title, ...wanted }) => {
    const marks = [wanted.forced ? 'forced' : null, wanted.source.kind === 'file' ? 'file' : null]
    const marked = marks.filter((mark) => mark !== null).join(', ')
    const own = safeTitle(title)
    const base = `${readableName(wanted.language)}${own === '' ? '' : ` · ${own}`}${marked === '' ? '' : ` (${marked})`}`
    let name = base
    for (let n = 2; taken.has(name); n += 1) name = `${base} ${String(n)}`
    taken.add(name)
    return { name, ...wanted }
  })
}
