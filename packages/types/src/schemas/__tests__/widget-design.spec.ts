import { describe, expect, it } from 'vitest'
import {
  PreferenceNamespaceSchema,
  PreferenceValueSchema,
  WIDGETS_PREFERENCE_NAMESPACE,
  WIDGET_MAX_DEPTH,
  WIDGET_MAX_GRID_COLS,
  WIDGET_MAX_LIST_LIMIT,
  WIDGET_MAX_NODES,
  WIDGET_VALUE_BATCH_MAX,
  WidgetDesignListSchema,
  WidgetDesignSchema,
  type WidgetNode,
  widgetDesignBoundsViolation,
  widgetTreeBoundsViolation,
} from '../../index.js'
import * as client from '../../client.js'

const gauge = {
  version: 2,
  id: 'w-1',
  name: 'Battery',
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
