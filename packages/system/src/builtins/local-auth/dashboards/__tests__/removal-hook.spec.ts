/** A removed device leaves every dashboard, and the documents stay legal (planning#765). */
import { DashboardContentSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { dropDevices } from '../drop-devices.js'
import { dashboardRemovalHook } from '../removal-hook.js'
import { ALICE, camera, doc, make, tile, world } from './support.js'

const GONE = 7
const KEPT = 8
const REMOVED = { deviceId: GONE, deletedAt: 1, providerAddonId: 'any' }

describe('dropDevices', () => {
  const content = doc('Mine', [
    tile('widget01', GONE, KEPT),
    camera('widget02', GONE),
    tile('widget03'),
  ])
  const after = dropDevices(content, new Set([GONE]))

  it('removes a widget left with no device, never one that had none', () => {
    const widgets = after.pages[0]?.sections[0]?.widgets
    expect(widgets?.map((w) => [w.id, w.devices])).toEqual([
      ['widget01', [KEPT]],
      ['widget03', []],
    ])
  })

  it('removes its grid items in every known layout and leaves a legal document', () => {
    const { phone, desktop } = after.pages[0]?.layouts ?? {}
    for (const layout of [phone, desktop]) {
      expect(layout?.sections[0]?.widgets.map((item) => item.id)).toEqual(['widget01', 'widget03'])
    }
    expect(DashboardContentSchema.safeParse(after).success).toBe(true)
  })

  it('leaves an unknown breakpoint and unknown keys as they were', () => {
    const wall = (c: typeof content): unknown => Reflect.get(c.pages[0]?.layouts ?? {}, 'wall')
    expect(wall(after)).toEqual(wall(content))
    expect(wall(after)).toBeDefined()
    expect(Reflect.get(after, 'futureKey')).toEqual({ kept: true })
  })
})

describe('dashboardRemovalHook', () => {
  it('rewrites the dashboards that name the device, once', async () => {
    const w = await world({ rights: { alice: { sees: [GONE, KEPT] } } })
    const hook = dashboardRemovalHook(w.service)
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', GONE), tile('widget02', KEPT)]))
    const other = await make(w, ALICE, doc('Other', [tile('widget01', KEPT)]))

    expect(await hook.listDeviceData()).toEqual([
      { store: 'dashboards', deviceId: GONE, count: 1 },
      { store: 'dashboards', deviceId: KEPT, count: 2 },
    ])
    expect(await hook.describeDeviceUse?.({ deviceId: GONE })).toEqual({
      read: 'ok',
      error: null,
      references: [
        { kind: 'dashboard', owner: 'local-auth', refId: id, label: 'Mine', effect: 'rewritten' },
      ],
    })

    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 1 } })
    expect(await w.service.get({ caller: ALICE, id })).toMatchObject({ dashboard: { revision: 2 } })
    expect(await w.service.get({ caller: ALICE, id: other })).toMatchObject({
      dashboard: { revision: 1 },
    })
    expect(w.service.index.offersOf('alice', GONE)).toEqual([])
    expect(await hook.onDeviceRemoved(REMOVED)).toEqual({ counts: { dashboards: 0 } })
  })

  it('a read that fails is "failed", never an empty list', async () => {
    const hook = dashboardRemovalHook({
      removeDevice: async () => 0,
      deviceCounts: async () => new Map(),
      naming: async () => Promise.reject(new Error('store down')),
    })
    expect(await hook.describeDeviceUse?.({ deviceId: GONE })).toEqual({
      read: 'failed',
      error: 'store down',
      references: [],
    })
  })
})
