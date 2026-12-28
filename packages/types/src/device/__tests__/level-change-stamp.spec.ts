import { describe, expect, it } from 'vitest'
import { levelChangeStamp, UNKNOWN_CHANGE_TIME } from '../level-change-stamp.js'

const THEN = 1_700_000_000_000
const NOW = THEN + 3_600_000

describe('levelChangeStamp', () => {
  it.each([
    ['a value read again keeps its time', true, THEN, null, 'kept', THEN],
    ['so does one reported again', true, THEN, NOW, 'kept', THEN],
    ['an unknown time stays unknown', true, UNKNOWN_CHANGE_TIME, NOW, 'kept', UNKNOWN_CHANGE_TIME],
    ['a change with a time takes it', false, THEN, NOW, 'changed', NOW],
    ['a change nobody saw has none', false, THEN, null, 'unknown', UNKNOWN_CHANGE_TIME],
    ['a placeholder is no prior value', true, 0, null, 'unknown', UNKNOWN_CHANGE_TIME],
    ['nor is an absent one', true, undefined, NOW, 'changed', NOW],
    ['nor a null one', true, null, null, 'unknown', UNKNOWN_CHANGE_TIME],
  ] as const)('%s', (_name, sameLevel, priorChangedAt, changedAt, kind, at) => {
    expect(levelChangeStamp({ sameLevel, priorChangedAt, changedAt })).toEqual({ kind, at })
  })
})
