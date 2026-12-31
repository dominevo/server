/**
 * The rule that proposes a lower confirmation bar from the labels on discarded tracks
 * (planning#1377). Disarm: count a reason no bar admits, count a score already at or above the bar,
 * drop the wrong-per-real ratio or the minimums, and a case fails.
 */
import type { DiscardedTrack } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  boxInPicture,
  discardReportRow,
  proposeBar,
  scoreDistribution,
} from '../discard-bar-proposal.js'

type Label = 'was-real' | 'correct-discard'
const GATE = { enabled: true, minConfidence: 0.4 }

let seq = 0
function row(discard: Partial<DiscardedTrack['discard']>): DiscardedTrack {
  seq += 1
  return {
    trackId: `t${seq}`,
    deviceId: 101,
    className: 'person',
    firstSeen: 0,
    lastSeen: 0,
    positions: [],
    snapshots: [],
    zonesVisited: [],
    totalDistance: 0,
    state: 'new',
    active: false,
    discard: {
      reason: 'below-detector-floor',
      decidedAt: 0,
      notified: false,
      collapsedCount: 1,
      cell: '0:0',
      bestScore: 0.36,
      appliedMinConfidence: 0.4,
      ...discard,
    },
  }
}

function rows(n: number, label: Label, discard: Partial<DiscardedTrack['discard']> = {}) {
  return Array.from({ length: n }, () => row({ label, ...discard }))
}

describe('proposeBar', () => {
  it('asks for the labels still missing before 20 count', () => {
    expect(proposeBar(rows(12, 'was-real'), GATE)).toEqual({ kind: 'needs-labels', missing: 8 })
  })

  it('counts only what a lower bar would change', () => {
    const uncounted = [
      ...rows(5, 'was-real', { reason: 'no-detection', bestScore: undefined }),
      ...rows(5, 'was-real', { reason: 'incompatible-class', bestScore: 0.3 }),
      ...rows(5, 'was-real', { reason: 'no-crop', bestScore: undefined }),
      // Labelled under a higher bar: admitted today, so it says nothing about lowering.
      ...rows(5, 'was-real', { bestScore: 0.45, appliedMinConfidence: 0.6, barRaisedBy: 0 }),
      // Stored before the raise was recorded, and faced more than the bar in force.
      ...rows(5, 'was-real', { bestScore: 0.36, appliedMinConfidence: 0.6 }),
      row({}),
    ]
    expect(proposeBar(uncounted, GATE)).toEqual({ kind: 'needs-labels', missing: 20 })
  })

  it('takes the bar that recovers the most real ones within one wrong for four real', () => {
    const labelled = [
      ...rows(8, 'was-real', { bestScore: 0.36 }),
      ...rows(8, 'was-real', { bestScore: 0.31, reason: 'scored-below-threshold' }),
      ...rows(3, 'correct-discard', { bestScore: 0.32 }),
      ...rows(6, 'correct-discard', { bestScore: 0.27 }),
    ]
    // 0.35 gets 8 real and no wrong; 0.30 gets 16 and 3; 0.25 gets 16 and 9.
    expect(proposeBar(labelled, GATE)).toEqual({
      kind: 'lower',
      bar: 0.3,
      realRecovered: 16,
      realTotal: 16,
      wrongAdmitted: 3,
      wrongTotal: 9,
    })
  })

  it('keeps the smaller change when two bars recover the same', () => {
    const labelled = rows(20, 'was-real', { bestScore: 0.36 })
    expect(proposeBar(labelled, GATE)).toMatchObject({ kind: 'lower', bar: 0.35 })
  })

  it('keeps the bar when every bar lets in too many wrong ones', () => {
    const labelled = [...rows(10, 'was-real'), ...rows(10, 'correct-discard')]
    expect(proposeBar(labelled, GATE)).toEqual({ kind: 'keep', reason: 'too-many-wrong' })
  })

  it('keeps the bar when fewer than three real ones would come back', () => {
    const labelled = [...rows(2, 'was-real'), ...rows(18, 'correct-discard', { bestScore: 0.1 })]
    expect(proposeBar(labelled, GATE)).toEqual({ kind: 'keep', reason: 'too-few-real' })
  })

  it('never goes under 0.25', () => {
    const labelled = rows(20, 'was-real', { bestScore: 0.22 })
    expect(proposeBar(labelled, GATE)).toEqual({ kind: 'keep', reason: 'too-few-real' })
    expect(proposeBar(labelled, { enabled: true, minConfidence: 0.25 })).toEqual({
      kind: 'keep',
      reason: 'bar-at-floor',
    })
  })

  it('takes the phantom-cell raise off a score before asking which bar admits it', () => {
    // Faced 0.6 where the camera says 0.4: 0.55 is admitted by a configured bar of 0.35.
    const labelled = rows(20, 'was-real', {
      bestScore: 0.55,
      appliedMinConfidence: 0.6,
      barRaisedBy: 0.2,
    })
    expect(proposeBar(labelled, GATE)).toMatchObject({ kind: 'lower', bar: 0.35 })
  })

  it('counts a discard taken under a higher configured bar that no cell had raised', () => {
    const labelled = rows(20, 'was-real', { appliedMinConfidence: 0.6, barRaisedBy: 0 })
    expect(proposeBar(labelled, GATE)).toMatchObject({ kind: 'lower', bar: 0.35 })
  })

  it('says the bar is at the floor before asking for labels', () => {
    expect(proposeBar([], { enabled: true, minConfidence: 0.25 })).toEqual({
      kind: 'keep',
      reason: 'bar-at-floor',
    })
  })

  it('says the gate is off, and that it cannot measure without the settings', () => {
    const labelled = rows(20, 'was-real')
    expect(proposeBar(labelled, { enabled: false, minConfidence: 0.4 })).toEqual({
      kind: 'keep',
      reason: 'gate-off',
    })
    expect(proposeBar(labelled, null)).toEqual({ kind: 'cannot-measure' })
    expect(discardReportRow(101, labelled, null)).toMatchObject({
      bar: null,
      gateEnabled: null,
      wasReal: 20,
      proposal: { kind: 'cannot-measure' },
    })
  })
})

describe('scoreDistribution', () => {
  it('counts each label per 0.05 step', () => {
    const labelled = [
      ...rows(2, 'was-real', { bestScore: 0.35 }),
      ...rows(1, 'correct-discard', { bestScore: 0.39 }),
      ...rows(1, 'correct-discard', { bestScore: 0.3 }),
      ...rows(1, 'was-real', { reason: 'incompatible-class', bestScore: 0.2 }),
      row({ bestScore: 0.1 }),
    ]
    expect(scoreDistribution(labelled)).toEqual([
      { from: 0.3, wasReal: 0, correctDiscard: 1 },
      { from: 0.35, wasReal: 2, correctDiscard: 1 },
    ])
  })
})

describe('boxInPicture', () => {
  it('places the box inside the window the picture was cut at', () => {
    expect(
      boxInPicture({ x: 150, y: 150, w: 100, h: 50 }, { x: 100, y: 100, w: 200, h: 200 }),
    ).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.25 })
  })
})
