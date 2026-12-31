/**
 * One subtitle text (SRT, ASS, SSA or WebVTT) as WebVTT. The one converter of the hub: the library
 * answers a file beside a film with it, the converter the renditions of a stream.
 */
import type { ExternalSubtitle } from '../capabilities/media-library.cap.js'

export type SubtitleFormat = ExternalSubtitle['format']

/** The delay a client may ask for, either way. */
export const MAX_SUBTITLE_OFFSET_MS = 600_000

export interface SubtitleCue {
  readonly startMs: number
  readonly endMs: number
  readonly text: string
}

const TIMING =
  /(\d{1,2}:)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{2})[,.](\d{1,3})/

function clock(
  hours: string | undefined,
  minutes: string,
  seconds: string,
  fraction: string,
): number {
  const hour = hours === undefined ? 0 : Number(hours.slice(0, -1))
  return (
    ((hour * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'))
  )
}

/** SRT and VTT share one cue shape: an optional id line, a timing line, text up to a blank line. */
function parseTimedText(text: string): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n')
    const at = lines.findIndex((line) => TIMING.test(line))
    if (at < 0) continue
    const match = TIMING.exec(lines[at] ?? '')
    if (match === null) continue
    const [, h1, m1, s1, f1, h2, m2, s2, f2] = match
    if (m1 === undefined || s1 === undefined || f1 === undefined) continue
    if (m2 === undefined || s2 === undefined || f2 === undefined) continue
    const body = lines
      .slice(at + 1)
      .join('\n')
      .replace(/\{\\an?\d\}/g, '')
      .trim()
    if (body === '') continue
    cues.push({
      startMs: clock(h1, m1, s1, f1),
      endMs: clock(h2, m2, s2, f2),
      text: body,
    })
  }
  return cues
}

const ASS_TIME = /^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/

function assClock(value: string): number | null {
  const match = ASS_TIME.exec(value.trim())
  if (match === null) return null
  const [, h, m, s, f] = match
  if (h === undefined || m === undefined || s === undefined || f === undefined) return null
  // ASS keeps centiseconds; a three-digit fraction is already milliseconds.
  const ms = f.length <= 2 ? Number(f.padEnd(2, '0')) * 10 : Number(f)
  return (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000 + ms
}

/** Dialogue text with the styling dropped: override blocks gone, hard breaks kept. */
function assText(raw: string): string {
  return raw
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .trim()
}

function parseAss(text: string): SubtitleCue[] {
  let inEvents = false
  let columns: string[] = []
  const cues: SubtitleCue[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (/^\[.*\]$/.test(trimmed)) {
      inEvents = trimmed.toLowerCase() === '[events]'
      continue
    }
    if (!inEvents) continue
    if (/^format:/i.test(trimmed)) {
      columns = trimmed
        .slice(trimmed.indexOf(':') + 1)
        .split(',')
        .map((name) => name.trim().toLowerCase())
      continue
    }
    if (!/^dialogue:/i.test(trimmed)) continue
    const startAt = columns.indexOf('start')
    const endAt = columns.indexOf('end')
    const textAt = columns.indexOf('text')
    if (startAt < 0 || endAt < 0 || textAt < 0) continue
    // Text is the last column and may hold commas: only the columns before it are split.
    const fields = trimmed.slice(trimmed.indexOf(':') + 1).split(',')
    const head = fields.slice(0, textAt)
    const rawText = fields.slice(textAt).join(',')
    if (/\{[^}]*\\p[1-9]/.test(rawText)) continue
    const start = assClock(head[startAt] ?? '')
    const end = assClock(head[endAt] ?? '')
    const body = assText(rawText)
    if (start === null || end === null || body === '') continue
    cues.push({ startMs: start, endMs: end, text: body })
  }
  return cues.sort((a, b) => a.startMs - b.startMs)
}

function stamp(ms: number): string {
  const total = Math.max(0, Math.round(ms))
  const pad = (value: number, width: number): string => String(value).padStart(width, '0')
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(total % 1000, 3)}`
}

/** The cues of one subtitle text, styling dropped. Times are the ones the text states. */
export function parseSubtitleCues(source: string, format: SubtitleFormat): SubtitleCue[] {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  return format === 'ass' || format === 'ssa' ? parseAss(text) : parseTimedText(text)
}

/** Cues as a WebVTT document; `header` lines stand right under the signature. */
export function formatWebVtt(cues: readonly SubtitleCue[], header: readonly string[] = []): string {
  const out: string[] = ['WEBVTT', ...header, '']
  for (const cue of cues) out.push(`${stamp(cue.startMs)} --> ${stamp(cue.endMs)}`, cue.text, '')
  return out.join('\n')
}

/**
 * One subtitle file as WebVTT, every cue moved by `offsetMs` (negative = earlier). A cue is clamped at 0
 * and dropped when nothing of it is left after the shift.
 */
export function toWebVtt(source: string, format: SubtitleFormat, offsetMs = 0): string {
  const moved = parseSubtitleCues(source, format).map((cue) => ({
    ...cue,
    startMs: Math.max(0, cue.startMs + offsetMs),
    endMs: Math.max(0, cue.endMs + offsetMs),
  }))
  return formatWebVtt(moved.filter((cue) => cue.endMs > cue.startMs))
}
