/** The one burst rule of the derived device changes (D1084). */
import type { TransitionValue } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  coalesceChanges,
  fieldKey,
  SETTLE_MAX_HOLD_MS,
  SETTLE_QUIET_MS,
  type FieldPoint,
} from '../change-coalescing.js'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)
const NOW = T0 + 10 * 60_000

const pt = (
  at: number,
  field: string,
  value: FieldPoint['value'],
  capName = 'cover',
): FieldPoint => ({
  capName,
  field,
  at,
  value,
  discrete: typeof value !== 'number',
})

describe('coalesceChanges', () => {
  it('nets a numeric burst to one change per field, stamped with the last point of the burst', () => {
    const before = new Map<string, TransitionValue>([
      [fieldKey('meter', 'power'), 0],
      [fieldKey('meter', 'energy'), 0],
    ])
    const changes = coalesceChanges({
      before,
      now: NOW,
      points: [
        pt(T0, 'power', 6, 'meter'),
        pt(T0 + 100, 'energy', 6, 'meter'),
        pt(T0 + 200, 'power', 50, 'meter'),
        pt(T0 + 3_000, 'power', 80, 'meter'),
        pt(T0 + 3_100, 'energy', 100, 'meter'),
      ],
    })
    expect(changes).toEqual(
      expect.arrayContaining([
        { capName: 'meter', field: 'power', at: T0 + 3_100, from: 0, to: 80 },
        { capName: 'meter', field: 'energy', at: T0 + 3_100, from: 0, to: 100 },
      ]),
    )
    expect(changes).toHaveLength(2)
  })

  it('shows nothing for a numeric field that ended where it began', () => {
    const changes = coalesceChanges({
      before: new Map([[fieldKey('meter', 'power'), 5]]),
      now: NOW,
      points: [pt(T0, 'power', 9, 'meter'), pt(T0 + 1_000, 'power', 5, 'meter')],
    })
    expect(changes).toEqual([])
  })

  it('records on -> off -> on within two seconds as two changes, in order', () => {
    const changes = coalesceChanges({
      before: new Map([[fieldKey('switch', 'on'), true]]),
      now: T0 + 2_100,
      points: [
        pt(T0, 'on', false, 'switch'),
        pt(T0 + 1_000, 'on', true, 'switch'),
        pt(T0 + 2_000, 'on', false, 'switch'),
      ],
    })
    expect(changes.map((c) => [c.at, c.from, c.to]).toReversed()).toEqual([
      [T0, true, false],
      [T0 + 1_000, false, true],
      [T0 + 2_000, true, false],
    ])
  })

  it('keeps a discrete flip that returned to its start, and every enum step', () => {
    const changes = coalesceChanges({
      before: new Map([[fieldKey('cover', 'state'), 'closed']]),
      now: T0 + 1_100,
      points: [
        pt(T0, 'state', 'opening'),
        pt(T0 + 500, 'state', 'open'),
        pt(T0 + 1_000, 'state', 'closed'),
      ],
    })
    expect(changes.map((c) => c.to).toReversed()).toEqual(['opening', 'open', 'closed'])
  })

  it('splits two bursts a quiet gap apart', () => {
    const changes = coalesceChanges({
      before: new Map([[fieldKey('meter', 'power'), 0]]),
      now: NOW,
      points: [pt(T0, 'power', 40, 'meter'), pt(T0 + SETTLE_QUIET_MS + 1, 'power', 0, 'meter')],
    })
    expect(changes.map((c) => [c.at, c.from, c.to])).toEqual([
      [T0 + SETTLE_QUIET_MS + 1, 40, 0],
      [T0, 0, 40],
    ])
  })

  it('closes a flapping burst at the hold limit', () => {
    const points: FieldPoint[] = []
    for (let i = 0; i <= 20; i += 1)
      points.push(pt(T0 + i * 4_000, 'power', i % 2 === 0 ? 10 : 20, 'meter'))
    expect(points.at(-1)?.at).toBeGreaterThan(T0 + SETTLE_MAX_HOLD_MS)
    const changes = coalesceChanges({
      before: new Map([[fieldKey('meter', 'power'), 5]]),
      now: NOW,
      points,
    })
    expect(changes.length).toBeGreaterThanOrEqual(1)
    expect(changes.every((c) => c.at < T0 + 21 * 4_000)).toBe(true)
  })

  it('does not return a burst that has not been quiet yet, and returns it once it has', () => {
    const input = {
      before: new Map([[fieldKey('meter', 'power'), 0]]),
      points: [pt(T0, 'power', 40, 'meter')],
    }
    expect(coalesceChanges({ ...input, now: T0 + SETTLE_QUIET_MS - 1 })).toEqual([])
    expect(coalesceChanges({ ...input, now: T0 + SETTLE_QUIET_MS })).toHaveLength(1)
  })

  it('treats a field never seen before as being learned, not as a change', () => {
    expect(
      coalesceChanges({
        before: new Map(),
        now: NOW,
        points: [pt(T0, 'on', true, 'switch')],
      }),
    ).toEqual([])
  })

  it('keeps two capabilities apart', () => {
    const changes = coalesceChanges({
      before: new Map<string, TransitionValue>([
        [fieldKey('switch', 'on'), false],
        [fieldKey('lock', 'state'), 'locked'],
      ]),
      now: NOW,
      points: [pt(T0, 'on', true, 'switch'), pt(T0 + 10, 'state', 'unlocked', 'lock')],
    })
    expect(changes.map((c) => c.capName).toSorted()).toEqual(['lock', 'switch'])
  })
})
