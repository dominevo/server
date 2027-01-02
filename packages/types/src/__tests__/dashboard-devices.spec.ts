import { describe, expect, it } from 'vitest'
import {
  CORE_WIDGET_ACCESS,
  type DashboardContent,
  type DashboardPage,
  type DashboardWidget,
  devicesOfDashboard,
} from '../schemas/dashboard.js'

function widget(id: string, over: Partial<DashboardWidget> = {}): DashboardWidget {
  return { id, source: 'core', widgetId: 'device-tile', devices: [7], config: {}, ...over }
}

const pageOf = (id: string, ...widgets: DashboardWidget[]): DashboardPage => ({
  id,
  title: '',
  sections: [{ id: `sect${id}`, title: '', widgets }],
  layouts: {},
})

describe('devicesOfDashboard', () => {
  const using = (...widgets: DashboardWidget[]): DashboardContent => ({
    title: '',
    pages: [pageOf('aaaa', ...widgets)],
  })

  it('gives a device in a camera and in a tile the higher level and the camera mark', () => {
    const camera = widget('widgaaaa', { widgetId: 'camera' })
    const tile = widget('widgbbbb')
    const expected = new Map([[7, { level: 'command', camera: true, chart: false }]])
    expect(devicesOfDashboard(using(camera, tile))).toEqual(expected)
    expect(devicesOfDashboard(using(tile, camera))).toEqual(expected)
  })

  it('joins the uses of a device over pages', () => {
    const value: DashboardContent = {
      title: '',
      pages: [
        pageOf('aaaa', widget('widgaaaa', { widgetId: 'camera' })),
        pageOf('bbbb', widget('widgbbbb', { widgetId: 'sensor-chart' })),
      ],
    }
    expect(devicesOfDashboard(value).get(7)).toEqual({ level: 'view', camera: true, chart: true })
  })

  it('keeps the chart mark when another widget names the same device', () => {
    const chart = widget('widgaaaa', { widgetId: 'sensor-chart' })
    const expected = { level: 'command', camera: false, chart: true }
    expect(devicesOfDashboard(using(chart, widget('widgbbbb'))).get(7)).toEqual(expected)
    expect(devicesOfDashboard(using(widget('widgbbbb'), chart)).get(7)).toEqual(expected)
  })

  it('gives the chart mark to a tile drawn as its chart, and to no other style', () => {
    const markOf = (over: Partial<DashboardWidget>): boolean | undefined =>
      devicesOfDashboard(using(widget('widgaaaa', over))).get(7)?.chart
    expect(markOf({ look: { style: 'chart' } })).toBe(true)
    for (const style of ['simple', 'control', 'image', 'full', 'hologram'])
      expect(markOf({ look: { style } })).toBe(false)
    // The chart of a battery is a bar of what is left now.
    expect(markOf({ widgetId: 'battery', look: { style: 'chart' } })).toBe(false)
    expect(markOf({ source: 'addon', look: { style: 'chart' } })).toBe(false)
  })

  it('gives view only to a core widget it does not know', () => {
    const uses = devicesOfDashboard(using(widget('widgaaaa', { widgetId: 'constructor' })))
    expect(uses.get(7)).toEqual({ level: 'view', camera: false, chart: false })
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
      'device-card': 'command',
      'camera-events': 'view',
      agenda: 'view',
      clock: 'view',
      note: 'view',
      'auto-list': 'view',
      'computed-value': 'view',
      battery: 'view',
      weather: 'view',
      energy: 'view',
      room: 'view',
      'room-lights': 'view',
      people: 'view',
      attention: 'view',
      system: 'view',
    })
  })
})
