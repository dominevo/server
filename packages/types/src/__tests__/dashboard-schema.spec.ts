import { describe, expect, it } from 'vitest'
import * as client from '../client.js'
import {
  DASHBOARD_BOUNDS,
  DASHBOARD_COLUMNS,
  DashboardContentSchema,
  type DashboardContent,
  type DashboardPage,
  type DashboardSection,
  type DashboardWidget,
  devicesOfDashboard,
  type GridItem,
  type PageLayout,
} from '../schemas/dashboard.js'

const numbered = (prefix: string, index: number): string =>
  `${prefix}${String(index).padStart(8, '0')}`

function widget(id: string, over: Partial<DashboardWidget> = {}): DashboardWidget {
  return { id, source: 'core', widgetId: 'device-tile', devices: [7], config: {}, ...over }
}

function section(id: string, widgets: DashboardWidget[]): DashboardSection {
  return { id, title: 'Kitchen', widgets }
}

/** One full-width phone column: every section and widget placed once, nothing overlapping. */
function stacked(sections: readonly DashboardSection[]): PageLayout {
  return {
    sections: sections.map((s, y) => ({
      id: s.id,
      x: 0,
      y,
      w: 4,
      widgets: s.widgets.map((w, row) => ({ id: w.id, x: 0, y: row, w: 2, h: 1 })),
    })),
  }
}

function page(id: string, sections: DashboardSection[]): DashboardPage {
  return { id, title: 'Home', sections, layouts: { phone: stacked(sections) } }
}

function content(...pages: DashboardPage[]): DashboardContent {
  return { title: 'My home', pages }
}

function withItem(item: GridItem): DashboardContent {
  const base = page('pageaaaa', [section('sectaaaa', [widget('widgaaaa')])])
  return content({
    ...base,
    layouts: { phone: { sections: [{ id: 'sectaaaa', x: 0, y: 0, w: 4, widgets: [item] }] } },
  })
}

function refusals(value: unknown): readonly string[] {
  const parsed = DashboardContentSchema.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}

const minimal = content(page('pageaaaa', [section('sectaaaa', [widget('widgaaaa')])]))

describe('DashboardContentSchema', () => {
  it('parses a minimal document unchanged, and a page with no section yet', () => {
    expect(DashboardContentSchema.parse(minimal)).toEqual(minimal)
    expect(refusals(content(page('pageaaaa', [])))).toEqual([])
  })

  it('carries the columns and bounds of the contract', () => {
    expect(DASHBOARD_COLUMNS).toEqual({ phone: 4, tablet: 8, desktop: 12 })
    expect(DASHBOARD_BOUNDS).toEqual({
      pages: 20,
      sectionsPerPage: 40,
      widgets: 300,
      chipsPerPage: 20,
      devicesPerWidget: 32,
      bytes: 256 * 1024,
      titleLength: 120,
      iconLength: 64,
      locationIdLength: 128,
      widgetIdLength: 128,
      itemRows: 200,
      gridRows: 10_000,
    })
  })

  it.each([
    [
      'two widgets',
      content(
        page('pageaaaa', [
          section('sectaaaa', [widget('sameaaaa')]),
          section('sectbbbb', [widget('sameaaaa')]),
        ]),
      ),
    ],
    ['a page and a widget', content(page('sameaaaa', [section('sectaaaa', [widget('sameaaaa')])]))],
    ['two pages', content(page('sameaaaa', []), page('sameaaaa', []))],
  ])('refuses one id used by %s', (_what, value) => {
    expect(refusals(value).join('\n')).toMatch(/"sameaaaa".*more than once in the dashboard/)
  })

  it.each(['short', 'UPPERCASE1', 'a'.repeat(25), 'with.dots'])('refuses the id %s', (id) => {
    expect(refusals(content(page(id, []))).join('\n')).toContain(`"${id}"`)
  })

  it.each([
    ['past the columns', { x: 3, y: 0, w: 2, h: 1 }],
    ['left of the grid', { x: -1, y: 0, w: 2, h: 1 }],
    ['between two rows', { x: 0, y: 0.5, w: 2, h: 1 }],
    ['with no height', { x: 0, y: 0, w: 2, h: 0 }],
  ])('refuses an item %s', (_what, rect) => {
    expect(refusals(withItem({ id: 'widgaaaa', ...rect })).join('\n')).toContain('"widgaaaa"')
  })

  it('judges a widget against the width of its section, and a section against the page', () => {
    const base = page('pageaaaa', [section('sectaaaa', [widget('widgaaaa')])])
    const at = (x: number, w: number): DashboardContent =>
      content({
        ...base,
        layouts: {
          desktop: {
            sections: [
              { id: 'sectaaaa', x, y: 0, w, widgets: [{ id: 'widgaaaa', x: 0, y: 0, w: 6, h: 1 }] },
            ],
          },
        },
      })
    expect(refusals(at(6, 6))).toEqual([])
    expect(refusals(at(0, 5)).join('\n')).toContain('"widgaaaa"')
    expect(refusals(at(7, 6)).join('\n')).toContain('"sectaaaa"')
  })

  it('refuses a grid item naming no widget of its section', () => {
    expect(refusals(withItem({ id: 'ghostaaa', x: 0, y: 0, w: 1, h: 1 }))).toEqual([
      expect.stringContaining('"ghostaaa"'),
      expect.stringContaining('"widgaaaa"'),
    ])
  })

  it('refuses a stored layout that misses or repeats a widget or a section', () => {
    const base = page('pageaaaa', [
      section('sectaaaa', [widget('widgaaaa'), widget('widgbbbb')]),
      section('sectbbbb', []),
    ])
    const [first, second] = stacked(base.sections).sections
    if (!first || !second) throw new Error('the fixture has two sections')
    const [item, other] = first.widgets
    if (!item || !other) throw new Error('the fixture has two widgets')
    const laid = (sections: PageLayout['sections']): string =>
      refusals(content({ ...base, layouts: { ...base.layouts, tablet: { sections } } })).join('\n')

    expect(laid([first, second])).toBe('')
    expect(laid([{ ...first, widgets: [item] }, second])).toMatch(/tablet.*"widgbbbb"/)
    expect(laid([{ ...first, widgets: [item, other, other] }, second])).toContain('"widgbbbb"')
    expect(laid([first])).toContain('"sectbbbb"')
    expect(laid([first, second, second])).toContain('"sectbbbb"')
    expect(laid([first, second, { ...second, id: 'ghostaaa' }])).toContain('"ghostaaa"')
  })

  it('refuses no page, and a page with no layout', () => {
    expect(refusals(content())).toEqual(['a dashboard needs at least one page'])
    expect(refusals(content({ ...page('pageaaaa', []), layouts: {} })).join('\n')).toContain(
      '"pageaaaa"',
    )
  })

  it('bounds pages, sections, widgets and devices, naming the first one too many', () => {
    const pages = (n: number): DashboardContent =>
      content(...Array.from({ length: n }, (_, i) => page(numbered('p', i), [])))
    const sections = (n: number): DashboardContent =>
      content(
        page(
          'pageaaaa',
          Array.from({ length: n }, (_, i) => section(numbered('s', i), [])),
        ),
      )
    const widgets = (n: number): DashboardContent =>
      content(
        page('pageaaaa', [
          section(
            'sectaaaa',
            Array.from({ length: n }, (_, i) => widget(numbered('w', i))),
          ),
        ]),
      )
    const devices = (n: number): DashboardContent =>
      content(
        page('pageaaaa', [
          section('sectaaaa', [
            widget('widgaaaa', { devices: Array.from({ length: n }, (_, i) => i) }),
          ]),
        ]),
      )

    for (const ok of [pages(20), sections(40), widgets(300), devices(32)]) {
      expect(refusals(ok)).toEqual([])
    }
    expect(refusals(pages(21)).join('\n')).toContain(`"${numbered('p', 20)}"`)
    expect(refusals(sections(41)).join('\n')).toContain(`"${numbered('s', 40)}"`)
    expect(refusals(widgets(301)).join('\n')).toContain(`"${numbered('w', 300)}"`)
    expect(refusals(devices(33)).join('\n')).toContain('"widgaaaa"')
  })

  it('counts widgets over every page', () => {
    const half = (p: string, s: string, w: string, n: number): DashboardPage =>
      page(p, [
        section(
          s,
          Array.from({ length: n }, (_, i) => widget(numbered(w, i))),
        ),
      ])
    const value = content(
      half('pageaaaa', 'sectaaaa', 'a', 200),
      half('pagebbbb', 'sectbbbb', 'b', 101),
    )
    expect(refusals(value).join('\n')).toContain(`"${numbered('b', 100)}"`)
  })

  it('bounds the serialized JSON in bytes, naming the heaviest page', () => {
    const noted = (note: string): DashboardContent =>
      content(
        page('pageaaaa', []),
        page('pagebbbb', [section('sectaaaa', [widget('widgaaaa', { config: { note } })])]),
      )
    const spare = DASHBOARD_BOUNDS.bytes - JSON.stringify(noted('')).length
    expect(refusals(noted('x'.repeat(spare)))).toEqual([])
    expect(refusals(noted('x'.repeat(spare + 1))).join('\n')).toContain('"pagebbbb"')
    // Two bytes each in UTF-8: under the bound in characters, over it in bytes.
    expect(refusals(noted('è'.repeat(spare - 10))).join('\n')).toContain('"pagebbbb"')
  })

  it('refuses a config JSON cannot carry instead of throwing', () => {
    const value = content(
      page('pageaaaa', [section('sectaaaa', [widget('widgaaaa', { config: { n: 1n } })])]),
    )
    expect(refusals(value).join('\n')).toContain('"widgaaaa"')
  })

  it('keeps a key it does not know at every level', () => {
    const later = { later: { kept: [1, null] } }
    const value = {
      ...later,
      title: 'My home',
      pages: [
        {
          ...later,
          id: 'pageaaaa',
          title: 'Home',
          sections: [
            {
              ...later,
              id: 'sectaaaa',
              title: '',
              widgets: [{ ...later, ...widget('widgaaaa', { config: later }) }],
            },
          ],
          layouts: {
            ...later,
            phone: {
              ...later,
              sections: [
                {
                  ...later,
                  id: 'sectaaaa',
                  x: 0,
                  y: 0,
                  w: 4,
                  widgets: [{ ...later, id: 'widgaaaa', x: 0, y: 0, w: 2, h: 1 }],
                },
              ],
            },
          },
        },
      ],
    }
    expect(DashboardContentSchema.parse(value)).toEqual(value)
  })

  it('refuses an unknown key JSON cannot carry, naming its page', () => {
    const later = { ...page('pageaaaa', []), later: 1n }
    const value = content(later)
    expect(refusals(value)).toEqual([expect.stringContaining('"pageaaaa"')])
  })

  const ofWidget = (over: Partial<DashboardWidget>): string =>
    refusals(content(page('pageaaaa', [section('sectaaaa', [widget('widgaaaa', over)])]))).join(
      '\n',
    )

  it('accepts a core widget it does not know, when its id is one', () => {
    expect(ofWidget({ widgetId: 'weather-map' })).toBe('')
    expect(ofWidget({ widgetId: `a${'b'.repeat(63)}` })).toBe('')
    for (const widgetId of ['', 'toString', '1st', 'a/b', `a${'b'.repeat(64)}`]) {
      expect(ofWidget({ widgetId })).toContain('"widgaaaa"')
    }
  })

  it('refuses an addon widget not named <addonId>/<stableId>', () => {
    expect(ofWidget({ source: 'addon', widgetId: 'some-addon/panel' })).toBe('')
    for (const widgetId of ['panel', '/panel', 'some-addon/', ' / ']) {
      expect(ofWidget({ source: 'addon', widgetId })).toContain('"widgaaaa"')
    }
  })

  it('refuses a device id that is negative, not whole or repeated', () => {
    expect(ofWidget({ devices: [0, 7] })).toBe('')
    for (const devices of [[1.5], [-1], [7, 8, 7]]) {
      expect(ofWidget({ devices })).toContain('"widgaaaa"')
    }
  })

  it('bounds every text, naming whose it is', () => {
    const texts = (over: Partial<DashboardSection>): string =>
      refusals(content(page('pageaaaa', [{ ...section('sectaaaa', []), ...over }]))).join('\n')
    expect(
      texts({ title: 'x'.repeat(120), icon: 'x'.repeat(64), locationId: 'x'.repeat(128) }),
    ).toBe('')
    expect(texts({ title: 'x'.repeat(121) })).toMatch(/"sectaaaa".*title/)
    expect(texts({ icon: 'x'.repeat(65) })).toMatch(/"sectaaaa".*icon/)
    expect(texts({ locationId: 'x'.repeat(129) })).toMatch(/"sectaaaa".*locationId/)

    const long = { title: 'x'.repeat(121), icon: 'x'.repeat(65) }
    expect(refusals(content({ ...page('pageaaaa', []), ...long }))).toEqual([
      expect.stringMatching(/"pageaaaa".*title/),
      expect.stringMatching(/"pageaaaa".*icon/),
    ])
    expect(refusals({ ...minimal, ...long })).toHaveLength(2)

    const addon = (length: number): string =>
      ofWidget({ source: 'addon', widgetId: 'a/'.padEnd(length, 'x') })
    expect(addon(128)).toBe('')
    expect(addon(129)).toContain('"widgaaaa"')
  })

  it('bounds the rows of an item and of a section', () => {
    const item = (y: number, h: number): string =>
      refusals(withItem({ id: 'widgaaaa', x: 0, y, w: 1, h })).join('\n')
    expect(item(9800, 200)).toBe('')
    expect(item(0, 201)).toContain('"widgaaaa"')
    expect(item(9801, 200)).toContain('"widgaaaa"')

    const at = (y: number): string =>
      refusals(
        content({
          ...page('pageaaaa', [section('sectaaaa', [])]),
          layouts: { phone: { sections: [{ id: 'sectaaaa', x: 0, y, w: 4, widgets: [] }] } },
        }),
      ).join('\n')
    expect(at(10_000)).toBe('')
    expect(at(10_001)).toContain('"sectaaaa"')
  })

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['a Date', new Date(0)],
    ['a function', () => 1],
  ])('refuses a config holding %s, at any depth', (_what, value) => {
    expect(ofWidget({ config: { value } })).toContain('"widgaaaa"')
    expect(ofWidget({ config: { list: [{ value }] } })).toContain('"widgaaaa"')
  })

  it('accepts a config of plain JSON, and refuses one that contains itself', () => {
    const shared = { a: [1, 'x', true, null, {}] }
    expect(ofWidget({ config: { one: shared, two: shared } })).toBe('')
    const loop: Record<string, unknown> = {}
    loop['self'] = loop
    // It has no end, so the size stops it before any widget is looked into.
    expect(ofWidget({ config: { loop } })).toContain('"pageaaaa"')
  })
})

describe('the client entry', () => {
  it('carries the dashboard document', () => {
    expect(client.DashboardContentSchema).toBe(DashboardContentSchema)
    expect(client.devicesOfDashboard).toBe(devicesOfDashboard)
    expect(client.DASHBOARD_COLUMNS).toBe(DASHBOARD_COLUMNS)
  })
})
