/**
 * What the operator's labels on discarded tracks say about the confirmation gate's bar
 * (planning#1377). Pure: records and the bar in force in, a report row out.
 *
 * Only a discard a LOWER bar would really change counts. The gate confirms on
 * `bestScore >= bar` whether or not the detector's own floor had refused the box (D925), so
 * `below-detector-floor` and `scored-below-threshold` count. `no-detection`, `incompatible-class`
 * and `no-crop` found no compatible subject to measure: no bar admits them. A score already at or
 * above the bar in force (labelled under a higher bar) is admitted today, so it changes nothing
 * either. It never proposes to raise the bar.
 */
import type {
  DiscardBarProposal,
  DiscardedTrack,
  DiscardReportRow,
  DiscardScoreBin,
} from '@dominevo/types'

/** Counted labels needed before anything is proposed. */
export const DISCARD_PROPOSAL_MIN_LABELS = 20
/** The candidate bars, and the steps of the distribution. */
export const DISCARD_PROPOSAL_BAR_STEP = 0.05
/** The lowest bar ever proposed. */
export const DISCARD_PROPOSAL_BAR_FLOOR = 0.25
/** A lower bar must recover at least this many real ones. */
export const DISCARD_PROPOSAL_MIN_REAL_RECOVERED = 3
/** Real ones that must come back for each wrong one let in. */
export const DISCARD_PROPOSAL_REAL_PER_WRONG = 4

/** The gate reasons measured against the bar. */
export const DISCARD_BAR_MEASURED_REASONS: ReadonlySet<string> = new Set([
  'below-detector-floor',
  'scored-below-threshold',
])

/** The configured bar and switch of one camera; `null` = the settings could not be read. */
export interface GateBarInForce {
  readonly enabled: boolean
  readonly minConfidence: number
}

/** Four decimals: enough for a score, and `0.4 - 0.05` stays `0.35`. */
function round(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

/**
 * The CONFIGURED bar at or under which this discard would have been confirmed, `null` when no bar
 * would: its score, less whatever its cell had raised the bar by.
 */
export function admittingBar(track: DiscardedTrack, barInForce: number | undefined): number | null {
  const { reason, bestScore, barRaisedBy, appliedMinConfidence } = track.discard
  if (!DISCARD_BAR_MEASURED_REASONS.has(reason) || bestScore === undefined) return null
  // A record stored before the raise was recorded, that faced more than the bar in force: how
  // much of that was a phantom cell is unknown, so no bar is claimed to admit it.
  if (
    barRaisedBy === undefined &&
    barInForce !== undefined &&
    appliedMinConfidence !== undefined &&
    round(appliedMinConfidence) > barInForce
  ) {
    return null
  }
  return round(bestScore - (barRaisedBy ?? 0))
}

interface Sample {
  readonly score: number
  readonly real: boolean
}

function candidateBars(inForce: number): readonly number[] {
  const bars: number[] = []
  for (let steps = 1; ; steps++) {
    const bar = round(inForce - steps * DISCARD_PROPOSAL_BAR_STEP)
    if (bar < DISCARD_PROPOSAL_BAR_FLOOR) return bars
    bars.push(bar)
  }
}

export function proposeBar(
  tracks: readonly DiscardedTrack[],
  gate: GateBarInForce | null,
): DiscardBarProposal {
  if (gate === null) return { kind: 'cannot-measure' }
  if (!gate.enabled) return { kind: 'keep', reason: 'gate-off' }
  // Said before asking for labels: none of them could lead anywhere.
  const bars = candidateBars(gate.minConfidence)
  if (bars.length === 0) return { kind: 'keep', reason: 'bar-at-floor' }
  const samples: Sample[] = []
  for (const track of tracks) {
    const { label } = track.discard
    const score = admittingBar(track, gate.minConfidence)
    if (label === undefined || score === null || score >= gate.minConfidence) continue
    samples.push({ score, real: label === 'was-real' })
  }
  if (samples.length < DISCARD_PROPOSAL_MIN_LABELS) {
    return { kind: 'needs-labels', missing: DISCARD_PROPOSAL_MIN_LABELS - samples.length }
  }
  const realTotal = samples.filter((s) => s.real).length
  const wrongTotal = samples.length - realTotal
  const outcomes = bars.map((bar) => {
    const admitted = samples.filter((s) => s.score >= bar)
    const realRecovered = admitted.filter((s) => s.real).length
    return { bar, realRecovered, wrongAdmitted: admitted.length - realRecovered }
  })
  const enough = outcomes.filter((o) => o.realRecovered >= DISCARD_PROPOSAL_MIN_REAL_RECOVERED)
  // Highest bar first, so a tie keeps the smaller change.
  const best = enough
    .filter((o) => o.wrongAdmitted * DISCARD_PROPOSAL_REAL_PER_WRONG <= o.realRecovered)
    .reduce<(typeof enough)[number] | null>(
      (held, next) => (held === null || next.realRecovered > held.realRecovered ? next : held),
      null,
    )
  if (best === null) {
    return { kind: 'keep', reason: enough.length === 0 ? 'too-few-real' : 'too-many-wrong' }
  }
  return { kind: 'lower', ...best, realTotal, wrongTotal }
}

/** Labelled, bar-measured scores per 0.05 step, the non-empty steps ascending. */
export function scoreDistribution(tracks: readonly DiscardedTrack[]): readonly DiscardScoreBin[] {
  const bins = new Map<number, { wasReal: number; correctDiscard: number }>()
  for (const track of tracks) {
    const { label, bestScore, reason } = track.discard
    if (label === undefined || bestScore === undefined) continue
    if (!DISCARD_BAR_MEASURED_REASONS.has(reason)) continue
    const index = Math.floor(round(bestScore / DISCARD_PROPOSAL_BAR_STEP))
    const held = bins.get(index) ?? { wasReal: 0, correctDiscard: 0 }
    bins.set(
      index,
      label === 'was-real'
        ? { ...held, wasReal: held.wasReal + 1 }
        : { ...held, correctDiscard: held.correctDiscard + 1 },
    )
  }
  return [...bins]
    .sort(([a], [b]) => a - b)
    .map(([index, counts]) => ({ from: round(index * DISCARD_PROPOSAL_BAR_STEP), ...counts }))
}

export function discardReportRow(
  deviceId: number,
  tracks: readonly DiscardedTrack[],
  gate: GateBarInForce | null,
): DiscardReportRow {
  const wasReal = tracks.filter((t) => t.discard.label === 'was-real').length
  const correctDiscard = tracks.filter((t) => t.discard.label === 'correct-discard').length
  return {
    deviceId,
    discarded: tracks.length,
    labelled: wasReal + correctDiscard,
    wasReal,
    correctDiscard,
    bar: gate?.minConfidence ?? null,
    gateEnabled: gate?.enabled ?? null,
    proposal: proposeBar(tracks, gate),
    distribution: scoreDistribution(tracks),
  }
}

/** `box` of the frame, normalised to the picture cut at `window` (both in frame pixels). */
export function boxInPicture(
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  window: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
  if (!(window.w > 0) || !(window.h > 0)) return null
  const clamp = (value: number): number => Math.min(1, Math.max(0, round(value)))
  const x = clamp((box.x - window.x) / window.w)
  const y = clamp((box.y - window.y) / window.h)
  const w = round(clamp((box.x + box.w - window.x) / window.w) - x)
  const h = round(clamp((box.y + box.h - window.y) / window.h) - y)
  return w > 0 && h > 0 ? { x, y, w, h } : null
}
