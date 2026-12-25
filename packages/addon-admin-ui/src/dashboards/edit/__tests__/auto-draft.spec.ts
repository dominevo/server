/** What one setting of an automatic list does to the others, and the size it starts at. */
import { readAutoList, type ResolvedWidget } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  draftRuleOf,
  fittingSize,
  KIND_ORDER,
  START_LIST,
  withKind,
  withOperator,
  withRule,
} from '../auto-draft'
import { KIND_ICONS } from '../../widgets/rule-texts'

const ROOMS = { mode: 'only' as const, ids: ['hall'] }

it('offers every kind there is, once', () => {
  expect([...KIND_ORDER].sort()).toEqual(Object.keys(KIND_ICONS).sort())
})

it('starts as a rule the hub takes, and stays one with every kind', () => {
  expect(readAutoList(START_LIST).ok).toBe(true)
  for (const kind of KIND_ORDER) {
    const rule = withKind({ kind: 'light', test: 'active', rooms: ROOMS }, kind)
    expect(rule.rooms).toEqual(ROOMS)
    expect(readAutoList(withRule(START_LIST, rule))).toMatchObject({ ok: true })
  }
})

it('gives up an order that means nothing for the new kind, and keeps one that does', () => {
  const byValue = { ...START_LIST, sort: 'value' }
  expect(withRule(byValue, { kind: 'battery', test: 'any' })['sort']).toBe('value')
  expect(withRule(byValue, { kind: 'light', test: 'active' })['sort']).toBe('room')
})

it('keeps the number when the comparison changes', () => {
  expect(withOperator({ operator: 'lt', value: 20 }, 'between')).toEqual({
    operator: 'between',
    value: [20, 20],
  })
  expect(withOperator({ operator: 'between', value: [5, 9] }, 'gt')).toEqual({
    operator: 'gt',
    value: 5,
  })
})

it('holds on to a rule that is not finished, and to nothing it does not know', () => {
  const noRoom = { kind: 'light', test: 'active', rooms: { mode: 'only', ids: [] } }
  const turned = { kind: 'battery', test: { operator: 'between', value: [9, 5] } }
  expect(draftRuleOf(noRoom)).toEqual(noRoom)
  expect(draftRuleOf(turned)).toEqual(turned)
  expect(draftRuleOf({ kind: 'weather', test: 'rain' })).toBeNull()
})

describe('the size it starts at', () => {
  const found = (count: number, matched = count, unread = 0): ResolvedWidget => ({
    kind: 'list',
    widgetId: 'w',
    rows: Array.from({ length: count }, (_, i) => ({ deviceId: i, room: null, value: null })),
    unit: '',
    decimals: null,
    matched,
    checked: 20,
    unread,
  })
  it.each([
    ['nothing found', found(0), 2],
    ['one row', found(1), 2],
    ['four rows', found(4), 3],
    ['four rows, more left out and some not read', found(4, 9, 1), 3],
    ['more than fits', found(20), 6],
  ])('%s', (_name, answer, h) => {
    expect(fittingSize(answer, 12)).toEqual({ w: 4, h })
  })
  it('is not wider than its section, and not guessed before the hub answered', () => {
    expect(fittingSize(found(1), 2)?.w).toBe(2)
    expect(fittingSize(null, 12)).toBeNull()
  })
})
