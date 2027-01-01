import { execFile } from 'node:child_process'
import type { LibraryStream, MediaChapter } from '@dominevo/types'

/** What one probe of one file learned. A fact it could not read is `null`, never `0` (D393). */
export interface ProbeResult {
  readonly container: string | null
  readonly durationMs: number | null
  readonly streams: readonly LibraryStream[]
  /** The file's chapters in order; empty when it has none. */
  readonly chapters: readonly MediaChapter[]
}

/** The swappable door: a real ffmpeg report in production, a table in a spec. */
export type FileProber = (path: string) => Promise<ProbeResult>

const CONTAINER_NAMES: ReadonlyMap<string, string> = new Map([
  ['matroska', 'mkv'],
  ['mov', 'mp4'],
  ['avi', 'avi'],
  ['mpegts', 'ts'],
])

function containerOf(formats: string): string {
  const first = formats.split(',')[0]?.trim() ?? formats
  return CONTAINER_NAMES.get(first) ?? first
}

function languageOf(tag: string | undefined): string | null {
  if (tag === undefined || tag === '' || tag === 'und') return null
  return tag
}

function bitDepthOf(pixFmt: string | null): number | null {
  if (pixFmt === null) return null
  const match = /(?:p|le|be)(9|10|12|14|16)(?:le|be)?$/.exec(pixFmt)
  if (match?.[1] !== undefined) return Number(match[1])
  return /^(yuv|nv|gray|rgb|bgr)/.test(pixFmt) ? 8 : null
}

function hdrOf(line: string, doviSeen: boolean): LibraryStream['hdr'] {
  if (doviSeen) return 'dolby-vision'
  if (line.includes('smpte2084')) return 'hdr10'
  if (line.includes('arib-std-b67')) return 'hlg'
  return null
}

function channelsOf(line: string): number | null {
  if (/\bmono\b/.test(line)) return 1
  if (/\bstereo\b/.test(line)) return 2
  const layout = /\b(\d)\.(\d)(?:\([a-z]+\))?/.exec(line)
  if (layout?.[1] !== undefined && layout[2] !== undefined)
    return Number(layout[1]) + Number(layout[2])
  const count = /\b(\d+) channels\b/.exec(line)
  return count?.[1] !== undefined ? Number(count[1]) : null
}

const STREAM_LINE =
  /^\s*Stream #\d+:(\d+)(?:\[[^\]]*\])?(?:\(([^)]*)\))?[^:]*: (Video|Audio|Subtitle): (.*)$/

const CHAPTER_LINE = /^\s*Chapter #\d+:\d+: start ([\d.]+), end ([\d.]+)/
/** A `title` line of the metadata block under a chapter or a stream. */
const TITLE_LINE = /^\s+title\s*:\s*(.*)$/
/** Any stream line, attachments and data included: the metadata after it is its own. */
const ANY_STREAM_LINE = /^\s*Stream #/

/** Parse the report `ffmpeg -i <file>` prints on stderr. A report that is not one yields no streams and no duration. */
export function parseFfmpegReport(report: string): ProbeResult {
  const lines = report.split('\n')
  let container: string | null = null
  let durationMs: number | null = null
  const streams: LibraryStream[] = []
  const chapters: MediaChapter[] = []
  let doviSeenFor: number | null = null
  let inChapters = false
  /** The sound or subtitle stream whose metadata block is being read. */
  let titleFor: number | null = null

  for (const line of lines) {
    const input = /^Input #\d+, ([^,]+(?:,[^,]+)*), from /.exec(line)
    if (input?.[1] !== undefined && container === null) container = containerOf(input[1])
    const duration = /^\s*Duration: (\d+):(\d{2}):(\d{2})\.(\d{2})/.exec(line)
    if (duration && durationMs === null) {
      durationMs =
        (Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000 +
        Number(duration[4]) * 10
    }
    const chapter = CHAPTER_LINE.exec(line)
    if (chapter?.[1] !== undefined && chapter[2] !== undefined) {
      const startSec = Number(chapter[1])
      const endSec = Number(chapter[2])
      if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec)
        chapters.push({ startSec, endSec, title: null })
      continue
    }
    const titled = TITLE_LINE.exec(line)
    const described = titleFor === null ? undefined : streams[titleFor]
    if (titled?.[1] !== undefined && titleFor !== null && described !== undefined) {
      const title = titled[1].trim()
      if (title !== '' && described.title === null) streams[titleFor] = { ...described, title }
      continue
    }
    if (ANY_STREAM_LINE.test(line)) titleFor = null
    const last = chapters[chapters.length - 1]
    if (titled?.[1] !== undefined && last !== undefined && last.title === null && inChapters) {
      if (titled[1].trim() !== '')
        chapters[chapters.length - 1] = { ...last, title: titled[1].trim() }
      continue
    }
    if (/^\s*Chapters:/.test(line)) inChapters = true
    if (STREAM_LINE.test(line)) inChapters = false
    if (/DOVI configuration record/.test(line) && streams.length > 0) {
      doviSeenFor = streams.length - 1
      continue
    }
    const match = STREAM_LINE.exec(line)
    if (!match) continue
    const [, indexText, lang, kindText, rest] = match
    if (indexText === undefined || kindText === undefined || rest === undefined) continue
    const kind = kindText === 'Video' ? 'video' : kindText === 'Audio' ? 'audio' : 'subtitle'
    const codecMatch = /^([A-Za-z0-9_]+)(?: \(([^)]*)\))?/.exec(rest)
    const codec = codecMatch?.[1] ?? 'unknown'
    const rawProfile = codecMatch?.[2]
    const profile =
      kind !== 'subtitle' && rawProfile !== undefined && !/ 0x|^(default|forced)$/.test(rawProfile)
        ? rawProfile
        : null
    const pixFmt =
      kind === 'video'
        ? (/\b(yuv[a-z0-9]*|nv\d+[a-z0-9]*|gray[a-z0-9]*|rgb[a-z0-9]*|bgr[a-z0-9]*)\b/.exec(
            rest,
          )?.[1] ?? null)
        : null
    const size = kind === 'video' ? /\b(\d{2,5})x(\d{2,5})\b/.exec(rest) : null
    streams.push({
      index: Number(indexText),
      kind,
      codec,
      profile,
      language: languageOf(lang),
      channels: kind === 'audio' ? channelsOf(rest) : null,
      bitDepth: kind === 'video' ? bitDepthOf(pixFmt) : null,
      hdr: kind === 'video' ? hdrOf(rest, false) : null,
      width: size?.[1] !== undefined ? Number(size[1]) : null,
      height: size?.[2] !== undefined ? Number(size[2]) : null,
      isDefault: /\(default\)/.test(rest),
      isForced: /\(forced\)/.test(rest),
      title: null,
      isHearingImpaired: /\(hearing impaired\)/.test(rest),
    })
    if (kind !== 'video') titleFor = streams.length - 1
  }
  if (doviSeenFor !== null) {
    const target = streams[doviSeenFor]
    if (target?.kind === 'video') streams[doviSeenFor] = { ...target, hdr: 'dolby-vision' }
  }
  return { container, durationMs, streams, chapters }
}

const PROBE_TIMEOUT_MS = 30_000
const REPORT_MAX_BYTES = 1024 * 1024

/**
 * ONE ffmpeg per file, reading the input report. ffmpeg exits non-zero with no output file
 * (the report is on stderr), so a non-zero exit is expected and only a missing report is a failure.
 */
export function createFfmpegProber(binaryPath: string): FileProber {
  return (path) =>
    new Promise((resolve, reject) => {
      execFile(
        binaryPath,
        ['-hide_banner', '-nostdin', '-i', path],
        {
          timeout: PROBE_TIMEOUT_MS,
          maxBuffer: REPORT_MAX_BYTES,
          encoding: 'utf8',
        },
        (error, _stdout, stderr) => {
          if (error !== null && (error.killed === true || stderr === '')) {
            reject(new Error(error.killed === true ? 'probe timed out' : error.message))
            return
          }
          const result = parseFfmpegReport(stderr)
          if (result.streams.length === 0) reject(new Error('no streams in the report'))
          else resolve(result)
        },
      )
    })
}
