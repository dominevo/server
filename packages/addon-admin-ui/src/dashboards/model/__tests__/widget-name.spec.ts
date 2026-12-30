import type { DashboardPage, DashboardWidget } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { CORE_WIDGETS } from '../../widgets/registry'
import {
  CORE_WIDGET_DEVICES,
  devicesOf,
  orderedWidgets,
  type WidgetNameSources,
  widgetNameOf,
} from '../widget-name'

const widget = (widgetId: string, extra: Partial<DashboardWidget> = {}): DashboardWidget => ({
  id: widgetId,
  source: 'core',
  widgetId,
  devices: [],
  config: {},
  ...extra,
})

const SOURCES: WidgetNameSources = {
  addonName: () => undefined,
  autoName: () => undefined,
  kindName: (id) => `kind:${id}`,
  deviceName: (id) => (id === 1 ? 'Hall lamp' : undefined),
  unknown: 'Widget',
  device: 'Device',
}

describe('widgetNameOf', () => {
  it('takes the title the person typed', () => {
    expect(
      widgetNameOf(widget('device-tile', { config: { title: 'Mine' }, devices: [1] }), SOURCES),
    ).toBe('Mine')
  })

  it('takes the device for a widget of one device', () => {
    expect(widgetNameOf(widget('device-tile', { devices: [1] }), SOURCES)).toBe('Hall lamp')
    expect(widgetNameOf(widget('camera', { devices: [2] }), SOURCES)).toBe('Device')
  })

  it('takes the kind for a widget that is not of one device', () => {
    expect(widgetNameOf(widget('clock'), SOURCES)).toBe('kind:clock')
    expect(widgetNameOf(widget('camera-events', { devices: [1] }), SOURCES)).toBe(
      'kind:camera-events',
    )
  })

  it('takes what the app knows of an addon widget, else the unknown word', () => {
    const addon = widget('a/b', { source: 'addon' })
    expect(widgetNameOf(addon, { ...SOURCES, addonName: () => 'Chart of B' })).toBe('Chart of B')
    expect(widgetNameOf(addon, SOURCES)).toBe('Widget')
  })

  it('agrees with the registry on how many devices each core widget is of', () => {
    expect(CORE_WIDGET_DEVICES).toEqual(
      Object.fromEntries(Object.entries(CORE_WIDGETS).map(([id, one]) => [id, one.devices])),
    )
  })
})

const page: DashboardPage = {
  id: 'p',
  title: 'P',
  sections: [
    { id: 's1', title: '', widgets: [widget('clock', { id: 'w1' }), widget('note', { id: 'w2' })] },
    {
      id: 's2',
      title: '',
      widgets: [
        widget('device-tile', { id: 'w3', devices: [4] }),
        widget('from-a-newer-hub', { id: 'w4', devices: [5] }),
      ],
    },
  ],
  layouts: {
    phone: {
      sections: [
        { id: 's2', x: 0, y: 0, w: 12, widgets: [] },
        { id: 's1', x: 0, y: 9, w: 12, widgets: [] },
      ],
    },
  },
}

describe('devicesOf', () => {
  it('asks no device of a core widget this version does not know', () => {
    expect(devicesOf(page)).toEqual([4])
  })
})

describe('orderedWidgets', () => {
  it('reads the page as the layout places it, and loses no widget', () => {
    const ids = orderedWidgets(page, 'phone').map((one) => one.id)
    expect(ids).toHaveLength(4)
    expect(ids.indexOf('w3')).toBeLessThan(ids.indexOf('w1'))
  })
})
