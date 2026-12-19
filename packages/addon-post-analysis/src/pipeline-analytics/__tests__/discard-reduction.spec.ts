import { describe, expect, it } from 'vitest'
import {
  DISCARD_COLLAPSE_WINDOW_MS,
  DISCARD_NEAR_MISS_MARGIN,
  cellOf,
  reduceDiscard,
  type DiscardCandidate,
  type RecentDiscard,
} from '../birth/discard-reduction.js'

const NOW = 1_000_000

function candidate(overrides: Partial<DiscardCandidate> = {}): DiscardCandidate {
  return {
    reason: 'scored-below-threshold',
    bestScore: 0.5,
    appliedMinConfidence: 0.6,
    notified: false,
    className: 'person',
    cell: '3:3',
    ...overrides,
  }
}

function recent(overrides: Partial<RecentDiscard> = {}): RecentDiscard {
  return {
    trackId: 'old',
    className: 'person',
    cell: '3:3',
    lastSeen: NOW - 60_000,
    notified: false,
    bestScore: 0.4,
    ...overrides,
  }
}

describe('cellOf', () => {
  it('maps the box centre onto the 8x8 grid', () => {
    expect(cellOf({ x: 0, y: 0, w: 100, h: 100 }, 800, 800)).toBe('0:0')
    expect(cellOf({ x: 700, y: 700, w: 100, h: 100 }, 800, 800)).toBe('7:7')
    expect(cellOf({ x: 380, y: 100, w: 40, h: 40 }, 800, 400)).toBe('4:2')
  })

  it('clamps a box that spills past the frame', () => {
    expect(cellOf({ x: 790, y: 790, w: 100, h: 100 }, 800, 800)).toBe('7:7')
    expect(cellOf({ x: -50, y: -50, w: 10, h: 10 }, 800, 800)).toBe('0:0')
  })
})

describe('reduceDiscard', () => {
  it('keeps a near miss', () => {
    const d = reduceDiscard(candidate({ bestScore: 0.6 - DISCARD_NEAR_MISS_MARGIN }), [], NOW)
    expect(d).toEqual({ action: 'keep' })
  })

  it('drops a far-below score that nobody was notified about', () => {
    const d = reduceDiscard(candidate({ bestScore: 0.44 }), [], NOW)
    expect(d).toEqual({ action: 'skip', why: 'far-below' })
  })

  it('drops a reason with no measurement at all', () => {
    const d = reduceDiscard(candidate({ reason: 'no-detection', bestScore: undefined }), [], NOW)
    expect(d).toEqual({ action: 'skip', why: 'far-below' })
  })

  it('drops an undecided-type reason even with a near score', () => {
    const d = reduceDiscard(candidate({ reason: 'carried-inconclusive' }), [], NOW)
    expect(d).toEqual({ action: 'skip', why: 'excluded-reason' })
  })

  it('always keeps a notified suppression, however far below', () => {
    const d = reduceDiscard(
      candidate({ notified: true, bestScore: undefined, reason: 'no-detection' }),
      [recent()],
      NOW,
    )
    expect(d).toEqual({ action: 'keep' })
  })

  it('collapses onto the same device class and cell inside the window', () => {
    const d = reduceDiscard(candidate({ bestScore: 0.55 }), [recent()], NOW)
    expect(d).toEqual({ action: 'collapse', into: 'old', replaceKeyFrame: true })
  })

  it('keeps the older keyFrame when the new score is not higher', () => {
    const d = reduceDiscard(candidate({ bestScore: 0.45 }), [recent({ bestScore: 0.5 })], NOW)
    expect(d).toEqual({ action: 'collapse', into: 'old', replaceKeyFrame: false })
  })

  it('does not collapse across class, cell or past the window', () => {
    expect(reduceDiscard(candidate(), [recent({ className: 'dog' })], NOW).action).toBe('keep')
    expect(reduceDiscard(candidate(), [recent({ cell: '4:3' })], NOW).action).toBe('keep')
    expect(
      reduceDiscard(candidate(), [recent({ lastSeen: NOW - DISCARD_COLLAPSE_WINDOW_MS - 1 })], NOW)
        .action,
    ).toBe('keep')
  })

  it('never collapses into or out of a notified record', () => {
    expect(reduceDiscard(candidate(), [recent({ notified: true })], NOW).action).toBe('keep')
    expect(reduceDiscard(candidate({ notified: true }), [recent()], NOW).action).toBe('keep')
  })

  it('collapses into the most recent match', () => {
    const d = reduceDiscard(
      candidate(),
      [
        recent({ trackId: 'a', lastSeen: NOW - 300_000 }),
        recent({ trackId: 'b', lastSeen: NOW - 10_000 }),
      ],
      NOW,
    )
    expect(d).toMatchObject({ action: 'collapse', into: 'b' })
  })
})
