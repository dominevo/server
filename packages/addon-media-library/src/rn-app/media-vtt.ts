/**
 * media-vtt — the WebVTT the hub serves, read into cues the app draws itself: times, lines, italics,
 * bold and underline; every other tag is dropped and the entities are read.
 */
export interface CueRun {
  readonly text: string
  readonly italic?: true
  readonly bold?: true
  readonly underline?: true
}

export interface VttCue {
  readonly startMs: number
  readonly endMs: number
  readonly lines: readonly (readonly CueRun[])[]
}

const TIME = /^(?:(\d{1,4}):)?([0-5]?\d):([0-5]\d)\.(\d{3})$/

function timeMs(raw: string): number | null {
  const found = TIME.exec(raw)
  if (found === null) return null
  const [, hours = '0', minutes, seconds, ms] = found
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(ms)
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
}

function entity(whole: string, name: string): string {
  if (!name.startsWith('#'))
    return Object.hasOwn(ENTITIES, name) ? (ENTITIES[name] ?? whole) : whole
  const hex = name[1] === 'x' || name[1] === 'X'
  const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
  return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
}

const decode = (text: string): string => text.replace(/&(#[xX]?[0-9a-fA-F]+|[a-z]+);/g, entity)

interface Style {
  readonly i: boolean
  readonly b: boolean
  readonly u: boolean
}

function runOf(text: string, { i, b, u }: Style): CueRun {
  return {
    text,
    ...(i ? { italic: true as const } : {}),
    ...(b ? { bold: true as const } : {}),
    ...(u ? { underline: true as const } : {}),
  }
}

const sameStyle = (a: CueRun, b: CueRun): boolean =>
  a.italic === b.italic && a.bold === b.bold && a.underline === b.underline

const STYLE_TAG = /^<(\/?)([ibu])(?:[.\s][^>]*)?>$/

/** The lines of one cue's text; a tag may open on one line and close on a later one. */
function linesOf(rows: readonly string[]): readonly (readonly CueRun[])[] {
  let style: Style = { i: false, b: false, u: false }
  return rows.flatMap((row) => {
    const runs: CueRun[] = []
    for (const part of row.split(/(<[^>]*>)/)) {
      if (part.startsWith('<') && part.endsWith('>')) {
        const [, closing, name] = STYLE_TAG.exec(part) ?? []
        if (name !== undefined) style = { ...style, [name]: closing !== '/' }
        continue
      }
      if (part === '') continue
      const run = runOf(decode(part), style)
      const last = runs.at(-1)
      if (last !== undefined && sameStyle(last, run))
        runs[runs.length - 1] = { ...last, text: last.text + run.text }
      else runs.push(run)
    }
    return runs.some((run) => run.text.trim() !== '') ? [runs] : []
  })
}

/** What a segmented rendition adds to its times: where its local zero is on the film. */
function timestampOffsetMs(header: string): number {
  const map = /X-TIMESTAMP-MAP=([^\n]*)/.exec(header)?.[1]
  if (map === undefined) return 0
  const mpegts = /MPEGTS:(\d+)/.exec(map)?.[1]
  const local = timeMs(/LOCAL:([\d:.]+)/.exec(map)?.[1] ?? '')
  return mpegts === undefined || local === null ? 0 : Math.round(Number(mpegts) / 90) - local
}

/** The cues of one WebVTT document; none for anything that is not one. */
export function parseVtt(source: string): readonly VttCue[] {
  const [header = '', ...blocks] = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
  if (!header.startsWith('WEBVTT')) return []
  const offsetMs = timestampOffsetMs(header)
  return blocks.flatMap((block) => {
    const rows = block.split('\n')
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(rows[0] ?? '')) return []
    const at = rows.findIndex((row) => row.includes('-->'))
    if (at < 0) return []
    const [from = '', to = ''] = (rows[at] ?? '').split('-->')
    const startMs = timeMs(from.trim())
    const endMs = timeMs(to.trim().split(/\s+/)[0] ?? '')
    if (startMs === null || endMs === null || endMs <= startMs) return []
    const lines = linesOf(rows.slice(at + 1))
    if (lines.length === 0) return []
    return [{ startMs: startMs + offsetMs, endMs: endMs + offsetMs, lines }]
  })
}

/** The cues on screen at `ms`, in start order; one read twice (two segments carry it) shows once. */
export function activeCues(cues: readonly VttCue[], ms: number): readonly VttCue[] {
  const seen = new Set<string>()
  return cues
    .filter((cue) => cue.startMs <= ms && ms < cue.endMs)
    .filter((cue) => {
      const key = JSON.stringify(cue)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.startMs - b.startMs)
}
