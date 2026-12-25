import { describe, expect, it } from 'vitest'
import { TILE_KINDS, TILE_SHAPE_OF_KIND } from '../../device/tile/tile-vocabulary.js'
import { WidgetCommandSchema, WidgetControlSchema } from '../../device/tile/widget-control.js'
import {
  WIDGET_RENDERER_VERSION,
  WIDGET_SIZE_CLASSES,
  WidgetDesignSchema,
  WidgetNodeSchema,
} from '../widget-design.js'

const design = (extra: Record<string, unknown>, tree: unknown = { kind: 'row', children: [] }) => ({
  version: 2,
  id: 'd',
  name: 'D',
  families: ['row'],
  sources: [],
  sizes: { row: tree },
  tap: 'open-device',
  ...extra,
})

describe('device levels in the widget design (planning#1417)', () => {
  it('row is a size class', () => {
    expect(WIDGET_SIZE_CLASSES).toContain('row')
    expect(WidgetDesignSchema.safeParse(design({})).success).toBe(true)
  })

  it('a node takes a priority or keep, never both; a slot is one of the five', () => {
    const text = { kind: 'text', text: 'x' }
    expect(WidgetNodeSchema.safeParse({ ...text, priority: 2 }).success).toBe(true)
    expect(WidgetNodeSchema.safeParse({ ...text, keep: true }).success).toBe(true)
    expect(WidgetNodeSchema.safeParse({ ...text, priority: -1 }).success).toBe(false)
    expect(WidgetNodeSchema.safeParse({ ...text, slot: 'value' }).success).toBe(true)
    expect(WidgetNodeSchema.safeParse({ ...text, slot: 'banner' }).success).toBe(false)
    const both = { kind: 'row', children: [{ ...text, priority: 1, keep: true }] }
    expect(WidgetDesignSchema.safeParse(design({}, both)).success).toBe(false)
  })

  it('minRenderer is bounded by the renderer version', () => {
    expect(WidgetDesignSchema.safeParse(design({ minRenderer: 1 })).success).toBe(true)
    expect(WidgetDesignSchema.safeParse(design({ minRenderer: 0 })).success).toBe(false)
    expect(
      WidgetDesignSchema.safeParse(design({ minRenderer: WIDGET_RENDERER_VERSION + 1 })).success,
    ).toBe(false)
  })

  it('a slider control carries a step, a command carries a confirm', () => {
    const command = { ref: { kind: 'device', deviceId: 1 }, action: 'setLevel' }
    const slider = {
      kind: 'slider',
      valueBind: 'tile.secondary.level.value',
      min: 0,
      max: 10,
      step: 1,
      unit: '%',
      command,
    }
    expect(WidgetControlSchema.safeParse(slider).success).toBe(true)
    expect(WidgetControlSchema.safeParse({ ...slider, step: 0 }).success).toBe(false)
    expect(WidgetCommandSchema.safeParse({ ...command, confirm: 'unlock' }).success).toBe(true)
    expect(WidgetCommandSchema.safeParse({ ...command, confirm: 'nope' }).success).toBe(false)
  })

  it('every kind has a grid shape, the weather station and composites wide', () => {
    for (const kind of TILE_KINDS) expect(['square', 'wide']).toContain(TILE_SHAPE_OF_KIND[kind])
    for (const kind of ['weather', 'group', 'heat-pump', 'gateway', 'energy'] as const) {
      expect(TILE_SHAPE_OF_KIND[kind]).toBe('wide')
    }
    expect(TILE_SHAPE_OF_KIND.light).toBe('square')
  })
})
