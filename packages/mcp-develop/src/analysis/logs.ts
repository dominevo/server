/**
 * Server log excerpts through the hub's public log query (`logs.sources`,
 * `logs.query`). A log line is the only record of several decisions (refusals
 * before a birth candidate, a departure strike, a retirement cause), so the
 * analysis tools attach the lines that show the flow, chronologically, each with
 * its timestamp, node, addon and device tag. When the hub cannot serve the
 * window, the result says so and carries the reason: absence is a finding.
 */
import { scrubSecrets, scrubValue } from '@dominevo/develop'
import { z } from 'zod'
import { attempt, type Read, readParsed } from './read.js'
import type { ReadHub } from './read-hub.js'
import { formatLocalTime } from './time.js'

const SourcesSchema = z.array(
  z.looseObject({
    addonId: z.string(),
    readable: z.boolean(),
    reason: z.string().nullable().optional(),
    isDefault: z.boolean().optional(),
  }),
)
const PageSchema = z.looseObject({
  nextBefore: z.string().nullable().optional(),
  entries: z.array(
    z.looseObject({
      timestamp: z.string(),
      level: z.string(),
      message: z.string(),
      tags: z.record(z.string(), z.string().optional()).optional(),
      meta: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  done: z.boolean(),
})

export interface LogLine {
  readonly at: string
  readonly atMs: number
  readonly level: string
  readonly node: string | null
  readonly addon: string | null
  readonly deviceId: string | null
  readonly message: string
  /** The structured fields of the line, trimmed; `null` when it has none. */
  readonly fields: string | null
}

export type LogExcerpt =
  | {
      readonly read: true
      readonly source: string
      readonly lines: readonly LogLine[]
      /** More lines matched than the cap kept, or the source did not scan the whole slice. */
      readonly truncated: boolean
    }
  | { readonly read: false; readonly reason: string }

export interface LogWindow {
  readonly deviceId: number
  readonly from: number
  readonly to: number
  /** Only lines whose message matches stay. */
  readonly match: RegExp
  readonly cap: number
  readonly timeZone: string
}

const PAGE_LIMIT = 1000
const FIELDS_CHARS = 360

/** The readable default source, else the first readable one; `null` with the reason when none reads. */
export async function pickLogSource(
  hub: ReadHub,
): Promise<{ source: string } | { reason: string }> {
  const sources = await attempt(() => readParsed(hub, 'logs.sources', {}, SourcesSchema))
  if (!sources.ok) return { reason: `log sources could not be listed: ${sources.reason}` }
  const readable = sources.value.filter((s) => s.readable)
  const chosen = readable.find((s) => s.isDefault === true) ?? readable[0]
  if (chosen === undefined) {
    const why = sources.value.map((s) => `${s.addonId}: ${s.reason ?? 'not readable'}`).join('; ')
    return { reason: `no log destination can be read (${why || 'none configured'})` }
  }
  return { source: chosen.addonId }
}

function fieldsOf(meta: Record<string, unknown> | undefined): string | null {
  if (meta === undefined || Object.keys(meta).length === 0) return null
  // Scrub the OBJECT first so key-based redaction (password, token, authorization) still sees the keys.
  const text = JSON.stringify(scrubValue(meta))
  return text.length > FIELDS_CHARS ? `${text.slice(0, FIELDS_CHARS)}…` : text
}

export interface RawLogEntry {
  readonly atMs: number
  readonly level: string
  readonly message: string
  readonly tags: Readonly<Record<string, string | undefined>>
  readonly meta: Readonly<Record<string, unknown>>
}

export interface LogRead {
  readonly entries: readonly RawLogEntry[]
  /** The source reported nothing older in the slice: the window was scanned whole. */
  readonly complete: boolean
}

export interface LogEntriesQuery {
  readonly source: string
  readonly deviceId: number
  readonly from: number
  readonly to: number
  /** Case-insensitive substring over message, scope, tags and meta, applied by the hub. */
  readonly text?: string
  readonly maxPages: number
}

const SLICE_BUDGET_MS = 8000

/** Pages one device's lines in a window, newest first, up to `maxPages` pages. A failed page is an error, not a short result. */
export async function readLogEntries(hub: ReadHub, q: LogEntriesQuery): Promise<Read<LogRead>> {
  const entries: RawLogEntry[] = []
  let before: string | undefined
  for (let page = 0; page < q.maxPages; page += 1) {
    const got = await attempt(() =>
      readParsed(
        hub,
        'logs.query',
        {
          source: q.source,
          since: q.from,
          until: q.to,
          limit: PAGE_LIMIT,
          budgetMs: SLICE_BUDGET_MS,
          tags: { deviceId: String(q.deviceId) },
          ...(q.text === undefined ? {} : { text: q.text }),
          ...(before === undefined ? {} : { before }),
        },
        PageSchema,
      ),
    )
    if (!got.ok) return { ok: false, reason: `logs.query failed: ${got.reason}` }
    for (const e of got.value.entries) {
      const atMs = Date.parse(e.timestamp)
      if (Number.isNaN(atMs)) continue
      entries.push({
        atMs,
        level: e.level,
        message: e.message,
        tags: e.tags ?? {},
        meta: e.meta ?? {},
      })
    }
    if (got.value.done) return { ok: true, value: { entries, complete: true } }
    const next = got.value.nextBefore
    if (next === null || next === undefined) break
    before = next
  }
  return { ok: true, value: { entries, complete: false } }
}

/** One entry as a report line. */
export function toLogLine(e: RawLogEntry, timeZone: string): LogLine {
  return {
    at: formatLocalTime(e.atMs, timeZone),
    atMs: e.atMs,
    level: e.level,
    node: e.tags['nodeId'] ?? null,
    addon: e.tags['addonId'] ?? null,
    deviceId: e.tags['deviceId'] ?? null,
    message: scrubSecrets(e.message),
    fields: fieldsOf(e.meta),
  }
}

/** Lines of one device inside `[from, to]` whose message matches, oldest first, at most `cap`. */
export async function readLogExcerpt(
  hub: ReadHub,
  window: LogWindow,
  source?: string,
): Promise<LogExcerpt> {
  let chosen = source
  if (chosen === undefined) {
    const picked = await pickLogSource(hub)
    if ('reason' in picked) return { read: false, reason: picked.reason }
    chosen = picked.source
  }
  const read = await readLogEntries(hub, {
    source: chosen,
    deviceId: window.deviceId,
    from: window.from,
    to: window.to,
    maxPages: 1,
  })
  if (!read.ok) return { read: false, reason: read.reason }
  const matched = read.value.entries
    .filter((e) => window.match.test(e.message))
    .toSorted((a, b) => a.atMs - b.atMs)
  return {
    read: true,
    source: chosen,
    lines: matched.slice(0, window.cap).map((e) => toLogLine(e, window.timeZone)),
    truncated: matched.length > window.cap || !read.value.complete,
  }
}

/** One log line as a report row: `time level node/addon [device] message {fields}`. */
export function formatLogLine(line: LogLine): string {
  const where = [line.node, line.addon].filter((p) => p !== null).join(' ')
  const tag = line.deviceId === null ? '' : ` [deviceId=${line.deviceId}]`
  const fields = line.fields === null ? '' : ` ${line.fields}`
  return `${line.at} ${line.level.toUpperCase()} ${where}${tag} ${line.message}${fields}`
}

/** The shape a structured result carries a `LogExcerpt` in, for a renderer that reads it back. */
export const LogExcerptSchema = z.union([
  z.object({
    read: z.literal(true),
    source: z.string(),
    lines: z.array(
      z.object({
        at: z.string(),
        atMs: z.number(),
        level: z.string(),
        node: z.string().nullable(),
        addon: z.string().nullable(),
        deviceId: z.string().nullable(),
        message: z.string(),
        fields: z.string().nullable(),
      }),
    ),
    truncated: z.boolean(),
  }),
  z.object({ read: z.literal(false), reason: z.string() }),
])
