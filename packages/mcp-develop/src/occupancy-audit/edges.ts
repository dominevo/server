/**
 * Occupancy transitions as the hub exposes them.
 *
 * The notification outbox keeps, for every delivery of an occupancy rule, a
 * record id that names the committed edge: `occ:<deviceId>:<zoneId>:<class>:t<count>:<occ|free>:<edgeMs>`.
 * That is the only precise, durable edge record; an edge no rule listens to
 * leaves only the 5-minute long-term series (`readLongTermSeries`). Both are
 * read here and kept apart: a notification edge is exact, a series edge is a
 * bucket and says so.
 */
import { z } from 'zod'

export const OCCUPANCY_RECORD = /^occ:(\d+):([^:]+):(.*):t(\d+):(occ|free):(\d+)$/

export const BUCKET_MS = 300_000

export interface ParsedOccupancyRecord {
  readonly deviceId: number
  readonly zoneId: string
  readonly className: string
  readonly threshold: number
  readonly edge: 'occupied' | 'free'
  readonly atMs: number
}

export function parseOccupancyRecord(recordId: string): ParsedOccupancyRecord | null {
  const m = OCCUPANCY_RECORD.exec(recordId)
  if (m === null) return null
  const [, device, zoneId, className, threshold, edge, at] = m
  if (zoneId === undefined || className === undefined) return null
  return {
    deviceId: Number(device),
    zoneId,
    className,
    threshold: Number(threshold),
    edge: edge === 'occ' ? 'occupied' : 'free',
    atMs: Number(at),
  }
}

export const HistoryEntrySchema = z.looseObject({
  id: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  deviceId: z.number(),
  recordKind: z.string(),
  recordId: z.string(),
  status: z.string(),
  createdAt: z.number(),
})
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>

export interface RuleDelivery {
  readonly ruleId: string
  readonly ruleName: string
  readonly deliveries: number
  readonly statuses: readonly string[]
}

export interface NotificationEdge {
  readonly source: 'notification'
  readonly atMs: number
  readonly edge: 'occupied' | 'free'
  readonly className: string
  readonly threshold: number
  readonly firedAtMs: number
  readonly rules: readonly RuleDelivery[]
}

export interface SeriesEdge {
  readonly source: 'series'
  /** Start of the 5-minute bucket where the state differs from the previous one: precise to the bucket only. */
  readonly atMs: number
  readonly edge: 'occupied' | 'free' | 'flicker'
  readonly className: string | null
}

export type OccupancyFlip = NotificationEdge | SeriesEdge

/** One flip per committed edge: the deliveries of several targets of one rule, or of several rules, collapse. */
export function edgesFromHistory(
  entries: readonly HistoryEntry[],
  zoneId: string,
  className: string | undefined,
): NotificationEdge[] {
  const byRecord = new Map<string, { parsed: ParsedOccupancyRecord; rows: HistoryEntry[] }>()
  for (const e of entries) {
    if (e.recordKind !== 'device-event') continue
    const parsed = parseOccupancyRecord(e.recordId)
    if (parsed === null || parsed.zoneId !== zoneId) continue
    if (className !== undefined && parsed.className !== className) continue
    const slot = byRecord.get(e.recordId) ?? { parsed, rows: [] }
    slot.rows.push(e)
    byRecord.set(e.recordId, slot)
  }
  return [...byRecord.values()]
    .map(({ parsed, rows }): NotificationEdge => {
      const byRule = new Map<string, HistoryEntry[]>()
      for (const r of rows) byRule.set(r.ruleId, [...(byRule.get(r.ruleId) ?? []), r])
      return {
        source: 'notification',
        atMs: parsed.atMs,
        edge: parsed.edge,
        className: parsed.className,
        threshold: parsed.threshold,
        firedAtMs: Math.min(...rows.map((r) => r.createdAt)),
        rules: [...byRule.entries()].map(([ruleId, rs]) => ({
          ruleId,
          ruleName: rs[0]?.ruleName ?? ruleId,
          deliveries: rs.length,
          statuses: [...new Set(rs.map((r) => r.status))],
        })),
      }
    })
    .toSorted((a, b) => a.atMs - b.atMs)
}

export const LtsBucketsSchema = z.array(
  z.looseObject({ bucketStart: z.number(), samples: z.number(), min: z.number(), max: z.number() }),
)
export type LtsBuckets = z.infer<typeof LtsBucketsSchema>

type BucketState = 'occupied' | 'free' | 'mixed'

const stateOf = (b: LtsBuckets[number], threshold: number): BucketState =>
  b.min >= threshold ? 'occupied' : b.max < threshold ? 'free' : 'mixed'

/**
 * Where the 5-minute series changes state. A `mixed` bucket (some samples under
 * the threshold, some over) is a flicker inside the bucket. Buckets are not
 * contiguous when the camera produced no sample, and a gap is not a transition.
 */
export function edgesFromSeries(
  buckets: LtsBuckets,
  className: string | null,
  threshold: number,
): SeriesEdge[] {
  const sorted = buckets.toSorted((a, b) => a.bucketStart - b.bucketStart)
  const out: SeriesEdge[] = []
  let previous: { state: BucketState; start: number } | null = null
  for (const b of sorted) {
    const state = stateOf(b, threshold)
    const contiguous = previous !== null && b.bucketStart - previous.start <= BUCKET_MS
    if (state === 'mixed')
      out.push({ source: 'series', atMs: b.bucketStart, edge: 'flicker', className })
    else if (
      contiguous &&
      previous !== null &&
      previous.state !== state &&
      previous.state !== 'mixed'
    ) {
      out.push({ source: 'series', atMs: b.bucketStart, edge: state, className })
    }
    previous = { state, start: b.bucketStart }
  }
  return out
}

/** Series edges no notification edge explains (within one bucket either side). */
export function unexplainedSeriesEdges(
  series: readonly SeriesEdge[],
  notified: readonly NotificationEdge[],
): SeriesEdge[] {
  return series.filter(
    (s) => !notified.some((n) => n.atMs >= s.atMs - BUCKET_MS && n.atMs <= s.atMs + 2 * BUCKET_MS),
  )
}
