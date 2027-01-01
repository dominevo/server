/**
 * The second device of a tile (planning#1696) is only read: every path that walks a dashboard's
 * devices must see it, and none may grant it more than a look.
 */
import { type DashboardContent, DashboardContentSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { dropDevices } from '../drop-devices.js'
import { dashboardRemovalHook } from '../removal-hook.js'
import { ALICE, BOB, doc, make, world } from './support.js'

const PLUG = 1
const METER = 2

const plug = doc('Mine', [{ id: 'widget01', devices: [PLUG], second: { device: METER } }])

const widgetsOf = (content: DashboardContent) =>
  content.pages.flatMap((page) => page.sections.flatMap((section) => section.widgets))

describe('a removed second device', () => {
  it('leaves its field and keeps the widget', () => {
    const after = dropDevices(plug, new Set([METER]))
    expect(widgetsOf(after).map((one) => one.devices)).toEqual([[PLUG]])
    expect(widgetsOf(after)[0]).not.toHaveProperty('second')
    expect(DashboardContentSchema.safeParse(after).success).toBe(true)
  })

  it('stays where another device goes, and goes with its widget', () => {
    expect(widgetsOf(dropDevices(plug, new Set([9])))[0]).toHaveProperty('second')
    expect(widgetsOf(dropDevices(plug, new Set([PLUG])))).toEqual([])
  })

  it('keeps a field this version cannot read', () => {
    const odd = doc('Mine', [{ id: 'widget01', devices: [PLUG], second: { device: 'two' } }])
    expect(widgetsOf(dropDevices(odd, new Set([METER])))[0]).toHaveProperty('second')
  })

  it('is found in the dashboards of the hub and leaves them', async () => {
    const w = await world({ rights: { alice: { sees: [PLUG, METER], command: [PLUG] } } })
    const id = await make(w, ALICE, plug)
    const hook = dashboardRemovalHook(w.service, async () => [])
    expect(await hook.listDeviceData?.()).toContainEqual({
      store: 'dashboards',
      deviceId: METER,
      count: 1,
    })
    await hook.onDeviceRemoved?.({ deviceId: METER, deletedAt: 1, providerAddonId: 'x' })
    const got = await w.service.get({ caller: ALICE, id })
    if (got.status !== 'ok') throw new Error(got.status)
    expect(widgetsOf(got.dashboard.content)[0]).not.toHaveProperty('second')
    expect(w.service.index.naming(METER)).toEqual([])
  })
})

describe('what the second device of a shared tile opens', () => {
  it('is a look, never a command', async () => {
    const w = await world({ rights: { alice: { sees: [PLUG, METER], command: [PLUG] } } })
    const id = await make(w, ALICE, plug)
    await w.share(id, 'bob', 'view')
    const level = (device: number) => w.service.index.offersOf('bob', device)[0]?.use.level
    expect([level(PLUG), level(METER)]).toEqual(['command', 'view'])
  })

  it('refuses one the person does not see', async () => {
    const w = await world({ rights: { alice: { sees: [PLUG], command: [PLUG] } } })
    const saved = await w.service.create({ caller: ALICE, content: plug })
    expect(saved).toEqual({ status: 'refused', code: 'device-not-visible', deviceIds: [METER] })
  })

  it('takes one the person only sees', async () => {
    const w = await world({ rights: { alice: { sees: [PLUG, METER], command: [PLUG] } } })
    const saved = await w.service.create({ caller: ALICE, content: plug })
    expect(saved.status).toBe('saved')
  })

  it('leaves a copy without the one the person who copies cannot see', async () => {
    const w = await world({
      rights: {
        alice: { sees: [PLUG, METER], command: [PLUG] },
        bob: { sees: [PLUG], command: [PLUG] },
      },
    })
    const id = await make(w, ALICE, plug)
    await w.share(id, 'bob', 'view')
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'Copy' })
    if (copy.status !== 'saved') throw new Error(copy.status)
    expect(widgetsOf(copy.dashboard.content)[0]).not.toHaveProperty('second')
  })
})

describe('a second device left on a widget that is no longer a device tile', () => {
  const METER_ONLY = doc('Mine', [
    { id: 'widget01', widgetId: 'camera', devices: [PLUG], second: { device: METER } },
  ])

  it('opens nothing, and still leaves with its device', async () => {
    const w = await world({ rights: { alice: { sees: [PLUG, METER], command: [PLUG] } } })
    const id = await make(w, ALICE, METER_ONLY)
    await w.share(id, 'bob', 'view')
    expect(w.service.index.offersOf('bob', METER)).toEqual([])
    const hook = dashboardRemovalHook(w.service, async () => [])
    await hook.onDeviceRemoved?.({ deviceId: METER, deletedAt: 1, providerAddonId: 'x' })
    const got = await w.service.get({ caller: ALICE, id })
    if (got.status !== 'ok') throw new Error(got.status)
    expect(widgetsOf(got.dashboard.content)[0]).not.toHaveProperty('second')
  })

  it('is not carried into the copy of who cannot see it', async () => {
    const w = await world({
      rights: {
        alice: { sees: [PLUG, METER], command: [PLUG] },
        bob: { sees: [PLUG], command: [PLUG] },
      },
    })
    const id = await make(w, ALICE, METER_ONLY)
    await w.share(id, 'bob', 'view')
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'Copy' })
    if (copy.status !== 'saved') throw new Error(copy.status)
    expect(widgetsOf(copy.dashboard.content)[0]).not.toHaveProperty('second')
  })
})
