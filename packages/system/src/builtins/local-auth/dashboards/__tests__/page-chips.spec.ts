/**
 * The chips of a page carry devices (planning#1697): every path that walks a dashboard's devices
 * must see them, and none may keep or grant a device that a widget would not.
 */
import { type DashboardChip, type DashboardContent, DashboardContentSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { dropDevices } from '../drop-devices.js'
import { dashboardRemovalHook } from '../removal-hook.js'
import { ALICE, BOB, doc, make, tile, type World, world } from './support.js'

const LAMP = 1
const LOCK = 2
const PERSON = 3
const OTHER = 4

const chip = (id: string, over: Partial<DashboardChip> = {}): DashboardChip => ({
  id,
  source: 'device',
  devices: [LAMP],
  ...over,
})

function chipDoc(...chips: readonly DashboardChip[]): DashboardContent {
  const base = doc('Mine', [tile('widget01')])
  return DashboardContentSchema.parse({
    ...base,
    pages: base.pages.map((page) => ({ ...page, chips })),
  })
}

const chipsOf = (content: DashboardContent): readonly DashboardChip[] | undefined =>
  content.pages[0]?.chips

async function stored(w: World, id: string): Promise<DashboardContent> {
  const got = await w.service.get({ caller: ALICE, id })
  if (got.status !== 'ok') throw new Error(got.status)
  return got.dashboard.content
}

describe('a removed device and the chips', () => {
  const content = chipDoc(
    chip('chip0001'),
    chip('chip0002', { source: 'people', devices: [LAMP, PERSON] }),
    chip('chip0003', { source: 'people', devices: [LAMP] }),
    chip('chip0004', { devices: [OTHER] }),
    chip('chip0005', { source: 'forecast', devices: [] }),
  )
  const after = dropDevices(content, new Set([LAMP]))

  it('leaves no chip naming it, and drops only the id of a people chip', () => {
    expect(chipsOf(after)?.map((c) => [c.id, c.devices])).toEqual([
      ['chip0002', [PERSON]],
      ['chip0004', [OTHER]],
      ['chip0005', []],
    ])
    expect(DashboardContentSchema.safeParse(after).success).toBe(true)
  })

  it('adds no chips to a page that had none', () => {
    const plain = dropDevices(doc('Mine', [tile('widget01', LAMP)]), new Set([LAMP]))
    expect(plain.pages[0]).not.toHaveProperty('chips')
  })

  it('leaves every dashboard of the hub, and the revision rises', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP, PERSON] } } })
    const id = await make(
      w,
      ALICE,
      chipDoc(chip('chip0001'), chip('chip0002', { source: 'people', devices: [LAMP, PERSON] })),
    )
    const hook = dashboardRemovalHook(w.service, async () => [])
    expect(await hook.listDeviceData?.()).toEqual([
      { store: 'dashboards', deviceId: LAMP, count: 1 },
      { store: 'dashboards', deviceId: PERSON, count: 1 },
    ])
    expect((await hook.describeDeviceUse?.({ deviceId: PERSON }))?.references).toHaveLength(1)
    expect(
      await hook.onDeviceRemoved?.({ deviceId: LAMP, deletedAt: 1, providerAddonId: 'x' }),
    ).toEqual({ counts: { dashboards: 1 } })
    expect(chipsOf(await stored(w, id))?.map((c) => c.devices)).toEqual([[PERSON]])
    expect(w.service.index.naming(LAMP)).toEqual([])
  })
})

describe('what a chip of a shared dashboard opens', () => {
  it('offers command for tap action, view for the rest, nothing for no chip', async () => {
    const w = await world({
      rights: { alice: { sees: [LAMP, LOCK, PERSON], command: [LAMP] } },
    })
    const id = await make(
      w,
      ALICE,
      chipDoc(
        chip('chip0001', { tap: 'action' }),
        chip('chip0002', { devices: [LOCK], tap: 'explode' }),
        chip('chip0003', { source: 'people', devices: [PERSON], tap: 'action' }),
      ),
    )
    await w.share(id, 'bob', 'view')
    const level = (device: number) => w.service.index.offersOf('bob', device)[0]?.use.level
    expect([level(LAMP), level(LOCK), level(PERSON), level(OTHER)]).toEqual([
      'command',
      'view',
      'view',
      undefined,
    ])
  })
})

describe('who may put a device on a chip', () => {
  it('refuses a device the person does not see', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP] } } })
    const saved = await w.service.create({
      caller: ALICE,
      content: chipDoc(chip('chip0001', { devices: [LOCK] })),
    })
    expect(saved).toEqual({ status: 'refused', code: 'device-not-visible', deviceIds: [LOCK] })
  })

  it('refuses an editor who turns a tap into an action they may not run', async () => {
    const w = await world({
      rights: { alice: { sees: [LOCK] }, bob: { sees: [LOCK] } },
    })
    const id = await make(w, ALICE, chipDoc(chip('chip0001', { devices: [LOCK] })))
    await w.share(id, 'bob', 'edit')
    const saved = await w.service.update({
      caller: BOB,
      id,
      baseRevision: 1,
      content: chipDoc(chip('chip0001', { devices: [LOCK], tap: 'action' })),
    })
    expect(saved).toEqual({ status: 'refused', code: 'device-not-allowed', deviceIds: [LOCK] })
  })
})

describe('duplicate', () => {
  it('drops the chip devices the person who copies cannot see', async () => {
    const w = await world({
      rights: { alice: { sees: [LAMP, LOCK, PERSON] }, bob: { sees: [PERSON] } },
    })
    const id = await make(
      w,
      ALICE,
      chipDoc(
        chip('chip0001', { devices: [LOCK], tap: 'action' }),
        chip('chip0002', { source: 'people', devices: [LAMP, PERSON] }),
      ),
    )
    await w.share(id, 'bob', 'view')
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'Copy' })
    if (copy.status !== 'saved') throw new Error(copy.status)
    expect(chipsOf(copy.dashboard.content)?.map((c) => [c.id, c.devices])).toEqual([
      ['chip0002', [PERSON]],
    ])
    expect(w.service.index.offersOf('bob', LOCK).filter((o) => o.access === 'owner')).toEqual([])
  })
})
