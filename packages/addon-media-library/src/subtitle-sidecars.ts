import { createHash } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import type { ExternalSubtitle } from '@dominevo/types'
import type { DirListing } from './sidecars.js'
import type { SubtitleFormat } from './subtitle-convert.js'

/** One subtitle file found next to a video, with the absolute path only the server ever sees. */
export interface SubtitleSidecar extends Omit<ExternalSubtitle, 'path'> {
  readonly filePath: string
}

const FORMATS: readonly SubtitleFormat[] = ['srt', 'ass', 'ssa', 'vtt']

const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i

function formatOf(extension: string): SubtitleFormat | null {
  const bare = extension.slice(1).toLowerCase()
  return FORMATS.find((format) => format === bare) ?? null
}

/** A stable id from the file name: it never carries a path, so a client cannot name one. */
export function sidecarId(fileName: string): string {
  return createHash('sha1').update(fileName.toLowerCase()).digest('hex').slice(0, 10)
}

/**
 * The subtitle files of `videoPath` in its folder's `listing`: `<base>.srt`, `<base>.<lang>.srt`,
 * `<base>.<lang>.forced.srt` (also `.ass`, `.ssa`, `.vtt`). The base is matched case-insensitively and
 * must be followed by a dot, so `Movie2.srt` is not the sidecar of `Movie.mkv`.
 */
export function discoverSubtitles(videoPath: string, listing: DirListing): SubtitleSidecar[] {
  const dir = dirname(videoPath)
  const base = basename(videoPath, extname(videoPath)).toLowerCase()
  const found: SubtitleSidecar[] = []
  for (const [lower, real] of listing) {
    const extension = extname(lower)
    const format = formatOf(extension)
    if (format === null || !lower.startsWith(`${base}.`)) continue
    const middle = lower.slice(base.length + 1, lower.length - extension.length)
    const tokens = middle === '' ? [] : middle.split('.')
    let language: string | null = null
    let forced = false
    const extra: string[] = []
    for (const token of tokens) {
      if (token === 'forced') forced = true
      else if (language === null && extra.length === 0 && LANGUAGE.test(token)) language = token
      else extra.push(token)
    }
    const parts = [language, ...extra, forced ? 'forced' : null].filter(
      (part): part is string => part !== null,
    )
    found.push({
      id: sidecarId(real),
      language,
      forced,
      format,
      label: parts.length === 0 ? 'Subtitles' : parts.join(' '),
      filePath: join(dir, real),
    })
  }
  return found.sort((a, b) => a.filePath.localeCompare(b.filePath))
}
