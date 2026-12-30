import type { AutomationWhen } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { at, LAMP, pos } from '../../__fixtures__/documents'
import { devicesRead, hasRule, hiddenBecause, type Looker, shownLayout } from '../visibility'

const WHEN: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }
const by = (visible: DashboardWidget['visible']): DashboardWidget => ({ ...LAMP, visible })
const looker = (over: Partial<Looker> = {}): Looker => ({
  breakpoint: 'phone',
  callerId: 'alice',
  verdictOf: () => 'shown',
  isEmpty: () => false,
  ...over,
})

describe('why a widget is hidden', () => {
  it.each<readonly [string, DashboardWidget['visible'], Partial<Looker>, string | null]>([
    ['it has no rule', undefined, {}, null],
    ['this screen is one of its own', { screens: ['phone'] }, {}, null],
    ['this screen is not', { screens: ['desktop'] }, {}, 'screen'],
    ['it is for this person', { people: { mode: 'only', userIds: ['alice'] } }, {}, null],
    ['it is for others', { people: { mode: 'only', userIds: ['bob'] } }, {}, 'people'],
    ['it is for all but others', { people: { mode: 'except', userIds: ['bob'] } }, {}, null],
    ['it is for all but them', { people: { mode: 'except', userIds: ['alice'] } }, {}, 'people'],
    [
      'nobody can tell who is looking, and it is for one',
      { people: { mode: 'only', userIds: ['alice'] } },
      { callerId: undefined },
      'people',
    ],
    [
      'nobody can tell who is looking, and it is for all but one',
      { people: { mode: 'except', userIds: ['bob'] } },
      { callerId: undefined },
      'people',
    ],
    ['its condition is true', { when: WHEN }, {}, null],
    ['its condition is not', { when: WHEN }, { verdictOf: () => 'hidden' }, 'condition'],
    ['nobody can tell', { when: WHEN }, { verdictOf: () => 'unknown' }, null],
    ['the hub did not answer yet', { when: WHEN }, { verdictOf: () => undefined }, null],
    [
      'all must be true',
      { screens: ['phone'], when: WHEN },
      { verdictOf: () => 'hidden' },
      'condition',
    ],
  ])('%s', (_when, visible, over, because) => {
    expect(hiddenBecause(by(visible), looker(over))).toBe(because)
  })

  it('hides an empty list only when it was asked to, after every other reason', () => {
    const list = (empty: string, visible?: DashboardWidget['visible']): DashboardWidget => ({
      ...LAMP,
      source: 'core',
      widgetId: 'auto-list',
      devices: [],
      config: { empty },
      visible,
    })
    const empty = looker({ isEmpty: () => true })
    expect(hiddenBecause(list('hide'), empty)).toBe('empty')
    expect(hiddenBecause(list('hide'), looker())).toBeNull()
    expect(hiddenBecause(list('say'), empty)).toBeNull()
    expect(hiddenBecause({ ...LAMP, config: { empty: 'hide' } }, empty)).toBeNull()
    expect(hiddenBecause(list('hide', { screens: ['desktop'] }), empty)).toBe('screen')
  })

  it('a rule of a newer version alone is no rule here', () => {
    const newer = { ...{ weather: 'rain' }, screens: undefined }
    expect(hasRule(by(newer))).toBe(false)
    expect(hasRule(by({ ...newer, screens: ['phone'] }))).toBe(true)
  })
})

it('names the devices of the conditions it can read', () => {
  const unread: AutomationWhen = {
    kind: 'device-is',
    deviceId: 9,
    cap: 'switch',
    fieldPath: 'on',
    operator: 'eq',
    value: true,
    for: { mode: 'held', ms: 1000 },
  }
  const conditions = [
    { widgetId: 'one', when: WHEN },
    { widgetId: 'two', when: unread },
  ]
  expect([...devicesRead(conditions)]).toEqual([101])
})

describe('the page without what is hidden', () => {
  const layout = {
    sections: [
      pos(
        'kitchen1',
        0,
        0,
        4,
        at('oven', 0, 0, 2, 1),
        at('fan', 2, 0, 2, 1),
        at('chart', 0, 1, 4, 2),
        // Row 3 is a gap somebody left.
        at('lamp', 0, 4, 4, 1),
      ),
      pos('hallway1', 0, 5, 4, at('door', 0, 0, 4, 1)),
      pos('empty001', 0, 6, 4),
    ],
  }
  const shown = (...hidden: readonly string[]) => shownLayout(layout, new Set(hidden), 4).sections
  const rowOf = (id: string, sections: ReturnType<typeof shown>) =>
    sections.flatMap(({ widgets }) => widgets).find((one) => one.id === id)?.y

  it('is the very same one when nothing is', () => {
    expect(shownLayout(layout, new Set(), 4)).toBe(layout)
  })

  it('closes a row left empty, not one with another widget in it nor a gap left on purpose', () => {
    expect(rowOf('chart', shown('oven'))).toBe(1)
    expect(rowOf('chart', shown('oven', 'fan'))).toBe(0)
    expect(rowOf('lamp', shown('chart'))).toBe(2)
  })

  it('leaves out a section that lost everything, and keeps one that never had any', () => {
    const sections = shown('door')
    expect(sections.map(({ id }) => id)).toEqual(['kitchen1', 'empty001'])
    expect(sections[1]?.y).toBe(5)
  })
})
