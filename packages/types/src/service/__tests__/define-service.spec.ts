import { describe, expect, it } from 'vitest'
import { defineService, type ServiceDeclaration } from '../declaration.js'
import { describeService, ServiceDescriptorSchema } from '../describe.js'
import { FAKE_SERVICE } from './fake-service.js'

const [LEVEL] = FAKE_SERVICE.values
const [MARK] = FAKE_SERVICE.actions ?? []
if (LEVEL === undefined || MARK === undefined) throw new Error('the fake service changed')

const DAY = { key: 'day', label: 'Day', offer: { kind: 'text' as const } }

function withValue(value: ServiceDeclaration['values'][number]): ServiceDeclaration {
  return { ...FAKE_SERVICE, values: [value] }
}

describe('defineService', () => {
  it('takes a service with one of everything', () => {
    expect(defineService(FAKE_SERVICE)).toEqual(FAKE_SERVICE)
  })

  it('refuses a number that does not say its quantity', () => {
    const value = { id: 'level', kind: 'number' as const, label: 'Level', icon: 'waves' as const }
    // @ts-expect-error a number without a quantity is refused by the compiler too
    expect(() => defineService(withValue(value))).toThrow(/values\.0\.quantity/)
  })

  it('refuses the quantity `device`: there is no device to ask', () => {
    const value = { id: 'x', kind: 'number' as const, label: 'X', icon: 'waves' as const }
    expect(() =>
      // @ts-expect-error the compiler refuses it too
      defineService(withValue({ ...value, quantity: 'device' })),
    ).toThrow(/names its quantity itself/)
  })

  it('refuses an icon that is not in the catalog', () => {
    // @ts-expect-error not an icon
    expect(() => defineService({ ...FAKE_SERVICE, icon: 'no-such-icon' })).toThrow(
      /icon: Not an icon of the catalog/,
    )
  })

  it.each<[string, ServiceDeclaration]>([
    ['values', { ...FAKE_SERVICE, values: [LEVEL, LEVEL] }],
    ['actions', { ...FAKE_SERVICE, actions: [MARK, MARK] }],
    ['values.0.args', withValue({ ...LEVEL, args: [DAY, DAY] })],
    [
      'values.0.values',
      withValue({
        id: 'phase',
        kind: 'enum',
        label: 'Phase',
        icon: 'moon',
        values: [
          { value: 'a', label: 'A' },
          { value: 'a', label: 'B' },
        ],
      }),
    ],
    [
      'lists.0.columns',
      {
        ...FAKE_SERVICE,
        lists: [
          {
            id: 'next',
            label: 'Next',
            key: 'id',
            max: 5,
            columns: [
              { id: 'at', kind: 'time', label: 'At' },
              { id: 'at', kind: 'text', label: 'At' },
            ],
          },
        ],
      },
    ],
  ])('refuses an id declared twice in %s', (path, service) => {
    expect(() => defineService(service)).toThrow(new RegExp(`${path}: ".+" is declared twice`))
  })

  it('refuses a placeholder that stands for nothing', () => {
    const phrase = 'Mark {depth} at {item}'
    expect(() => defineService({ ...FAKE_SERVICE, actions: [{ ...MARK, phrase }] })).toThrow(
      /actions\.0\.phrase: \{depth\} stands for nothing/,
    )
  })

  it('an action is for administrators only or for a feature, not both', () => {
    const both = { ...MARK, adminOnly: true as const, feature: 'beach.mark' }
    expect(() => defineService({ ...FAKE_SERVICE, actions: [both] })).toThrow(
      /actions\.0: "mark" is for administrators only or for a feature, not both/,
    )
  })

  it('refuses {item} in a service that has no items', () => {
    const { item: _item, ...single } = FAKE_SERVICE
    expect(() => defineService(single)).toThrow(/\{item\} stands for nothing/)
  })

  it('refuses more than two parameters on a value', () => {
    const args = ['a', 'b', 'c'].map((key) => ({ ...DAY, key }))
    expect(() => defineService(withValue({ ...LEVEL, args }))).toThrow(/values\.0\.args/)
  })
})

describe('describeService', () => {
  const descriptor = describeService(FAKE_SERVICE)

  it('is what the door promises its readers', () => {
    expect(ServiceDescriptorSchema.parse(descriptor)).toEqual(descriptor)
  })

  it('says the base unit of a number, and none for a bare count', () => {
    const units = Object.fromEntries(descriptor.values.map(({ id, unit }) => [id, unit]))
    expect(units).toMatchObject({ 'now.level': 'm', 'day.count': null, rising: null })
  })

  it('a value is measured unless it says forecast', () => {
    const natures = descriptor.values.map(({ id, nature }) => [id, nature])
    expect(natures.slice(0, 2)).toEqual([
      ['now.level', 'measured'],
      ['day.count', 'forecast'],
    ])
  })

  it('an action says whether the house’s items are for administrators, not which feature it needs', () => {
    const actions = [
      MARK,
      { ...MARK, id: 'free', feature: 'beach.mark' },
      { ...MARK, id: 'reset', adminOnly: true as const },
    ]
    const shown = describeService({ ...FAKE_SERVICE, actions }).actions
    expect(shown.map(({ id, houseAdminOnly }) => [id, houseAdminOnly])).toEqual([
      ['mark', true],
      ['free', false],
      ['reset', true],
    ])
    for (const action of shown) {
      expect(action).not.toHaveProperty('feature')
      expect(action).not.toHaveProperty('adminOnly')
    }
    expect(
      describeService({ ...FAKE_SERVICE, actions }, ({ id }) => id === 'free').actions,
    ).toHaveLength(1)
  })

  it('does not hand on the feature nor who may own an item', () => {
    expect(descriptor).not.toHaveProperty('feature')
    expect(descriptor).not.toHaveProperty('item')
    expect(descriptor.itemNoun).toBe('Beach')
  })
})
