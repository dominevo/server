import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  WIDGET_INKS,
  WIDGET_MAX_LIST_LIMIT,
  WIDGET_PRESETS,
  WidgetDesignSchema,
  WidgetNodeSchema,
  widgetDesignBoundsViolation,
} from '../../index.js'

const text = { kind: 'text', text: 'x' }

describe('the Devices widget words (planning#1399)', () => {
  it('a list holds up to 16 items', () => {
    expect(WIDGET_MAX_LIST_LIMIT).toBe(16)
  })

  it('a list takes cols 1..7 and even; 0, 8 and a fraction are refused', () => {
    const list = { kind: 'list', of: 'd.items', limit: 4, item: text }
    expect(WidgetNodeSchema.safeParse({ ...list, cols: 2, even: true }).success).toBe(true)
    expect(WidgetNodeSchema.safeParse(list).success).toBe(true)
    for (const cols of [0, 8, 1.5]) {
      expect(WidgetNodeSchema.safeParse({ ...list, cols }).success, String(cols)).toBe(false)
    }
  })

  it('every box takes showIf, the inks take toneOn and accentOn', () => {
    expect(
      WidgetNodeSchema.safeParse({ kind: 'row', children: [], showIf: '$.extended' }).success,
    ).toBe(true)
    expect(WidgetNodeSchema.safeParse({ ...text, ink: 'toneOn' }).success).toBe(true)
    expect(WidgetNodeSchema.safeParse({ kind: 'icon', key: 'a', ink: 'accentOn' }).success).toBe(
      true,
    )
    expect(WIDGET_INKS).toContain('toneOn')
    expect(WIDGET_INKS).toContain('accentOn')
  })

  it('a button: device.* requires bind, calendar.* refuses it', () => {
    const button = (action: string, bind?: string) => ({
      kind: 'button',
      action,
      child: text,
      ...(bind === undefined ? {} : { bind }),
    })
    expect(WidgetNodeSchema.safeParse(button('device.run', '$.primary')).success).toBe(true)
    expect(WidgetNodeSchema.safeParse(button('device.open', '$.primary')).success).toBe(true)
    expect(WidgetNodeSchema.safeParse(button('calendar.next')).success).toBe(true)
    expect(WidgetNodeSchema.safeParse(button('device.run')).success).toBe(false)
    expect(WidgetNodeSchema.safeParse(button('device.open')).success).toBe(false)
    expect(WidgetNodeSchema.safeParse(button('calendar.today', '$.primary')).success).toBe(false)
    expect(WidgetNodeSchema.safeParse(button('calendar.bogus')).success).toBe(false)
  })

  it('a controls leaf needs bind and takes only s, m or l', () => {
    expect(WidgetNodeSchema.safeParse({ kind: 'controls', bind: '$.controls' }).success).toBe(true)
    for (const size of ['s', 'm', 'l']) {
      expect(WidgetNodeSchema.safeParse({ kind: 'controls', bind: '$.c', size }).success).toBe(true)
    }
    expect(WidgetNodeSchema.safeParse({ kind: 'controls', bind: '$.c', size: 'xl' }).success).toBe(
      false,
    )
    expect(WidgetNodeSchema.safeParse({ kind: 'controls' }).success).toBe(false)
  })
})

const DENSITIES = ['grid-compact', 'grid-extended', 'list-compact', 'list-extended'] as const

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(new URL(`./fixtures/presets/devices-${name}.json`, import.meta.url), 'utf8'),
  )
}

describe('the Devices presets match the documents the viewer engine ships', () => {
  for (const name of DENSITIES) {
    it(`devices-${name}: the hub schema parses the fixture and the preset is the same document`, () => {
      const fx = fixture(name)
      const parsed = WidgetDesignSchema.safeParse(fx)
      expect(parsed.success, name).toBe(true)
      expect(parsed.success && widgetDesignBoundsViolation(parsed.data)).toBeNull()

      const entry = WIDGET_PRESETS.find((candidate) => candidate.presetId === `devices-${name}`)
      expect(entry, name).toBeDefined()
      if (entry === undefined) return
      expect(WidgetDesignSchema.safeParse(entry.design).success).toBe(true)
      // The fixture is the document the viewer builds for a title and a device list; the preset is
      // the same document with the hub's identity and no devices picked yet.
      const { id: _i, name: _n, presetId: _p, sources: ps, ...preset } = entry.design
      // Read through the schema, so a fixture written before `place` compares as the home design it is.
      const { id: _fi, name: _fn, sources: fs2, ...rest } = parsed.success ? parsed.data : fx
      expect(preset).toEqual(rest)
      expect(ps.map((s) => ({ ...s, deviceIds: [] }))).toEqual(
        Array.isArray(fs2) ? fs2.map((s) => ({ ...s, deviceIds: [] })) : null,
      )
    })
  }
})
