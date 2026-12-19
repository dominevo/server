/**
 * Local-time helpers for the analysis tools: an operator names an instant as a
 * wall-clock string in the hub's timezone ("2026-12-19 14:32"); the hub speaks
 * epoch ms. No date library: `Intl` knows every zone's offset on that day.
 */

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/

function partsOf(utcMs: number, timeZone: string): Record<string, number> {
  const out: Record<string, number> = {}
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs))
  for (const p of parts) if (p.type !== 'literal') out[p.type] = Number(p.value)
  return out
}

/** Offset of `timeZone` from UTC at `utcMs`, in ms (positive east of Greenwich). */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = partsOf(utcMs, timeZone)
  const asUtc = Date.UTC(
    p['year'] ?? 1970,
    (p['month'] ?? 1) - 1,
    p['day'] ?? 1,
    p['hour'] ?? 0,
    p['minute'] ?? 0,
    p['second'] ?? 0,
  )
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** `YYYY-MM-DD HH:mm[:ss]` in `timeZone`, or an ISO string with its own offset, as epoch ms; `null` when it is neither. */
export function parseLocalTime(text: string, timeZone: string): number | null {
  const m = LOCAL.exec(text.trim())
  if (m === null) {
    const iso = /(?:Z|[+-]\d{2}:?\d{2})$/.test(text.trim()) ? Date.parse(text.trim()) : Number.NaN
    return Number.isNaN(iso) ? null : iso
  }
  const [, y, mo, d, h, mi, s] = m
  const wall = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0))
  const first = wall - zoneOffsetMs(wall, timeZone)
  const second = wall - zoneOffsetMs(first, timeZone)
  return second
}

/** `YYYY-MM-DD HH:mm:ss` in `timeZone`. */
export function formatLocalTime(epochMs: number, timeZone: string): string {
  const p = partsOf(epochMs, timeZone)
  const pad = (n: number | undefined): string => String(n ?? 0).padStart(2, '0')
  return `${p['year']}-${pad(p['month'])}-${pad(p['day'])} ${pad(p['hour'])}:${pad(p['minute'])}:${pad(p['second'])}`
}

/** The process zone; the hub of this operator runs in the same one. */
export function defaultTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** Where the zone of a report came from, stated in its header: the caller's, or the process's (the hub's own zone is not read). */
export function timeZoneNote(given: string | undefined): string {
  return given === undefined
    ? 'the zone of this MCP process; the hub zone is not read'
    : 'the zone requested by the caller'
}

/** Whether `Intl` knows the zone name. */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}
