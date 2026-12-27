/** What the hub knows to be wrong is refused at save; what it could not ask is not called absent. */
import { describe, expect, it } from 'vitest'
import type { ServiceItemsAnswer } from '../../capabilities/services.cap.js'
import { checkServiceComparisons, type ServiceCheckDoor, type ServiceComparison } from '../check.js'
import type { ServiceDeclaration } from '../declaration.js'
import { describeService } from '../describe.js'
import { FAKE_SERVICE } from './fake-service.js'

const BEACH = { id: 'north', name: 'North', owner: 'house' } as const

function door(
  over: {
    service?: Partial<ServiceDeclaration>
    complete?: boolean
    items?: ServiceItemsAnswer
  } = {},
): ServiceCheckDoor {
  return {
    describe: async () => ({
      services: [describeService({ ...FAKE_SERVICE, ...over.service })],
      complete: over.complete ?? true,
    }),
    listItems: async () => over.items ?? { items: [BEACH] },
  }
}
const level = (over: Partial<ServiceComparison> = {}): ServiceComparison => ({
  ref: { service: 'tides', item: 'north', value: 'now.level' },
  operator: 'gt',
  value: 2,
  ...over,
})
const of = (value: string, over: Partial<ServiceComparison>, args?: Record<string, string>) =>
  level({ ref: { service: 'tides', item: 'north', value, ...(args ? { args } : {}) }, ...over })

describe('checkServiceComparisons', () => {
  it.each<[string, ServiceComparison]>([
    ['a number', level()],
    ['a choice', of('phase', { operator: 'in', value: ['spring', 'neap'] })],
    ['a yes or no', of('rising', { operator: 'eq', value: true })],
    ['a text', of('note', { operator: 'contains', value: 'storm' })],
    ['a value with its argument', of('day.count', { value: 1 }, { day: 'tomorrow' })],
  ])('accepts %s', async (_name, comparison) => {
    expect(await checkServiceComparisons([comparison], door())).toEqual({ status: 'ok' })
  })

  it.each<[string, ServiceComparison, RegExp]>([
    ['a service that is not there', level({ ref: { service: 'x', value: 'y' } }), /no service "x"/],
    ['a value that is not there', of('tomorrow', {}), /no value "tomorrow"/],
    ['a missing argument', of('day.count', {}), /arguments/],
    ['an argument not offered', of('day.count', {}, { day: 'monday' }), /arguments/],
    ['no item', level({ ref: { service: 'tides', value: 'now.level' } }), /choose which Beach/],
    [
      'an item that is not of the house',
      level({ ref: { service: 'tides', item: 'mine', value: 'now.level' } }),
      /not there any more, or cannot be used here/,
    ],
    ['a number compared as a text', level({ value: '2' }), /is a number/],
    ['a choice never given', of('phase', { operator: 'eq', value: 'full' }), /never "full"/],
    ['a yes or no above another', of('rising', { value: true }), /cannot be compared with "gt"/],
    ['a list outside "in"', level({ value: [1, 2] }), /only "in"/],
    ['a unit that was not converted', level({ value: { value: 2, unit: 'ft' } }), /not converted/],
  ])('refuses %s', async (_name, comparison, problem) => {
    const checked = await checkServiceComparisons([level(), comparison], door())
    expect(checked).toEqual({ status: 'refused', problem: expect.stringMatching(problem) })
  })

  it('a service without items takes none, and one that offers all of them needs none', async () => {
    const item = { noun: 'Beach', owners: ['house' as const], all: true as const }
    const together = level({ ref: { service: 'tides', value: 'now.level' } })
    expect((await checkServiceComparisons([together], door({ service: { item } }))).status).toBe(
      'ok',
    )
    const none = door({ service: { item: undefined } })
    expect((await checkServiceComparisons([together], none)).status).toBe('ok')
    expect((await checkServiceComparisons([level()], none)).status).toBe('refused')
  })

  it('what could not be asked is not checked, never refused', async () => {
    const gone = level({ ref: { service: 'x', value: 'y' } })
    const cases: [ServiceComparison, ServiceCheckDoor][] = [
      [gone, door({ complete: false })],
      [level(), door({ items: { items: null, reason: 'read-failed' } })],
      [level(), { ...door(), listItems: () => Promise.reject(new Error('busy')) }],
      [level(), { ...door(), describe: () => Promise.reject(new Error('busy')) }],
    ]
    for (const [comparison, asked] of cases) {
      expect((await checkServiceComparisons([comparison], asked)).status).toBe('unchecked')
    }
  })

  it('asks nothing when there is nothing to check', async () => {
    const silent: ServiceCheckDoor = {
      describe: () => Promise.reject(new Error('asked')),
      listItems: () => Promise.reject(new Error('asked')),
    }
    expect(await checkServiceComparisons([], silent)).toEqual({ status: 'ok' })
  })
})
