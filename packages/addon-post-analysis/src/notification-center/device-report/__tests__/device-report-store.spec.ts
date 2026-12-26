import { describe, expect, it, vi } from 'vitest'
import { mergeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import { ncRecordKinds } from '../../record-kinds.js'
import type { NcDeviceReportRuleInput } from '../device-report-rule.js'
import { NcDeviceReportStore } from '../device-report-store.js'

function input(deviceId: number, name: string): NcDeviceReportRuleInput {
  return {
    name,
    enabled: true,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1260, endMinute: 1265 }],
      timezone: 'Europe/Berlin',
    },
    deviceId,
    cap: 'energy-system',
    preset: 'energy-summary',
    windowHours: 24,
    attachChart: true,
    targets: [{ targetId: 'phone' }],
    priority: 3,
  }
}

describe('NcDeviceReportStore.disableForDevice', () => {
  it('disables only the enabled rules of that device and logs each with the device tag', async () => {
    const warn = vi.fn()
    const world = makeNcRecords()
    let seq = 0
    const store = new NcDeviceReportStore({
      kind: world.records.kind(ncRecordKinds['device-report-rules']),
      logger: mergeSilentLogger({ warn }),
      newId: () => `r${(seq += 1)}`,
    })
    const a = await store.create(input(5, 'A'), 'u')
    const b = await store.create(input(5, 'B'), 'u')
    await store.setEnabled(b.id, false)
    const c = await store.create(input(6, 'C'), 'u')

    expect(await store.disableForDevice(5)).toEqual([a.id])
    expect(store.get(a.id)?.enabled).toBe(false)
    expect(store.get(c.id)?.enabled).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 5 } }),
    )
    // Idempotent: a second pass finds nothing enabled.
    expect(await store.disableForDevice(5)).toEqual([])
  })
})

function storeOver(world: ReturnType<typeof makeNcRecords>, now: () => number = () => 100) {
  return new NcDeviceReportStore({
    kind: world.records.kind(ncRecordKinds['device-report-rules']),
    logger: mergeSilentLogger({}),
    now,
    newId: () => 'r1',
  })
}

describe('NcDeviceReportStore writes', () => {
  it('a delivered window leaves updatedAt alone; every edit moves it, also within one millisecond', async () => {
    const store = storeOver(makeNcRecords())
    const created = await store.create(input(5, 'A'), 'u')
    expect((await store.markGenerated('r1', 9_000)).updatedAt).toBe(created.updatedAt)
    const first = await store.change('r1', (rule) => ({ ...rule, name: 'B' }))
    const second = await store.change('r1', (rule) => ({ ...rule, name: 'C' }))
    expect([first?.updatedAt, second?.updatedAt]).toEqual([101, 102])
  })

  it('an edit and a stamp made together keep both', async () => {
    const world = makeNcRecords()
    const store = storeOver(world)
    await store.create(input(5, 'A'), 'u')
    await Promise.all([
      store.change('r1', (rule) => ({ ...rule, name: 'B' })),
      store.markGenerated('r1', 9_000),
      store.change('r1', (rule) => ({ ...rule, windowHours: 48 })),
    ])
    const again = storeOver(world)
    await again.load()
    for (const read of [store, again]) {
      expect(read.get('r1')).toMatchObject({ name: 'B', windowHours: 48, generatedAt: 9_000 })
    }
  })

  it('an edit cannot change who the rule is, when it was made or its last window', async () => {
    const store = storeOver(makeNcRecords())
    await store.create(input(5, 'A'), 'u', 'anna')
    await store.markGenerated('r1', 9_000)
    const rule = await store.change('r1', (current) => ({
      ...current,
      id: 'other',
      ownerUserId: 'bob',
      createdBy: 'x',
      createdAt: 1,
      generatedAt: 1,
    }))
    expect(rule).toMatchObject({
      id: 'r1',
      ownerUserId: 'anna',
      createdBy: 'u',
      createdAt: 100,
      generatedAt: 9_000,
    })
  })

  it('keeps a key it does not know through a read and a write', async () => {
    const world = makeNcRecords()
    await storeOver(world).create({ ...input(5, 'A'), fromLater: { a: 1 } }, 'u')
    const store = storeOver(world)
    await store.load()
    await store.setEnabled('r1', false)
    const again = storeOver(world)
    await again.load()
    expect(again.get('r1')).toMatchObject({ enabled: false, fromLater: { a: 1 } })
  })

  it('says that the rules were loaded once, and again only when a row changed', async () => {
    const world = makeNcRecords()
    const rule = await storeOver(world).create(input(5, 'A'), 'u')
    const info = vi.fn()
    const store = new NcDeviceReportStore({
      kind: world.records.kind(ncRecordKinds['device-report-rules']),
      logger: mergeSilentLogger({ info }),
    })
    await store.load()
    await store.load()
    await store.markGenerated(rule.id, 9_000)
    await store.load()
    expect(info).toHaveBeenCalledTimes(1)
    const { id, ...body } = rule
    world.seed('device-report-rules', { id, data: { ...body, name: 'B' } })
    await store.load()
    expect(info).toHaveBeenCalledTimes(2)
    expect(info).toHaveBeenLastCalledWith('device-report rules loaded', { meta: { rules: 1 } })
  })

  it('says whether it was read, and names a row it cannot read', async () => {
    const world = makeNcRecords()
    const store = storeOver(world)
    const { id: _id, ...body } = await store.create(input(5, 'A'), 'u', 'anna')
    world.seed('device-report-rules', { id: 'bad', data: { ...body, windowHours: 0 } })

    const reader = storeOver(world)
    world.failReads(true)
    await reader.load()
    expect(reader.hasLoaded()).toBe(false)
    world.failReads(false)
    await reader.load()
    expect(reader.hasLoaded()).toBe(true)
    expect(reader.list().map((rule) => rule.id)).toEqual(['r1'])
    expect(reader.unreadable()).toEqual([{ id: 'bad', ownerUserId: 'anna' }])
  })
})
