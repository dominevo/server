/** What every widget may carry beside its own settings (planning#765): look, tap and visibility. */
import { describe, expect, it } from 'vitest'
import type { AutomationWhen } from '../automation/when.js'
import * as client from '../client.js'
import {
  DASHBOARD_WIDGET_BOUNDS,
  DASHBOARD_WIDGET_STYLES,
  widgetConditionProblem,
  widgetStyleOf,
} from '../schemas/dashboard-widget-options.js'
import {
  conditionDevicesOf,
  CORE_WIDGET_ACCESS,
  type DashboardContent,
  DashboardContentSchema,
  devicesOfDashboard,
} from '../schemas/dashboard.js'

const GATE = 41

const gateOpen: AutomationWhen = {
  kind: 'device-is',
  deviceId: GATE,
  cap: 'lock-control',
  fieldPath: 'state',
  operator: 'eq',
  value: 'unlocked',
}

/** A document of two pages with one widget on the first, carrying `over`. */
function docWith(over: Readonly<Record<string, unknown>>): unknown {
  const page = (id: string, widgets: readonly unknown[]) => ({
    id,
    title: 'Home',
    sections: [{ id: `sect${id}`, title: '', widgets }],
    layouts: {
      phone: {
        sections: [
          {
            id: `sect${id}`,
            x: 0,
            y: 0,
            w: 4,
            widgets: widgets.map(() => ({ id: 'widgaaaa', x: 0, y: 0, w: 2, h: 1 })),
          },
        ],
      },
    },
  })
  const widget = {
    id: 'widgaaaa',
    source: 'core',
    widgetId: 'device-tile',
    devices: [7],
    config: {},
    ...over,
  }
  return { title: 'My home', pages: [page('pageaaaa', [widget]), page('pagebbbb', [])] }
}

function refusals(over: Readonly<Record<string, unknown>>): readonly string[] {
  const parsed = DashboardContentSchema.safeParse(docWith(over))
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}

function parsed(over: Readonly<Record<string, unknown>>): DashboardContent {
  return DashboardContentSchema.parse(docWith(over))
}

describe('the options of a widget', () => {
  it('are kept as they came, with the keys this version does not know', () => {
    const value = docWith({
      look: { title: 'hidden', icon: 'lamp', accent: 'info', later: 1 },
      tap: { kind: 'page', pageId: 'pagebbbb', later: 1 },
      visible: {
        screens: ['phone', 'desktop'],
        people: { mode: 'except', userIds: ['ann'], later: 1 },
        when: { kind: 'all', children: [{ ...gateOpen, later: 1 }], later: 1 },
        later: 1,
      },
    })
    expect(DashboardContentSchema.parse(value)).toEqual(value)
  })

  it('may all be absent or empty', () => {
    expect(refusals({})).toEqual([])
    expect(refusals({ look: {}, visible: {} })).toEqual([])
  })

  it('refuse a look nobody can draw', () => {
    expect(refusals({ look: { accent: 'danger' } })).toHaveLength(1)
    expect(refusals({ look: { title: 'small' } })).toHaveLength(1)
    expect(refusals({ look: { icon: 'i'.repeat(65) } })).toEqual([
      'widget "widgaaaa" has an icon over 64 characters',
    ])
  })

  it('take a style by its name, and keep one this version does not know', () => {
    for (const style of DASHBOARD_WIDGET_STYLES) {
      const [widget] = parsed({ look: { style } }).pages[0]!.sections[0]!.widgets
      expect(widgetStyleOf(widget!.look)).toBe(style)
    }
    const [later] = parsed({ look: { style: 'hologram' } }).pages[0]!.sections[0]!.widgets
    expect(later!.look).toEqual({ style: 'hologram' })
    expect(widgetStyleOf(later!.look)).toBeNull()
    expect(widgetStyleOf(undefined)).toBeNull()
  })

  it('refuse a style that is no short text', () => {
    expect(refusals({ look: { style: 's'.repeat(DASHBOARD_WIDGET_BOUNDS.styleLength) } })).toEqual(
      [],
    )
    expect(refusals({ look: { style: 's'.repeat(33) } })).toEqual([
      'widget "widgaaaa" has a style over 32 characters',
    ])
    expect(refusals({ look: { style: 2 } })).toHaveLength(1)
  })

  it('open only a page of the same dashboard', () => {
    for (const tap of [
      { kind: 'none' },
      { kind: 'device' },
      { kind: 'page', pageId: 'pagebbbb' },
    ]) {
      expect(refusals({ tap })).toEqual([])
    }
    expect(refusals({ tap: { kind: 'page', pageId: 'pagecccc' } })).toEqual([
      'widget "widgaaaa" opens page "pagecccc", which is not in the dashboard',
    ])
    expect(refusals({ tap: { kind: 'url', url: 'https://example.com' } })).toHaveLength(1)
  })
})

describe('when a widget is shown', () => {
  it('needs a screen, and a person when it is only for some', () => {
    expect(refusals({ visible: { screens: [] } })).toEqual([
      'widget "widgaaaa" is shown on no screen',
    ])
    expect(refusals({ visible: { people: { mode: 'only', userIds: [] } } })).toEqual([
      'widget "widgaaaa" is shown to nobody',
    ])
    expect(refusals({ visible: { people: { mode: 'except', userIds: [] } } })).toEqual([])
  })

  it('bounds the list of people', () => {
    const people = (count: number) => ({
      visible: {
        people: { mode: 'only', userIds: Array.from({ length: count }, (_, i) => `u${i}`) },
      },
    })
    expect(refusals(people(DASHBOARD_WIDGET_BOUNDS.people))).toEqual([])
    expect(refusals(people(DASHBOARD_WIDGET_BOUNDS.people + 1))).toEqual([
      'widget "widgaaaa" names over 100 people',
    ])
    expect(
      refusals({ visible: { people: { mode: 'only', userIds: ['u'.repeat(129)] } } }),
    ).toHaveLength(1)
  })

  it('takes how things are now: a value, a fault, an object, the time', () => {
    const leaves: readonly AutomationWhen[] = [
      gateOpen,
      { kind: 'device-fault-is', deviceId: GATE, codes: [] },
      { kind: 'stationary-present', deviceId: GATE },
      { kind: 'time-is', days: ['mon'] },
      { kind: 'not', child: { kind: 'any', children: [gateOpen] } },
    ]
    for (const when of leaves) expect(widgetConditionProblem(when)).toBeNull()
  })

  it.each([
    ['an event', { kind: 'manual' }],
    ['the trigger of a run', { kind: 'triggered-by', leafIds: ['a'] }],
    ['an expression', { kind: 'expression', expr: 'true', bindings: {} }],
  ] as const)('refuses %s', (_name, when) => {
    expect(widgetConditionProblem(when)).toMatch(/cannot be used for a widget/)
    expect(refusals({ visible: { when } })).toHaveLength(1)
  })

  it('refuses a duration: nobody watches how long a state has held', () => {
    const when = { ...gateOpen, for: { ms: 60_000, mode: 'held' } }
    expect(widgetConditionProblem(when)).toMatch(/how long/)
  })

  it('refuses a number that still waits for its unit', () => {
    const when = { ...gateOpen, value: { value: 20, unit: '°C' } }
    expect(widgetConditionProblem(when)).toMatch(/unit/)
  })

  it('refuses what is no condition, and one that is too deep', () => {
    expect(widgetConditionProblem(null)).not.toBeNull()
    expect(widgetConditionProblem({ kind: 'all', children: [] })).toMatch(/group is empty/)
    const nest = (when: AutomationWhen, times: number): AutomationWhen =>
      Array.from({ length: times }).reduce<AutomationWhen>(
        (child) => ({ kind: 'not', child }),
        when,
      )
    expect(widgetConditionProblem(nest(gateOpen, 3))).toBeNull()
    expect(widgetConditionProblem(nest(gateOpen, 4))).toMatch(/levels deep/)
    expect(widgetConditionProblem(nest(gateOpen, 50_000))).toMatch(/levels deep/)
    const wide = { kind: 'any', children: Array.from({ length: 5_000 }, () => gateOpen) }
    expect(widgetConditionProblem(wide)).toMatch(/over 32 rows/)
  })
})

describe('the devices of a condition', () => {
  it('open nothing: only the devices of a widget give access', () => {
    const content = parsed({ visible: { when: gateOpen } })
    expect([...devicesOfDashboard(content).keys()]).toEqual([7])
  })

  it('are listed once, over every widget', () => {
    const when: AutomationWhen = {
      kind: 'all',
      children: [
        gateOpen,
        { kind: 'device-fault-is', deviceId: 42, codes: [] },
        { kind: 'not', child: { kind: 'stationary-present', deviceId: GATE } },
        { kind: 'time-is', days: ['mon'] },
      ],
    }
    expect([...conditionDevicesOf(parsed({ visible: { when } }))]).toEqual([GATE, 42])
    expect([...conditionDevicesOf(parsed({}))]).toEqual([])
  })
})

describe('the widgets this version draws', () => {
  it('open the most on a device card and nothing more on the others', () => {
    expect(CORE_WIDGET_ACCESS).toMatchObject({
      'device-card': 'command',
      'camera-events': 'view',
      agenda: 'view',
      clock: 'view',
      note: 'view',
    })
    const events = parsed({ widgetId: 'camera-events' })
    expect(devicesOfDashboard(events).get(7)).toEqual({
      level: 'view',
      camera: false,
      chart: false,
    })
  })
})

it('the page reaches the same rule as the hub', () => {
  expect(client.widgetConditionProblem).toBe(widgetConditionProblem)
})
