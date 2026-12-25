/** The widgets the hub works out, in a document (planning#765): bounds, access, and what changed. */
import { describe, expect, it } from 'vitest'
import {
  computedDevicesOf,
  type DashboardContent,
  DashboardContentSchema,
  devicesOfDashboard,
  newAutoWidgets,
  unreadableAutoWidgets,
} from '../schemas/dashboard.js'

type Config = Readonly<Record<string, unknown>>
interface Drawn {
  readonly id: string
  readonly widgetId: string
  readonly config: Config
  readonly devices?: readonly number[]
}

function documentOf(widgets: readonly Drawn[]): unknown {
  const items = widgets.map(({ id }, y) => ({ id, x: 0, y, w: 2, h: 1 }))
  return {
    title: 'My home',
    pages: [
      {
        id: 'pageaaaa',
        title: 'Home',
        sections: [
          {
            id: 'sectaaaa',
            title: '',
            widgets: widgets.map((w) => ({ source: 'core', devices: [], ...w })),
          },
        ],
        layouts: { phone: { sections: [{ id: 'sectaaaa', x: 0, y: 0, w: 4, widgets: items }] } },
      },
    ],
  }
}
const parse = (...widgets: readonly Drawn[]): DashboardContent =>
  DashboardContentSchema.parse(documentOf(widgets))

const LIST: Config = {
  title: 'On now',
  rule: { kind: 'light', test: 'active' },
  sort: 'room',
  limit: 10,
  empty: 'say',
}
const INPUT = { name: 'a', deviceId: 7, cap: 'power-meter', path: 'power' }
const SUM: Config = { op: 'sum', inputs: [INPUT, { ...INPUT, name: 'b', deviceId: 8 }] }
const list = (config: Config = LIST, id = 'widglist'): Drawn => ({
  id,
  widgetId: 'auto-list',
  config,
})
const sum = (config: Config = SUM, id = 'widgsumm'): Drawn => ({
  id,
  widgetId: 'computed-value',
  config,
  devices: [7],
})

describe('an automatic list or a computed value in a document', () => {
  it('is kept with everything it carries', () => {
    const futureRule = { kind: 'light', test: 'active', later: 1 }
    const content = parse(list({ ...LIST, rule: futureRule, future: true }), sum())
    const [first, second] = content.pages[0]?.sections[0]?.widgets ?? []
    expect(first?.config).toEqual({ ...LIST, rule: futureRule, future: true })
    expect(second?.config).toEqual(SUM)
  })

  it.each<[string, Drawn]>([
    ['a rule that is not one', list({ ...LIST, rule: { kind: 'unicorn', test: 'any' } })],
    ['51 rows', list({ ...LIST, limit: 51 })],
    ['an order nobody knows', list({ ...LIST, sort: 'sideways' })],
    ['lights by value', list({ ...LIST, sort: 'value' })],
    [
      'temperatures by when they changed',
      list({ ...LIST, rule: { kind: 'temperature', test: 'any' }, sort: 'changed' }),
    ],
    ['a sum of nothing', sum({ op: 'sum', inputs: [] })],
    ['a broken formula', sum({ ...SUM, op: 'formula', expr: 'a +' })],
  ])('is not saved with %s, and the widget is named', (_name, widget) => {
    const [problem, ...others] = unreadableAutoWidgets(null, parse(widget))
    expect(problem).toContain(`widget "${widget.id}"`)
    expect(others).toEqual([])
  })

  it('of a newer version is read, kept as it came, and may stay in what is saved', () => {
    const newer = [
      list({ ...LIST, rule: { kind: 'robot-mower', test: 'any' } }),
      sum({ ...SUM, op: 'spread' }),
    ]
    const stored = parse(...newer)
    expect(stored.pages[0]?.sections[0]?.widgets.map(({ config }) => config)).toEqual(
      newer.map(({ config }) => config),
    )
    // What it reads is still known: its devices are named and leave when they are removed.
    expect([...computedDevicesOf(stored)]).toEqual([7, 8])
    const [mower, spread] = newer
    const renamed = parse({ ...mower!, config: { ...mower!.config, title: 'Garden' } }, spread!)
    expect(unreadableAutoWidgets(stored, renamed)).toEqual([])
    const other = parse(list({ ...LIST, rule: { kind: 'robot-dog', test: 'any' } }), spread!)
    expect(unreadableAutoWidgets(stored, other)).toHaveLength(1)
  })

  it('that was right is not saved with a setting that is not', () => {
    expect(unreadableAutoWidgets(parse(list()), parse(list({ ...LIST, limit: 51 })))).toHaveLength(
      1,
    )
  })

  it('opens only what `devices` names, to look at', () => {
    const content = parse(list(), sum())
    expect([...devicesOfDashboard(content)]).toEqual([
      [7, { level: 'view', camera: false, chart: false }],
    ])
    expect([...computedDevicesOf(content)]).toEqual([7, 8])
  })

  it('still reads a document whose device is gone from `devices`', () => {
    expect(DashboardContentSchema.safeParse(documentOf([{ ...sum(), devices: [] }])).success).toBe(
      true,
    )
  })
})

describe('what only an administrator may save', () => {
  const stored = parse(list(), sum())

  it('is a rule or a value that was not there', () => {
    expect(newAutoWidgets(null, stored)).toEqual(['widglist', 'widgsumm'])
    const other = { ...LIST, rule: { kind: 'light', test: 'inactive' } }
    expect(newAutoWidgets(stored, parse(list(other), sum()))).toEqual(['widglist'])
    expect(newAutoWidgets(stored, parse(list(), sum({ ...SUM, op: 'mean' })))).toEqual(['widgsumm'])
  })

  it('is not the title, the order or the colours, nor a widget that only moved', () => {
    const drawn = parse(
      sum({ ...SUM, decimals: 1, thresholds: [{ from: 5, tone: 'warning' }] }, 'widgnew1'),
      list({ ...LIST, title: 'Lights', sort: 'name', limit: 3, empty: 'hide' }),
      list({ ...LIST, rule: { test: 'active', kind: 'light' } }, 'widgnew2'),
    )
    expect(newAutoWidgets(stored, drawn)).toEqual([])
  })
})
