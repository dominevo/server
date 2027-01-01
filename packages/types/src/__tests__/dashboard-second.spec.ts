import { describe, expect, it } from 'vitest'
import { countRaw } from '../schemas/dashboard-raw.js'
import { secondDeviceOf, secondFieldOf } from '../schemas/dashboard-second.js'
import {
  DASHBOARD_BOUNDS,
  DashboardContentSchema,
  devicesNamedBy,
  devicesOfDashboard,
} from '../schemas/dashboard.js'
import { DASHBOARD_SECOND_BYTES } from '../schemas/dashboard-second.js'

const widget = (id: string, over: object = {}): object => ({
  id,
  source: 'core',
  widgetId: 'device-tile',
  devices: [7],
  config: {},
  ...over,
})

function doc(...widgets: readonly object[]): object {
  const items = widgets.map((one, i) => ({ id: Reflect.get(one, 'id'), x: 0, y: i, w: 1, h: 1 }))
  return {
    title: 'Mine',
    pages: [
      {
        id: 'pageaaaa',
        title: 'Home',
        sections: [{ id: 'sectionaaaa', title: '', widgets }],
        layouts: {
          phone: { sections: [{ id: 'sectionaaaa', x: 0, y: 0, w: 4, widgets: items }] },
        },
      },
    ],
  }
}

const uses = (...widgets: readonly object[]) =>
  devicesOfDashboard(DashboardContentSchema.parse(doc(...widgets)))

describe('widget.second', () => {
  it('is kept as it came, what this version cannot read included', () => {
    for (const second of [{ device: 9, later: 'x' }, { device: 'nine' }, 'soon', null]) {
      const parsed = DashboardContentSchema.parse(doc(widget('widget01', { second })))
      expect(parsed.pages[0]?.sections[0]?.widgets[0]).toHaveProperty('second', second)
    }
  })

  it('reads a device id, and anything else as absent', () => {
    expect(secondFieldOf({ second: { device: 9 } })).toBe(9)
    for (const second of [{ device: -1 }, { device: 1.5 }, { device: '9' }, 9, null, undefined]) {
      expect(secondFieldOf({ second })).toBeUndefined()
    }
  })

  it('means something only on a core device tile', () => {
    const second = { device: 9 }
    expect(secondDeviceOf({ source: 'core', widgetId: 'device-tile', second })).toBe(9)
    expect(secondDeviceOf({ source: 'core', widgetId: 'battery', second })).toBeUndefined()
    expect(secondDeviceOf({ source: 'addon', widgetId: 'device-tile', second })).toBeUndefined()
  })

  it('is only looked at, never commanded nor charted', () => {
    const found = uses(widget('widget01', { second: { device: 9 }, look: { style: 'chart' } }))
    expect(found.get(9)).toEqual({ level: 'view', camera: false, chart: false })
  })

  it('takes nothing from a stronger use of the same device', () => {
    const found = uses(
      widget('widget01', { second: { device: 9 } }),
      widget('widget02', { devices: [9] }),
    )
    expect(found.get(9)?.level).toBe('command')
  })

  it('opens nothing on a widget of another kind', () => {
    const found = uses(widget('widget01', { widgetId: 'battery', second: { device: 9 } }))
    expect(found.has(9)).toBe(false)
  })

  it('is counted with the devices before anything walks the document', () => {
    const content = doc(widget('widget01', { second: { device: 9 } }), widget('widget02'))
    expect(countRaw(content, ['phone']).devices).toBe(3)
    expect(countRaw(doc(widget('widget01', { second: 'soon' })), ['phone']).devices).toBe(1)
  })

  it('leaves legal the fullest document: every widget with its second device', () => {
    const devices = Array.from({ length: DASHBOARD_BOUNDS.devicesPerWidget }, (_, i) => i)
    const widgets = Array.from({ length: DASHBOARD_BOUNDS.widgets }, (_, i) =>
      widget(`widget${String(i).padStart(4, '0')}`, { devices, second: { device: 99 } }),
    )
    const people = Array.from({ length: DASHBOARD_BOUNDS.pages }, (_, p) => ({
      id: `page${String(p).padStart(4, '0')}`,
      title: '',
      sections: [],
      layouts: { phone: { sections: [] } },
      chips: Array.from({ length: DASHBOARD_BOUNDS.chipsPerPage }, (_, c) => ({
        id: `chip${String(p * 100 + c).padStart(5, '0')}`,
        source: 'people',
        devices,
      })),
    }))
    const [first, ...rest] = people
    const filled = {
      ...first,
      sections: [{ id: 'sectionaaaa', title: '', widgets }],
      layouts: { phone: { sections: [] } },
    }
    const content = { title: '', pages: [filled, ...rest] }
    const issues = DashboardContentSchema.safeParse(content).error?.issues ?? []
    expect(issues.map((issue) => issue.message).filter((one) => one.includes('devices'))).toEqual(
      [],
    )
  })

  it('is named on a widget of another kind, where it opens nothing: removal and copies walk it', () => {
    const content = DashboardContentSchema.parse(
      doc(widget('widget01', { widgetId: 'camera', second: { device: 9 } })),
    )
    expect(devicesOfDashboard(content).has(9)).toBe(false)
    expect([...devicesNamedBy(content)].sort()).toEqual([7, 9])
  })

  it('has a size of its own: what a newer version adds is kept, a field that is a store is not', () => {
    const roomy = { device: 9, later: 'x'.repeat(DASHBOARD_SECOND_BYTES / 2) }
    expect(
      DashboardContentSchema.safeParse(doc(widget('widget01', { second: roomy }))).success,
    ).toBe(true)
    const heavy = { device: 9, later: 'x'.repeat(DASHBOARD_SECOND_BYTES) }
    const issues =
      DashboardContentSchema.safeParse(doc(widget('widget01', { second: heavy }))).error?.issues ??
      []
    expect(issues.map((issue) => issue.message)).toEqual([
      `widget "widget01" has a second value over ${DASHBOARD_SECOND_BYTES} bytes`,
    ])
  })
})
