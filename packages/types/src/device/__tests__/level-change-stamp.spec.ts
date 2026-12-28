import { describe, expect, it } from 'vitest'
import { isKnownChangeTime, levelChangeStamp, UNKNOWN_CHANGE_TIME } from '../level-change-stamp.js'

const THEN = 1_700_000_000_000
const NOW = THEN + 3_600_000
const READ_AT = NOW + 5

describe('levelChangeStamp', () => {
  it.each([
    ['a value read again keeps its time', true, THEN, null, 'kept', THEN],
    ['so does one reported again', true, THEN, NOW, 'kept', THEN],
    ['an unknown time stays unknown', true, UNKNOWN_CHANGE_TIME, NOW, 'kept', UNKNOWN_CHANGE_TIME],
    ['a change with a time takes it', false, THEN, NOW, 'changed', NOW],
    ['one found by a read is dated by the read', false, THEN, null, 'changed', READ_AT],
    ['also over a value whose time was unknown', false, 1, null, 'changed', READ_AT],
    ['nothing known before it: no time', false, 0, null, 'unknown', UNKNOWN_CHANGE_TIME],
    ['a placeholder is no prior value', true, 0, null, 'unknown', UNKNOWN_CHANGE_TIME],
    ['nor is an absent one', true, undefined, NOW, 'changed', NOW],
    ['nor a null one', true, null, null, 'unknown', UNKNOWN_CHANGE_TIME],
  ] as const)('%s', (_name, sameLevel, priorChangedAt, changedAt, kind, at) => {
    expect(levelChangeStamp({ sameLevel, priorChangedAt, changedAt, now: READ_AT })).toEqual({
      kind,
      at,
    })
  })

  it('a level whose stamp is not its own is known when the caller says so', () => {
    const read = { priorChangedAt: null, priorRead: true, changedAt: null, now: READ_AT }
    expect(levelChangeStamp({ ...read, sameLevel: false }).at).toBe(READ_AT)
    expect(levelChangeStamp({ ...read, sameLevel: true }).at).toBe(UNKNOWN_CHANGE_TIME)
  })
})

it.each([
  [0, false],
  [1, false],
  [2, true],
  [THEN, true],
  [null, false],
  [undefined, false],
  [Number.NaN, false],
  ['1700000000000', false],
])('isKnownChangeTime(%s) is %s', (stamp, known) => {
  expect(isKnownChangeTime(stamp)).toBe(known)
})
