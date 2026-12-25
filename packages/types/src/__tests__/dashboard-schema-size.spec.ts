import { describe, expect, it, vi } from 'vitest'
import {
  DASHBOARD_BOUNDS,
  DashboardContentSchema,
  DashboardWidgetSchema,
} from '../schemas/dashboard.js'
import { jsonWeightUpTo } from '../schemas/json-carried.js'

/**
 * What a caller sends is measured before it is walked (planning#765): the work a document costs is
 * bounded by the size limit, whatever arrives. Counted, not timed: `touched` is how many entries of
 * the big value were read.
 */
const HUGE = 300_000

function counted<T>(size: number, entry: (index: number) => T) {
  let touched = 0
  const list = new Proxy(
    Array.from({ length: size }, (_, i) => entry(i)),
    {
      get: (target, key, receiver) => {
        if (typeof key === 'string' && /^\d+$/.test(key)) touched += 1
        return Reflect.get(target, key, receiver)
      },
    },
  )
  return { list, touched: () => touched }
}

const widget = (over: object = {}): object => ({
  id: 'widgaaaa',
  source: 'core',
  widgetId: 'device-tile',
  devices: [7],
  config: {},
  ...over,
})

const documentOf = (
  over: object = {},
  widgets: unknown = [widget()],
  sections?: unknown,
): object => ({
  title: 'Mine',
  pages: [
    {
      id: 'pageaaaa',
      title: 'Home',
      sections: [{ id: 'sectaaaa', title: 'Room', widgets }],
      layouts: {
        phone: {
          sections: sections ?? [
            {
              id: 'sectaaaa',
              x: 0,
              y: 0,
              w: 4,
              widgets: [{ id: 'widgaaaa', x: 0, y: 0, w: 1, h: 1 }],
            },
          ],
        },
      },
    },
  ],
  ...over,
})

function refusals(value: unknown): readonly string[] {
  const parsed = DashboardContentSchema.safeParse(value)
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)
}

describe('a dashboard document over the size limit', () => {
  it.each<[string, (big: unknown) => object, (i: number) => unknown]>([
    ['devices of a widget', (big) => documentOf({}, [widget({ devices: big })]), (i) => i],
    ['widgets', (big) => documentOf({}, big), () => widget()],
    ['positions', (big) => documentOf({}, [widget()], big), () => ({})],
    ['pages', (big) => documentOf({ pages: big }), () => ({})],
    ['an unknown key', (big) => documentOf({ later: big }), () => null],
    ['a config', (big) => documentOf({}, [widget({ config: { big } })]), () => null],
  ])('is refused without walking its %s', (_what, build, entry) => {
    const big = counted(HUGE, entry)
    const messages = refusals(build(big.list))
    expect(messages).toEqual([expect.stringContaining(`over ${DASHBOARD_BOUNDS.bytes} bytes`)])
    // The first pages are looked at to name the heaviest one, and no more of them.
    expect(big.touched()).toBeLessThanOrEqual(DASHBOARD_BOUNDS.pages)
  })

  it('names the page that is too heavy, and never repeats an id that is not one', () => {
    const heavy = (id: string): string =>
      refusals({
        title: 'Mine',
        pages: [
          { id: 'pageaaaa', title: 'A' },
          { id, title: 'x'.repeat(DASHBOARD_BOUNDS.bytes) },
        ],
      }).join('\n')
    expect(heavy('pagebbbb')).toContain('"pagebbbb"')
    expect(heavy('y'.repeat(DASHBOARD_BOUNDS.bytes)).length).toBeLessThan(200)
  })

  it('is refused when it is nested too deep, loops or repeats itself, instead of throwing', () => {
    let deep: unknown = 1
    for (let i = 0; i < HUGE; i += 1) deep = [deep]
    expect(refusals(documentOf({ later: deep }))).toHaveLength(1)
    const loop: Record<string, unknown> = {}
    loop['self'] = loop
    expect(refusals(documentOf({ later: loop }))).toHaveLength(1)
    // The transport carries shared references: 60 small lists that are 2^60 entries once written.
    let shared: unknown = 'x'
    for (let i = 0; i < 60; i += 1) shared = [shared, shared]
    expect(refusals(documentOf({ later: shared }))).toHaveLength(1)
  })
})

/**
 * The transport carries what JSON leaves out and shared references: one object of members that are
 * `undefined`, named many times, weighs next to nothing and is walked once for each name.
 */
describe('a dashboard document of members that are left out', () => {
  const MOST_KEYS = DASHBOARD_BOUNDS.bytes / 4

  function hollow(keys: number) {
    let touched = 0
    const members = Object.fromEntries(Array.from({ length: keys }, (_, i) => [`k${i}`, undefined]))
    const value = new Proxy(members, {
      get: (target, key, receiver) => {
        if (typeof key === 'string' && /^k\d+$/.test(key)) touched += 1
        return Reflect.get(target, key, receiver)
      },
    })
    return { value, touched: () => touched }
  }

  it('is refused after a bounded number of keys, and nothing walks it again', () => {
    const shared = hollow(2_000)
    const messages = refusals(documentOf({ later: Array(2_000).fill(shared.value) }))
    expect(messages).toEqual(['the dashboard has more keys than one can hold'])
    expect(shared.touched()).toBeLessThanOrEqual(MOST_KEYS + 1)
  })

  it('is not walked page after page to name the heaviest one', () => {
    const shared = hollow(2_000)
    const page = (i: number, over: object): object => ({ id: `pageaaa${i}`, title: '', ...over })
    const messages = refusals({
      title: 'Mine',
      pages: [
        ...Array.from({ length: 8 }, (_, i) => page(i, { later: Array(30).fill(shared.value) })),
        page(9, { later: 'x'.repeat(DASHBOARD_BOUNDS.bytes) }),
      ],
    })
    expect(messages).toEqual([expect.stringContaining(`over ${DASHBOARD_BOUNDS.bytes} bytes`)])
    expect(shared.touched()).toBeLessThanOrEqual(MOST_KEYS + 1)
  })

  it('is taken when it is small', () => {
    expect(refusals(documentOf({ later: hollow(100).value }))).toEqual([])
  })
})

describe('a dashboard document under the size limit', () => {
  it('stops at the number of devices: one problem, no other look at them', () => {
    const many = Array.from({ length: 5_000 }, (_, i) => i)
    expect(refusals(documentOf({}, [widget({ devices: [...many, 0, -1] })]))).toEqual([
      expect.stringContaining('has over 32 devices'),
    ])
  })

  // One problem for each entry, handed on together, is more than the parser's stack takes.
  it.each<[string, object]>([
    ['widgets', documentOf({}, Array(80_000).fill({}))],
    ['widgets that are no object', documentOf({}, Array(120_000).fill(0))],
    ['positions', documentOf({}, [widget()], Array(80_000).fill({}))],
    ['devices', documentOf({}, [widget({ devices: Array(80_000).fill('') })])],
    ['pages', documentOf({ pages: Array(80_000).fill({}) })],
  ])('answers one problem for thousands of broken %s', (_what, value) => {
    expect(refusals(value)).toEqual([expect.stringContaining('more pages, sections, widgets')])
  })

  it('takes the largest document the bounds allow, every layout stored', () => {
    const { pages, sectionsPerPage, widgets, devicesPerWidget } = DASHBOARD_BOUNDS
    const id = (prefix: string, i: number): string => `${prefix}${String(i).padStart(7, '0')}`
    const perSection = Math.floor(widgets / sectionsPerPage)
    const largest = {
      title: 'Mine',
      pages: Array.from({ length: pages }, (_, p) => {
        const sections = Array.from({ length: sectionsPerPage }, (_s, i) => ({
          id: id('s', p * sectionsPerPage + i),
          title: '',
          // The first page holds every widget the bounds allow.
          widgets:
            p > 0
              ? []
              : Array.from({ length: perSection }, (_w, w) => ({
                  id: id('w', i * perSection + w),
                  source: 'core',
                  widgetId: 'camera',
                  devices: Array.from({ length: devicesPerWidget }, (_d, d) => d),
                  config: {},
                })),
        }))
        const layout = {
          sections: sections.map((s, y) => ({
            id: s.id,
            x: 0,
            y,
            w: 4,
            widgets: s.widgets.map((w, row) => ({ id: w.id, x: 0, y: row, w: 1, h: 1 })),
          })),
        }
        return {
          id: id('p', p),
          title: '',
          sections,
          layouts: { phone: layout, tablet: layout, desktop: layout },
        }
      }),
    }
    expect(refusals(largest)).toEqual([])
  })

  it('a widget judged on its own is bounded too', () => {
    const big = counted(HUGE, (i) => i)
    const parsed = DashboardWidgetSchema.safeParse(widget({ devices: big.list }))
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining('has over 32 devices'),
    ])
  })

  it('cuts an id it repeats in a message', () => {
    const [message = ''] = refusals({ title: 'Mine', pages: [{ id: 'Z'.repeat(5_000) }] })
    expect(message).toContain('is not a dashboard id')
    expect(message.length).toBeLessThan(200)
  })
})

describe('jsonWeightUpTo', () => {
  const ROOMY = { bytes: 1_000, keys: 1_000 }

  it.each<[string, unknown]>([
    ['text', 'plain'],
    ['a list', [1, 'two', null, true, [], {}]],
    ['an object', { a: 1, b: { c: ['x'] }, d: null }],
    ['text that is escaped', { a: '"\n\u0001' }],
    ['text of more than one byte', 'èè'],
    ['what JSON leaves out', { a: undefined, b: () => 1, c: [undefined] }],
    ['a date', { at: new Date(0) }],
    ['a date that is none', { at: new Date(Number.NaN) }],
    ['a date far away', { at: new Date(8.64e15) }],
    ['a web address', { at: new URL('https://example.com/a?b="c"#d') }],
  ])('never weighs %s over what JSON writes', (_what, value) => {
    const written = new TextEncoder().encode(JSON.stringify(value)).byteLength
    expect(jsonWeightUpTo(value, ROOMY).bytes).toBeLessThanOrEqual(written)
  })

  it('weighs a web address and a date by what JSON writes for them', () => {
    for (const value of [new URL('https://example.com/x'), new Date(0), new Date(Number.NaN)]) {
      expect(jsonWeightUpTo(value, ROOMY).bytes).toBe(JSON.stringify(value).length)
    }
  })

  it('refuses any other value that writes itself, and never lets it', () => {
    const toJSON = vi.fn(() => 'x')
    const date = Object.assign(new Date(0), { toJSON })
    for (const value of [{ toJSON }, [{ a: { toJSON } }], date, Buffer.from('x')]) {
      expect(jsonWeightUpTo(value, ROOMY).over).toBe('foreign')
      expect(refusals(documentOf({ later: value }))).toEqual(['the dashboard is not JSON'])
    }
    expect(toJSON).not.toHaveBeenCalled()
  })

  it('weighs plain text and structure exactly', () => {
    const value = { a: [10, 'two', null, true, false], b: {}, c: [] }
    expect(jsonWeightUpTo(value, ROOMY)).toEqual({
      bytes: JSON.stringify(value).length,
      keys: 3,
      over: null,
    })
  })
})
