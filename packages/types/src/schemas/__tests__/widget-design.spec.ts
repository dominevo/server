import { describe, expect, it } from 'vitest'
import {
  PreferenceValueSchema,
  WIDGETS_PREFERENCE_NAMESPACE,
  PreferenceNamespaceSchema,
  WidgetDesignListSchema,
  WidgetDesignSchema,
  WIDGET_VALUE_BATCH_MAX,
} from '../../index.js'

const gauge = {
  version: 1,
  id: 'w-1',
  name: 'Battery',
  families: ['small', 'accessoryCircular'],
  template: 'gauge',
  bindings: [
    { key: 'main', deviceId: 12, cap: 'numeric-sensor', path: 'value' },
    { key: 'max', deviceId: 13, cap: 'numeric-sensor', path: 'value' },
  ],
  style: { colorRole: 'sensor', icon: 'battery' },
  format: { unit: '%', precision: 0 },
  range: {
    min: { kind: 'fixed', value: 0 },
    max: {
      kind: 'device',
      binding: { key: 'max', deviceId: 13, cap: 'numeric-sensor', path: 'value' },
    },
  },
  tap: 'open-device',
} as const

describe('WidgetDesign', () => {
  it('keeps the caption of a binding (one row of a multi widget)', () => {
    const parsed = WidgetDesignSchema.parse({
      ...gauge,
      bindings: [{ key: 'a', deviceId: 1, label: 'Front door' }],
    })
    expect(parsed.bindings[0]?.label).toBe('Front door')
    expect(
      WidgetDesignSchema.safeParse({ ...gauge, bindings: [{ key: 'a', deviceId: 1, label: 'x'.repeat(65) }] })
        .success,
    ).toBe(false)
  })

  it('keeps a state tone beside the palette entry, and refuses an unknown tone', () => {
    const parsed = WidgetDesignSchema.parse({ ...gauge, style: { colorRole: 'live', tone: 'danger' } })
    expect(parsed.style?.tone).toBe('danger')
    expect(parsed.style?.colorRole).toBe('live')
    expect(WidgetDesignSchema.safeParse({ ...gauge, style: { tone: 'neutral' } }).success).toBe(false)
  })

  it('round-trips a gauge whose max comes from a device', () => {
    const parsed = WidgetDesignSchema.parse(gauge)
    expect(parsed.range?.max).toEqual({ kind: 'device', binding: gauge.range.max.binding })
    expect(WidgetDesignSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
  })

  it('rejects a range end that is neither fixed nor a device binding', () => {
    expect(
      WidgetDesignSchema.safeParse({ ...gauge, range: { min: { kind: 'device', value: 1 } } })
        .success,
    ).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, range: { min: 5 } }).success).toBe(false)
  })

  it('rejects an unknown version, template, family and tap', () => {
    expect(WidgetDesignSchema.safeParse({ ...gauge, version: 2 }).success).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, template: 'clock' }).success).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, families: ['huge'] }).success).toBe(false)
    expect(WidgetDesignSchema.safeParse({ ...gauge, tap: 'delete' }).success).toBe(false)
  })

  it('keeps every binding of a design inside one value read batch', () => {
    const many = Array.from({ length: WIDGET_VALUE_BATCH_MAX + 1 }, (_, i) => ({
      key: `k${i}`,
      deviceId: i,
    }))
    expect(WidgetDesignSchema.safeParse({ ...gauge, bindings: many }).success).toBe(false)
  })

  it('is stored as the viewer.widgets account namespace value', () => {
    expect(PreferenceNamespaceSchema.safeParse(WIDGETS_PREFERENCE_NAMESPACE).success).toBe(true)
    expect(WIDGETS_PREFERENCE_NAMESPACE).toBe('viewer.widgets')
    const list = WidgetDesignListSchema.parse({ designs: [gauge] })
    expect(PreferenceValueSchema.safeParse(list).success).toBe(true)
    expect(WidgetDesignListSchema.safeParse({ designs: [{ ...gauge, id: '' }] }).success).toBe(
      false,
    )
  })
})
