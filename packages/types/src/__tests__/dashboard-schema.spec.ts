import { describe, expect, it } from 'vitest'
import * as client from '../client.js'
import {
  CORE_WIDGET_ACCESS,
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
      devicesPerWidget: 32,
      bytes: 256 * 1024,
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

  it('refuses a core widget it does not know, and a device id that is not whole', () => {
    const of = (over: Partial<DashboardWidget>): string =>
      refusals(content(page('pageaaaa', [section('sectaaaa', [widget('widgaaaa', over)])]))).join(
        '\n',
      )
    expect(of({ widgetId: 'toString' })).toMatch(/"widgaaaa".*"toString"/)
    expect(of({ source: 'addon', widgetId: 'some-addon/panel' })).toBe('')
    expect(of({ devices: [1.5] })).toContain('"widgaaaa"')
  })
})

describe('devicesOfDashboard', () => {
  const using = (...widgets: DashboardWidget[]): DashboardContent =>
    content(page('pageaaaa', [section('sectaaaa', widgets)]))

  it('gives a device in a camera and in a tile the higher level and the camera mark', () => {
    const camera = widget('widgaaaa', { widgetId: 'camera' })
    const tile = widget('widgbbbb')
    const expected = new Map([[7, { level: 'command', camera: true, chart: false }]])
    expect(devicesOfDashboard(using(camera, tile))).toEqual(expected)
    expect(devicesOfDashboard(using(tile, camera))).toEqual(expected)
  })

  it('joins the uses of a device over pages', () => {
    const value = content(
      page('pageaaaa', [section('sectaaaa', [widget('widgaaaa', { widgetId: 'camera' })])]),
      page('pagebbbb', [section('sectbbbb', [widget('widgbbbb', { widgetId: 'sensor-chart' })])]),
    )
    expect(devicesOfDashboard(value).get(7)).toEqual({ level: 'view', camera: true, chart: true })
  })

  it.each(['addon', 'system'] as const)('gives view only to a widget from %s', (source) => {
    const value = using(
      widget('widgaaaa', { source, widgetId: 'device-tile' }),
      widget('widgbbbb', { source, widgetId: 'camera', devices: [8] }),
    )
    const view = { level: 'view', camera: false, chart: false }
    expect(devicesOfDashboard(value)).toEqual(
      new Map([
        [7, view],
        [8, view],
      ]),
    )
  })

  it('holds the access table of the contract', () => {
    expect(CORE_WIDGET_ACCESS).toEqual({
      'device-tile': 'command',
      'scene-button': 'command',
      'media-player': 'command',
      camera: 'view',
      'sensor-chart': 'view',
    })
  })
})

describe('the client entry', () => {
  it('carries the dashboard document', () => {
    expect(client.DashboardContentSchema).toBe(DashboardContentSchema)
    expect(client.devicesOfDashboard).toBe(devicesOfDashboard)
    expect(client.DASHBOARD_COLUMNS).toBe(DASHBOARD_COLUMNS)
  })
})
