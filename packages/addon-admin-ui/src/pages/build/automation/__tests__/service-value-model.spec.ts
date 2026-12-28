import { SERVICE_OPERATORS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  isAskable,
  isWholeComparison,
  itemsFor,
  serviceOperators,
  type ServiceComparisonDraft,
  serviceTrouble,
  withService,
  withServiceArg,
  withServiceItem,
  withServiceOperator,
  withServiceValue,
} from '../service-value-model'
import { TIDES, valueOf } from './service-world'

const HIGH: ServiceComparisonDraft = {
  ref: { service: 'tides', item: 'cove', value: 'sea.level', args: { when: 'tomorrow' } },
  operator: 'gt',
  value: 3,
  unit: 'm',
}
const ALL = { services: [TIDES], complete: true }
const COVE = [{ id: 'cove', name: 'Blue cove', owner: 'house' }] as const

describe('a value that is picked', () => {
  it.each([
    ['sea.level', { operator: 'gt', value: 0, unit: 'm' }],
    ['boats', { operator: 'gt', value: 0 }],
    ['rising', { operator: 'eq', value: true }],
    ['moon', { operator: 'eq', value: 'new' }],
    ['note', { operator: 'eq', value: '' }],
  ])('%s starts from something it can say', (id, comparison) => {
    const picked = withServiceValue(HIGH, valueOf(id))
    expect(picked).toEqual({ ref: picked.ref, ...comparison })
    expect(picked.ref).toMatchObject({ service: 'tides', item: 'cove', value: id })
  })

  it('takes the first choice of what it asks, and nothing of the value before it', () => {
    expect(withServiceValue(HIGH, valueOf('sea.level')).ref.args).toEqual({ when: 'today' })
    expect(withServiceValue(HIGH, valueOf('moon')).ref).not.toHaveProperty('args')
  })
})

describe('the parts of the question', () => {
  it('another service starts over', () => {
    expect(withService('moons').ref).toEqual({ service: 'moons', value: '' })
  })

  it('no item is an absent key, and an emptied argument leaves no empty box', () => {
    expect(withServiceItem(HIGH, undefined).ref).not.toHaveProperty('item')
    expect(withServiceArg(HIGH, 'when', undefined).ref).not.toHaveProperty('args')
    expect(withServiceArg(HIGH, 'when', 'today').ref.args).toEqual({ when: 'today' })
  })

  it('can be asked only when every part the service wants is there', () => {
    expect(isAskable(HIGH, TIDES)).toBe(true)
    expect(isAskable(withServiceItem(HIGH, undefined), TIDES)).toBe(false)
    expect(isAskable(withServiceArg(HIGH, 'when', undefined), TIDES)).toBe(false)
  })
})

describe('the comparison', () => {
  it('offers what the kind of value takes, and the stored one even if it is another', () => {
    expect(serviceOperators(valueOf('moon'), 'eq')).toEqual(SERVICE_OPERATORS.enum)
    expect(serviceOperators(valueOf('rising'), 'gt')).toEqual(['eq', 'ne', 'gt'])
  })

  it('a list and back keeps the value, and an emptied list goes back to a value of its kind', () => {
    const level = valueOf('sea.level')
    const list = withServiceOperator(HIGH, 'in', level)
    expect(list).toEqual({ ref: HIGH.ref, operator: 'in', value: [3] })
    expect(withServiceOperator(list, 'lt', level).value).toBe(3)
    expect(withServiceOperator({ ...list, value: [] }, 'lt', level).value).toBe(0)
  })

  it('is whole with a value and something to compare it to', () => {
    expect(isWholeComparison(HIGH)).toBe(true)
    expect(isWholeComparison(withService('tides'))).toBe(false)
    expect(isWholeComparison({ ...HIGH, operator: 'in', value: [] })).toBe(false)
  })
})

describe('what cannot be shown says why', () => {
  it.each([
    ['not asked yet', HIGH, undefined, undefined, null],
    ['the question failed', HIGH, null, undefined, 'catalog-failed'],
    ['no service at all', withService(''), { services: [], complete: true }, undefined, 'none'],
    [
      'none answered, and some are silent',
      withService(''),
      { services: [], complete: false },
      undefined,
      'service-silent',
    ],
    ['the service is silent', HIGH, { services: [], complete: false }, undefined, 'service-silent'],
    ['the service is gone', HIGH, { services: [], complete: true }, undefined, 'service-gone'],
    ['another value', { ...HIGH, ref: { ...HIGH.ref, value: 'x' } }, ALL, COVE, 'value-gone'],
    [
      'an argument it never took',
      { ...HIGH, ref: { ...HIGH.ref, args: { until: 'today' } } },
      ALL,
      COVE,
      'args-gone',
    ],
    ['the items are being asked', HIGH, ALL, undefined, null],
    ['the items are not known', HIGH, ALL, null, 'items-failed'],
    ['the item is not there', HIGH, ALL, [], 'item-gone'],
    ['nothing to choose from', withServiceItem(HIGH, undefined), ALL, [], 'items-none'],
    ['all well', HIGH, ALL, COVE, null],
  ] as const)('%s', (_what, draft, catalog, items, trouble) => {
    expect(serviceTrouble(draft, catalog, items)).toBe(trouble)
  })
})

it('the house reads its own items, and "not known" stays not known', () => {
  const items = [...COVE, { id: 'pier', name: null, owner: 'mine' as const }]
  expect(itemsFor({ items }, 'house')).toEqual(COVE)
  expect(itemsFor({ items }, 'me')).toEqual(items)
  expect(itemsFor({ items: null, reason: 'read-failed' }, 'house')).toBeNull()
})
