/**
 * The parked-object registry's history, as far as the hub exposes it: the
 * current entries (`zoneAnalytics.getCurrentSnapshot`) and, for everything that
 * already happened, the registry's own INFO log lines. A line carries no zone,
 * so these events are scoped to the camera and class, never to the zone.
 */
import type { RawLogEntry } from '../analysis/logs.js'

export type RegistryEventKind =
  | 'promoted'
  | 'retired'
  | 'departure-strikes'
  | 'strike-armed'
  | 'confirmation-look'
  | 'promotion-absorbed'

export interface RegistryEvent {
  readonly kind: RegistryEventKind
  readonly atMs: number
  readonly entryId: string | null
  readonly className: string | null
  /** Retirement: the recorded cause and the facts behind it. */
  readonly cause: string | null
  readonly reason: string | null
  readonly absentReads: number | null
  readonly strikeAgeMs: number | null
  readonly parkedForMs: number | null
  /** What armed a strike, when the line says so (debug lines only). */
  readonly armedBy: string | null
  /** A confirmation look: answered, refused, or not-answered; the line's own words. */
  readonly look: string | null
  readonly message: string
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

function kindOf(message: string): RegistryEventKind | null {
  if (/entry retired/i.test(message)) return 'retired'
  if (/born from repeated evidence/i.test(message)) return 'promoted'
  if (/promotion absorbed/i.test(message)) return 'promotion-absorbed'
  if (/departure confirmation look/i.test(message)) return 'confirmation-look'
  if (/departure strike armed/i.test(message)) return 'strike-armed'
  if (/departure strikes/i.test(message)) return 'departure-strikes'
  return null
}

export function registryEvents(entries: readonly RawLogEntry[]): RegistryEvent[] {
  const out: RegistryEvent[] = []
  for (const e of entries) {
    const kind = kindOf(e.message)
    if (kind === null) continue
    out.push({
      kind,
      atMs: e.atMs,
      entryId: str(e.meta['entryId']),
      className: str(e.meta['className']),
      cause: str(e.meta['cause']),
      reason: str(e.meta['reason']),
      absentReads: num(e.meta['absentReads']),
      strikeAgeMs: num(e.meta['strikeAgeMs']),
      parkedForMs: num(e.meta['parkedForMs']),
      armedBy: str(e.meta['armedBy']),
      look: kind === 'confirmation-look' ? e.message : null,
      message: e.message,
    })
  }
  return out.toSorted((a, b) => a.atMs - b.atMs)
}

export interface NormalizedPoint {
  readonly x: number
  readonly y: number
}

/** Ray casting; the polygon and the point are in the same normalized frame. */
export function pointInPolygon(p: NormalizedPoint, polygon: readonly NormalizedPoint[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]
    const b = polygon[j]
    if (a === undefined || b === undefined) continue
    const crosses = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    if (crosses) inside = !inside
  }
  return inside
}
