import { describe, expect, it } from 'vitest'
import {
  PreferenceNamespaceSchema,
  PreferenceValueSchema,
  WIDGETS_PREFERENCE_NAMESPACE,
  WIDGET_MAX_DEPTH,
  WIDGET_MAX_GRID_COLS,
  WIDGET_MAX_LIST_LIMIT,
  WIDGET_MAX_NODES,
  WIDGET_PALETTE_ROLES,
  WIDGET_VALUE_BATCH_MAX,
  SharedWidgetDesignSchema,
  WidgetDesignListSchema,
  WidgetDesignSchema,
  WidgetPaletteRoleSchema,
  type WidgetNode,
  widgetDesignBoundsViolation,
  widgetTreeBoundsViolation,
} from '../../index.js'
import { WIDGET_INKS } from '../widget-design.js'
import * as client from '../../client.js'

const gauge = {
  version: 2,
  id: 'w-1',
  name: 'Battery',
  place: 'home',
  families: ['small', 'accessoryCircular'],
  sources: [
    {
      key: 'main',
      kind: 'device',
      deviceId: 12,
      cap: 'numeric-sensor',
      path: 'value',
      format: { unit: '%', precision: 0 },
      range: { min: { kind: 'fixed', value: 0 }, max: { kind: 'source', key: 'max' } },
    },
    { key: 'max', kind: 'device', deviceId: 13, cap: 'numeric-sensor', path: 'value' },
  ],
  style: { colorRole: 'sensor', icon: 'battery' },
  sizes: {
    small: {
      kind: 'gauge',
      bind: 'main',
      style: 'ring',
      center: { kind: 'text', bind: 'main.number' },
    },
  },
  tap: 'open-device',
}

const chain = (depth: number): WidgetNode => {
  let node: WidgetNode = { kind: 'spacer' }
  for (let i = 1; i < depth; i += 1) node = { kind: 'column', children: [node] }
  return node
}

describe('WidgetDesign v2', () => {
  it('round-trips a gauge whose max is another source, with a tree', () => {
    const parsed = WidgetDesignSchema.parse(gauge)
    expect(parsed.sources[0]).toMatchObject({ range: { max: { kind: 'source', key: 'max' } } })
    expect(WidgetDesignSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
  })

  it('refuses a stored v1 design, an unknown kind, family, tap and source kind', () => {
    expect(WidgetDesignSchema.safeParse({ ...gauge, version: 1 }).success).toBe(false)
    expect(
      WidgetDesignSchema.safeParse({ ...gauge, sizes: { small: { kind: 'carousel' } } }).success,
    ).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, families: ['huge'] }).success).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, tap: 'delete' }).success).toBe(false)
    expect(
      WidgetDesignSchema.safeParse({ ...gauge, sources: [{ key: 'a', kind: 'fax' }] }).success,
    ).toBe(false)
  })

  it('refuses a duplicate source key and a range naming a source the design lacks', () => {
    const [first] = gauge.sources
    expect(WidgetDesignSchema.safeParse({ ...gauge, sources: [first, first] }).success).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, sources: [first] }).success).toBe(false)
  })

  it('keeps node-metric / pipeline metrics to their vocabularies', () => {
    const one = (source: object) => WidgetDesignSchema.safeParse({ ...gauge, sources: [source] })
    expect(one({ key: 'a', kind: 'node-metric', metric: 'cpu' }).success).toBe(true)
    expect(one({ key: 'a', kind: 'node-metric', metric: 'fps' }).success).toBe(false)
    expect(one({ key: 'a', kind: 'pipeline', metric: 'fps' }).success).toBe(true)
    expect(one({ key: 'a', kind: 'pipeline', metric: 'cpu' }).success).toBe(false)
  })

  it('keeps every source of a design inside one value read batch', () => {
    const many = Array.from({ length: WIDGET_VALUE_BATCH_MAX + 1 }, (_, i) => ({
      key: `k${i}`,
      kind: 'device',
      deviceId: i,
    }))
    expect(WidgetDesignSchema.safeParse({ ...gauge, sources: many }).success).toBe(false)
  })

  it('is stored as the viewer.widgets account namespace value', () => {
    expect(PreferenceNamespaceSchema.safeParse(WIDGETS_PREFERENCE_NAMESPACE).success).toBe(true)
    const list = WidgetDesignListSchema.parse({ designs: [gauge] })
    expect(PreferenceValueSchema.safeParse(list).success).toBe(true)
  })

  it('exports the schema, the bound constants and the bound check from /client too', () => {
    expect(client.WidgetDesignSchema).toBe(WidgetDesignSchema)
    expect(client.WIDGET_MAX_DEPTH).toBe(8)
    expect(client.WIDGET_MAX_NODES).toBe(64)
    expect(client.WIDGET_MAX_LIST_LIMIT).toBe(16)
    expect(client.WIDGET_MAX_GRID_COLS).toBe(7)
    expect(client.WIDGET_MAX_TIMELINE_ITEMS).toBe(24)
    expect(client.WIDGET_SERIES_MAX_POINTS).toBe(48)
    expect(typeof client.widgetDesignBoundsViolation).toBe('function')
  })
})

describe('tree bounds (a typed reason, not a parse failure)', () => {
  it('allows a tree exactly at the depth bound and refuses one more level', () => {
    expect(widgetTreeBoundsViolation(chain(WIDGET_MAX_DEPTH))).toBeNull()
    expect(widgetTreeBoundsViolation(chain(WIDGET_MAX_DEPTH + 1))).toBe('too-deep')
  })

  it('counts the list item, the gauge centre and the button child as nesting', () => {
    const deep = chain(WIDGET_MAX_DEPTH - 1)
    expect(
      widgetTreeBoundsViolation({ kind: 'list', of: 'x.items', limit: 1, item: deep }),
    ).toBeNull()
    expect(
      widgetTreeBoundsViolation({
        kind: 'list',
        of: 'x.items',
        limit: 1,
        item: chain(WIDGET_MAX_DEPTH),
      }),
    ).toBe('too-deep')
    expect(
      widgetTreeBoundsViolation({
        kind: 'button',
        action: 'calendar.today',
        child: chain(WIDGET_MAX_DEPTH),
      }),
    ).toBe('too-deep')
  })

  it('allows 64 nodes in a tree and refuses 65', () => {
    const wide = (n: number): WidgetNode => ({
      kind: 'row',
      children: Array.from({ length: n - 1 }, (): WidgetNode => ({ kind: 'spacer' })),
    })
    expect(widgetTreeBoundsViolation(wide(WIDGET_MAX_NODES))).toBeNull()
    expect(widgetTreeBoundsViolation(wide(WIDGET_MAX_NODES + 1))).toBe('too-many-nodes')
  })

  it('refuses a list limit over 16 and a grid over 7 columns', () => {
    const item: WidgetNode = { kind: 'spacer' }
    expect(
      widgetTreeBoundsViolation({ kind: 'list', of: 'x', limit: WIDGET_MAX_LIST_LIMIT, item }),
    ).toBeNull()
    expect(
      widgetTreeBoundsViolation({ kind: 'list', of: 'x', limit: WIDGET_MAX_LIST_LIMIT + 1, item }),
    ).toBe('list-limit')
    expect(
      widgetTreeBoundsViolation({ kind: 'grid', cols: WIDGET_MAX_GRID_COLS, children: [] }),
    ).toBeNull()
    expect(
      widgetTreeBoundsViolation({ kind: 'grid', cols: WIDGET_MAX_GRID_COLS + 1, children: [] }),
    ).toBe('grid-cols')
  })

  it('judges every size tree of a design', () => {
    const over = WidgetDesignSchema.parse({
      ...gauge,
      sizes: { ...gauge.sizes, medium: chain(WIDGET_MAX_DEPTH + 1) },
    })
    expect(widgetDesignBoundsViolation(over)).toBe('too-deep')
    expect(widgetDesignBoundsViolation(WidgetDesignSchema.parse(gauge))).toBeNull()
  })

  it('keeps the dense-grid tokens of the calendar presets (xxs, stretch, fillIf, text width / align / grow)', () => {
    const cell = {
      kind: 'column',
      stretch: true,
      fillIf: 'cal.today',
      children: [
        { kind: 'text', bind: 'cal.weekNumber', size: 'xxs', width: 2, align: 'end', grow: true },
        { kind: 'icon', key: 'calendar', size: 'xxs' },
      ],
    }
    const parsed = WidgetDesignSchema.parse({ ...gauge, sizes: { large: cell } })
    expect(parsed.sizes.large).toEqual(cell)
    for (const bad of [
      { kind: 'text', width: 13 },
      { kind: 'text', width: -1 },
      { kind: 'text', align: 'baseline' },
      { kind: 'text', align: 'middle' },
    ]) {
      expect(WidgetDesignSchema.safeParse({ ...gauge, sizes: { large: bad } }).success).toBe(false)
    }
  })
})

describe('widget vocabulary (planning#1412 e)', () => {
  const withGauge = (node: object) => ({ ...gauge, sizes: { small: node } })
  const sizeOne = (extra: object) => ({
    ...gauge,
    sources: [{ ...gauge.sources[0], ...extra }, gauge.sources[1]],
  })

  it('reads a stored design without a place as a home design, refuses an unknown place', () => {
    const { place: _place, ...placeless } = gauge
    expect(WidgetDesignSchema.parse(placeless).place).toBe('home')
    expect(
      SharedWidgetDesignSchema.parse({
        id: 'l-1',
        design: placeless,
        authorId: 'u',
        authorName: 'u',
        publishedAt: 1,
      }).design.place,
    ).toBe('home')
    expect(WidgetDesignSchema.safeParse({ ...gauge, place: 'fridge' }).success).toBe(false)
    for (const place of ['home', 'lock', 'watch']) {
      expect(WidgetDesignSchema.parse({ ...gauge, place }).place).toBe(place)
    }
  })

  it('round-trips the new gauge styles, marker, scale and sparkline styles', () => {
    for (const style of ['ring', 'bar', 'full', 'zones']) {
      const d = withGauge({ kind: 'gauge', bind: 'main', style, marker: true })
      const parsed = WidgetDesignSchema.parse(d)
      expect(WidgetDesignSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }
    const scale = { mode: 'gradient', from: 'success', mid: 'warning', to: 'danger' }
    expect(
      WidgetDesignSchema.parse(withGauge({ kind: 'gauge', bind: 'main', scale })).sizes.small,
    ).toMatchObject({ scale })
    expect(
      WidgetDesignSchema.safeParse(withGauge({ kind: 'gauge', bind: 'main', style: 'dial' }))
        .success,
    ).toBe(false)
    for (const style of ['line', 'area', 'extremes', 'bars']) {
      expect(
        WidgetDesignSchema.parse(withGauge({ kind: 'sparkline', bind: 'main.trend', style })).sizes
          .small,
      ).toMatchObject({ style })
    }
    expect(
      WidgetDesignSchema.safeParse(withGauge({ kind: 'sparkline', bind: 'main', style: 'pie' }))
        .success,
    ).toBe(false)
  })

  it('takes the scale roles from the semantic roles only', () => {
    const scaleOf = (from: string) =>
      withGauge({ kind: 'gauge', bind: 'main', scale: { mode: 'value', from, to: 'danger' } })
    expect(WidgetDesignSchema.safeParse(scaleOf('success')).success).toBe(true)
    expect(WidgetDesignSchema.safeParse(scaleOf('danger')).success).toBe(true)
    expect(WidgetDesignSchema.safeParse(scaleOf('motion')).success).toBe(false)
    expect(WidgetDesignSchema.safeParse(scaleOf('accent')).success).toBe(false)
    expect(
      WidgetDesignSchema.safeParse(
        withGauge({
          kind: 'gauge',
          bind: 'main',
          scale: { mode: 'step', from: 'success', to: 'danger' },
        }),
      ).success,
    ).toBe(false)
    expect(client.WIDGET_PALETTE_ROLES).toEqual(WIDGET_PALETTE_ROLES)
    expect(client.WidgetPaletteRoleSchema).toBe(WidgetPaletteRoleSchema)
    for (const role of WIDGET_PALETTE_ROLES) expect(WIDGET_INKS).toContain(role)
  })

  it("an end may be the least or the most the gauge's own value was today", () => {
    const range = { min: { kind: 'today', of: 'min' }, max: { kind: 'today', of: 'max' } }
    expect(WidgetDesignSchema.parse(sizeOne({ range })).sources[0]).toMatchObject({ range })
    const other = { min: { kind: 'today', of: 'mean' } }
    expect(WidgetDesignSchema.safeParse(sizeOne({ range: other })).success).toBe(false)
  })

  it('keeps ordered range zones, at most 8, and refuses a zone naming an undeclared source', () => {
    const zones = [
      { kind: 'fixed', value: 30 },
      { kind: 'source', key: 'max' },
    ]
    const ok = WidgetDesignSchema.parse(sizeOne({ range: { zones } }))
    expect(ok.sources[0]).toMatchObject({ range: { zones } })
    expect(
      WidgetDesignSchema.safeParse(
        sizeOne({ range: { zones: [{ kind: 'source', key: 'nowhere' }] } }),
      ).success,
    ).toBe(false)
    const nine = Array.from({ length: 9 }, (_, i) => ({ kind: 'fixed', value: i }))
    expect(WidgetDesignSchema.safeParse(sizeOne({ range: { zones: nine } })).success).toBe(false)
    expect(
      WidgetDesignSchema.safeParse(sizeOne({ range: { zones: nine.slice(0, 8) } })).success,
    ).toBe(true)
  })

  it('takes a trendWindow on device, node-metric and pipeline sources only from the vocabulary', () => {
    for (const w of ['15m', '1h', '3h', '24h']) {
      expect(WidgetDesignSchema.safeParse(sizeOne({ trendWindow: w })).success).toBe(true)
      for (const source of [
        { key: 'n', kind: 'node-metric', metric: 'cpu', trendWindow: w },
        { key: 'p', kind: 'pipeline', metric: 'fps', trendWindow: w },
      ]) {
        const d = { ...gauge, sources: [source] }
        expect(WidgetDesignSchema.parse(d).sources[0]).toMatchObject({ trendWindow: w })
      }
    }
    expect(WidgetDesignSchema.safeParse(sizeOne({ trendWindow: '7d' })).success).toBe(false)
  })
})
