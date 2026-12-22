/**
 * Pure rules of `getTimelineAudit`: merged recording ranges, whether an event's span lies on a
 * recording, the gaps events fall in, and which required media kinds a closed track lacks.
 */
import type { TimelineMediaKind, TimelineProblem } from '@dominevo/types'

const MIN_SPAN_MS = 1_000
/** A span counts as covered when this much of it lies on a recording. */
const COVERED_FRACTION = 0.95
const GAPS_PER_CAMERA = 10

export interface Interval {
  readonly start: number
  readonly end: number
}

/** Sort and merge overlapping or touching intervals. */
export function mergeIntervals(input: readonly Interval[]): Interval[] {
  const sorted = input.toSorted((a, b) => a.start - b.start)
  const out: Interval[] = []
  for (const iv of sorted) {
    const last = out[out.length - 1]
    if (last !== undefined && iv.start <= last.end) {
      out[out.length - 1] = { start: last.start, end: Math.max(last.end, iv.end) }
    } else {
      out.push(iv)
    }
  }
  return out
}

export type CoverageReason =
  | 'no-recording-at-all'
  | 'before-first-segment'
  | 'after-last-segment'
  | 'gap'

export type CoverageVerdict =
  | { readonly covered: true }
  | { readonly covered: false; readonly coveredFraction: number; readonly reason: CoverageReason }

/** How much of `span` lies on the merged `ranges`, and why when not enough. */
export function judgeCoverage(span: Interval, ranges: readonly Interval[]): CoverageVerdict {
  const length = Math.max(span.end - span.start, MIN_SPAN_MS)
  const end = span.start + length
  let covered = 0
  for (const r of ranges) {
    const overlap = Math.min(end, r.end) - Math.max(span.start, r.start)
    if (overlap > 0) covered += overlap
  }
  const fraction = Math.min(1, covered / length)
  if (fraction >= COVERED_FRACTION) return { covered: true }
  const first = ranges[0]
  const last = ranges[ranges.length - 1]
  const reason: CoverageReason =
    first === undefined || last === undefined
      ? 'no-recording-at-all'
      : end <= first.start
        ? 'before-first-segment'
        : span.start >= last.end
          ? 'after-last-segment'
          : 'gap'
  return { covered: false, coveredFraction: Math.round(fraction * 100) / 100, reason }
}

export interface RecordingGap extends Interval {
  readonly durationSec: number
  readonly events: number
}

/** Gaps BETWEEN merged ranges that at least one event falls in, longest first. */
export function gapsWithEvents(
  ranges: readonly Interval[],
  spans: readonly Interval[],
  minGapMs: number,
): RecordingGap[] {
  const gaps: RecordingGap[] = []
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = ranges[i - 1]
    const next = ranges[i]
    if (prev === undefined || next === undefined) continue
    const gap: Interval = { start: prev.end, end: next.start }
    if (gap.end - gap.start < minGapMs) continue
    const events = spans.filter((s) => s.start < gap.end && s.end > gap.start).length
    if (events > 0) {
      gaps.push({ ...gap, durationSec: Math.round((gap.end - gap.start) / 1000), events })
    }
  }
  return gaps.toSorted((a, b) => b.durationSec - a.durationSec).slice(0, GAPS_PER_CAMERA)
}

export interface MediaReading {
  /** `null` when the media index could not be read: unknown, not absent. */
  readonly kinds: ReadonlySet<string> | null
  readonly empty: ReadonlySet<string>
}

/** Which required kinds a closed track lacks, and why; `null` when it has them all. */
export function mediaProblem(
  reading: MediaReading,
  required: readonly TimelineMediaKind[],
): Extract<TimelineProblem, { kind: 'media' | 'media-unreadable' }> | null {
  if (reading.kinds === null) {
    return {
      kind: 'media-unreadable',
      reason: 'the media index could not be read — unknown, not absent',
    }
  }
  const kinds = reading.kinds
  const missing = required.filter((k) => !kinds.has(k) || reading.empty.has(k))
  if (missing.length === 0) return null
  const reason =
    kinds.size === 0
      ? 'zero media: the track has no capture at all'
      : missing.every((k) => kinds.has(k))
        ? 'row present but empty (0 bytes)'
        : 'kind was never captured (other kinds exist)'
  return { kind: 'media', missing, reason }
}
