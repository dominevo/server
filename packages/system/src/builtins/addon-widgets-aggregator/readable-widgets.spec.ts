import type { WidgetMetadata } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { readableWidgets } from './readable-widgets.js'

const clock = (stableId: string): WidgetMetadata => ({
  tab: 'dashboard',
  label: 'Clock',
  kind: 'remote',
  remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: stableId },
  stableId,
  bundle: 'remoteEntry.js',
  hosts: ['dashboard'],
  requires: { deviceContext: false, integrationContext: false },
  preAuth: false,
  defaultSize: 'md',
  allowedSizes: ['md'],
  defaultColumns: 6,
  defaultRows: 1,
})

/** What an addon answers is only typed on paper. */
const withHostApi = (hostApi: number): WidgetMetadata => ({
  ...clock('broken'),
  requires: { deviceContext: false, integrationContext: false, hostApi },
})

describe('readableWidgets', () => {
  it('leaves out the widget that would fail the whole list, and says which and why', () => {
    const onUnreadable = vi.fn()
    const read = readableWidgets([clock('a'), withHostApi(0), clock('b')], onUnreadable)
    expect(read.map(({ stableId }) => stableId)).toEqual(['a', 'b'])
    expect(onUnreadable).toHaveBeenCalledOnce()
    expect(onUnreadable).toHaveBeenCalledWith('broken', expect.stringContaining('requires.hostApi'))
  })

  it('hands on a readable widget as it came', () => {
    const one = clock('a')
    expect(readableWidgets([one], vi.fn())[0]).toBe(one)
  })

  it('hands on the kinds of device a widget is for, also one this hub does not know', () => {
    const requires = { deviceContext: true, integrationContext: false }
    const kinds = { ...clock('a'), requires: { ...requires, deviceTypes: ['camera', 'later'] } }
    const none = { ...clock('b'), requires: { ...requires, deviceTypes: [] } }
    const onUnreadable = vi.fn()
    expect(readableWidgets([kinds, none], onUnreadable)).toEqual([kinds])
    expect(onUnreadable).toHaveBeenCalledWith('b', expect.stringContaining('deviceTypes'))
  })
})
