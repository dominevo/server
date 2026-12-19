/**
 * Which retracted births are worth KEEPING as a discarded track (planning#1377).
 *
 * A pure decision. Every retraction on a busy camera would otherwise leave a
 * row and two images, so the store keeps three kinds of case and drops the rest:
 *
 *  - an operator was told about it (a notification fired for the source track),
 *    always — that is the case the operator will ask about;
 *  - a NEAR MISS: the gate measured a compatible subject whose score sat within
 *    {@link DISCARD_NEAR_MISS_MARGIN} of the bar — the cases a threshold change
 *    would flip;
 *  - nothing else. A far-below score, or a reason that measured nothing, leaves
 *    no record.
 *
 * Repeats collapse: the same device + class + 8x8 frame cell inside
 * {@link DISCARD_COLLAPSE_WINDOW_MS} is one record with a count, so a swaying
 * branch is one row, not a thousand. A notified record never collapses, either
 * way.
 */

/** A kept near miss scored within this much of the bar. */
export const DISCARD_NEAR_MISS_MARGIN = 0.15
/** The frame is cut into GRID x GRID cells; the box centre names the cell. */
export const DISCARD_GRID = 8
/** Repeats of one (class, cell) inside this window are one record. */
export const DISCARD_COLLAPSE_WINDOW_MS = 10 * 60_000
/** Non-notified records kept per camera, oldest out. */
export const DISCARD_MAX_PER_DEVICE = 300

/**
 * Reasons that did not MEASURE the subject (the undecided family). A retraction
 * never carries one in production; the list is the guard that keeps a future
 * path from filling the store with "we never looked".
 */
export const DISCARD_EXCLUDED_REASONS: ReadonlySet<string> = new Set([
  'confirmed',
  'native-pass',
  'no-crop',
  'redetect-error',
  'session-device-unavailable',
  'timeout',
  'below-min-crop',
  'fallback-inconclusive',
  'carried-inconclusive',
])

export interface DiscardBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** `<col>:<row>` of the box centre on the 8x8 grid, clamped into the frame. */
export function cellOf(box: DiscardBox, frameWidth: number, frameHeight: number): string {
  const axis = (centre: number, extent: number): number => {
    if (!(extent > 0)) return 0
    const index = Math.floor((centre / extent) * DISCARD_GRID)
    return Math.min(DISCARD_GRID - 1, Math.max(0, index))
  }
  return `${axis(box.x + box.w / 2, frameWidth)}:${axis(box.y + box.h / 2, frameHeight)}`
}

export interface DiscardCandidate {
  readonly reason: string
  readonly bestScore?: number
  readonly appliedMinConfidence?: number
  /** An immediate rule already fired for the source track. */
  readonly notified: boolean
  readonly className: string
  readonly cell: string
}

/** What the collapse looks at in a stored record. */
export interface RecentDiscard {
  readonly trackId: string
  readonly className: string
  readonly cell: string
  readonly lastSeen: number
  readonly notified: boolean
  readonly bestScore?: number
}

export type DiscardDecision =
  | { readonly action: 'keep' }
  | {
      readonly action: 'collapse'
      readonly into: string
      /** The candidate's picture beat the stored one. */
      readonly replaceKeyFrame: boolean
    }
  | { readonly action: 'skip'; readonly why: 'excluded-reason' | 'far-below' }

function isNearMiss(candidate: DiscardCandidate): boolean {
  const { bestScore, appliedMinConfidence } = candidate
  if (bestScore === undefined || appliedMinConfidence === undefined) return false
  return bestScore >= appliedMinConfidence - DISCARD_NEAR_MISS_MARGIN
}

export function reduceDiscard(
  candidate: DiscardCandidate,
  recent: readonly RecentDiscard[],
  nowMs: number,
): DiscardDecision {
  // An operator was told about it: kept before any other question is asked.
  if (candidate.notified) return { action: 'keep' }
  if (DISCARD_EXCLUDED_REASONS.has(candidate.reason)) {
    return { action: 'skip', why: 'excluded-reason' }
  }
  if (!isNearMiss(candidate)) return { action: 'skip', why: 'far-below' }

  let target: RecentDiscard | null = null
  for (const row of recent) {
    if (row.notified) continue
    if (row.className !== candidate.className || row.cell !== candidate.cell) continue
    if (nowMs - row.lastSeen > DISCARD_COLLAPSE_WINDOW_MS) continue
    if (target === null || row.lastSeen > target.lastSeen) target = row
  }
  if (target === null) return { action: 'keep' }
  const stored = target.bestScore ?? Number.NEGATIVE_INFINITY
  return {
    action: 'collapse',
    into: target.trackId,
    replaceKeyFrame: (candidate.bestScore ?? Number.NEGATIVE_INFINITY) > stored,
  }
}
