import { describe, expect, it } from 'vitest'
import {
  WIDGET_ADMIN_SOURCE_KINDS,
  WIDGET_PRESETS,
  WidgetDesignSchema,
  widgetDesignBoundsViolation,
} from '../../index.js'
import { effectiveCalendarView, widgetTreeSize } from '../widget-presets.js'

describe('widget presets', () => {
  it('every preset decodes with the v2 schema, inside the bounds, with its presetId', () => {
    expect(WIDGET_PRESETS.length).toBeGreaterThanOrEqual(13)
    for (const entry of WIDGET_PRESETS) {
      const parsed = WidgetDesignSchema.safeParse(entry.design)
      expect(parsed.success, entry.presetId).toBe(true)
      if (!parsed.success) continue
      expect(parsed.data.presetId, entry.presetId).toBe(entry.presetId)
      expect(widgetDesignBoundsViolation(parsed.data), entry.presetId).toBeNull()
      // a family offered has a tree, and every tree is a family
      expect(Object.keys(parsed.data.sizes).toSorted(), entry.presetId).toEqual(
        [...parsed.data.families].toSorted(),
      )
    }
  })

  it('a preset whose zero device ids are omitted (as the viewer encodes it) still decodes, unbound', () => {
    let stripped = 0
    for (const entry of WIDGET_PRESETS) {
      const sources = entry.design.sources.map((source) => {
        if ((source.kind !== 'device' && source.kind !== 'camera') || source.deviceId !== 0) {
          return source
        }
        stripped += 1
        const { deviceId: _zero, ...unbound } = source
        return unbound
      })
      const reparsed = WidgetDesignSchema.safeParse(
        JSON.parse(JSON.stringify({ ...entry.design, sources })),
      )
      expect(reparsed.success, entry.presetId).toBe(true)
    }
    expect(stripped).toBeGreaterThan(0)
  })

  it('preset ids and design ids are unique', () => {
    const ids = WIDGET_PRESETS.map((p) => p.presetId)
    expect(new Set(ids).size).toBe(ids.length)
    const designIds = WIDGET_PRESETS.map((p) => p.design.id)
    expect(new Set(designIds).size).toBe(designIds.length)
  })

  it('offers the node and pipeline metrics as admin-only presets and nothing else', () => {
    const admin = WIDGET_PRESETS.filter((p) =>
      p.design.sources.some((s) =>
        (WIDGET_ADMIN_SOURCE_KINDS as readonly string[]).includes(s.kind),
      ),
    ).map((p) => p.presetId)
    expect(admin.toSorted()).toEqual(['node-metric', 'pipeline'])
  })

  it('copies the native fixture trees (spot checks of what the host interprets)', () => {
    const value = WIDGET_PRESETS.find((p) => p.presetId === 'value')?.design
    expect(value?.sizes.small).toMatchObject({
      kind: 'column',
      children: [
        { kind: 'icon', bind: 'design.icon', size: 'l', ink: 'accent' },
        { kind: 'spacer' },
        {},
        { kind: 'value', bind: 'main', size: 'xxl' },
      ],
    })
    const running = WIDGET_PRESETS.find((p) => p.presetId === 'running')?.design
    expect(running?.sources[0]).toMatchObject({ kind: 'running', limit: 3 })
    expect(widgetTreeSize(value?.sizes.small ?? { kind: 'spacer' })).toBe(5)
  })

  it('the calendar presets: month does not fit medium and falls back to the size default', () => {
    expect(effectiveCalendarView('month', 'medium')).toBe('week')
    expect(effectiveCalendarView('month', 'small')).toBe('agenda')
    expect(effectiveCalendarView('day', 'large')).toBe('month')
    const month = WIDGET_PRESETS.find((p) => p.presetId === 'calendar-month')?.design
    const week = WIDGET_PRESETS.find((p) => p.presetId === 'calendar-week')?.design
    expect(month?.sizes.large).toMatchObject({ kind: 'column', pad: 's' })
    expect(month?.sizes.medium).toEqual(week?.sizes.medium)
    expect(month?.sizes.accessoryInline).toMatchObject({
      kind: 'list',
      of: 'cal.upcoming',
      limit: 1,
    })
    const day = WIDGET_PRESETS.find((p) => p.presetId === 'calendar-day')?.design
    const timeline = JSON.stringify(day?.sizes.medium)
    expect(timeline).toContain('"kind":"timeline"')
    expect(timeline).toContain('"now":"cal.axisNow"')
  })

  it('no listed preset binds a sparkline to a source that keeps no history (node-metric, pipeline)', () => {
    const noHistory = new Set(['node-metric', 'pipeline'])
    const sparklineBinds = (node: unknown, out: string[]): string[] => {
      if (Array.isArray(node)) {
        for (const child of node) sparklineBinds(child, out)
      } else if (node !== null && typeof node === 'object') {
        if ('kind' in node && node.kind === 'sparkline' && 'bind' in node) {
          out.push(String(node.bind))
        }
        for (const value of Object.values(node)) sparklineBinds(value, out)
      }
      return out
    }
    for (const entry of WIDGET_PRESETS) {
      const kinds = new Map(entry.design.sources.map((source) => [source.key, source.kind]))
      for (const bind of sparklineBinds(entry.design.sizes, [])) {
        expect(noHistory.has(kinds.get(bind) ?? ''), `${entry.presetId} sparkline on ${bind}`).toBe(
          false,
        )
      }
    }
  })
})
