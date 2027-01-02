/**
 * What needs a hand (planning#1667): the total is true whatever the bound, what was not read is
 * never a count, and nobody learns of a device they do not see.
 */
import {
  DEVICE_LIVENESS_HOLDOFF_MS,
  type DeviceAttentionFamily,
  DeviceAttentionSchema,
  SYSTEM_WIDGET_ROWS_MAX,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  battery,
  consumables,
  DAY,
  MINUTE,
  NOW,
  offlineFor,
  online,
  STANDING,
  type TestDevice,
  world,
  type WorldOptions,
} from './health-world.js'

type Input = Omit<
  Parameters<ReturnType<typeof world>['provider']['getDeviceAttention']>[0],
  'caller'
>
const ask = async (options: WorldOptions, input: Input = {}) => {
  const { provider, caller } = world(options)
  const answer = await provider.getDeviceAttention({ ...input, caller })
  return DeviceAttentionSchema.parse(answer)
}
function read(family: DeviceAttentionFamily | null) {
  if (family?.state !== 'read') throw new Error('the family was not read')
  return family
}

describe('low batteries', () => {
  const devices: TestDevice[] = [
    { id: 1, name: 'Door', slices: battery(18) },
    { id: 2, name: 'Window', slices: battery(4) },
    { id: 3, name: 'Smoke', slices: battery(100, { level: 0, binary: true }) },
    { id: 4, name: 'Gate', slices: battery(45) },
    { id: 5, name: 'Silent', slices: battery(null) },
    { id: 6, name: 'Never', slices: battery(3, { lastUpdated: 0 }) },
    { id: 7, name: 'Bound only', slices: { battery: null } },
    { id: 8, name: 'Lamp', slices: { 'device-status': online } },
  ]

  it('judges at the threshold of the notifications, worst first, the unread ones apart', async () => {
    const family = read((await ask({ devices })).families.batteries)
    expect(family.threshold).toBe(20)
    expect(family.rows.map(({ name, level, word }) => [name, level?.value ?? null, word])).toEqual([
      ['Smoke', null, 'low'],
      ['Window', 4, 'low'],
      ['Door', 18, 'low'],
    ])
    expect([family.total, family.unread]).toEqual([3, 3])
  })

  it('judges at the threshold it is given', async () => {
    const at = async (batteryPercent: number) =>
      read((await ask({ devices }, { batteryPercent })).families.batteries)
    expect((await at(10)).total).toBe(2)
    expect((await at(50)).total).toBe(4)
  })

  it('says since when only at the threshold the notification was raised at', async () => {
    const standing = { ...STANDING, batteries: [{ deviceId: 2, since: NOW - DAY }] }
    const since = async (input: Input) =>
      read((await ask({ devices, standing }, input)).families.batteries).rows.find(
        ({ deviceId }) => deviceId === 2,
      )?.since
    expect(await since({})).toBe(NOW - DAY)
    expect(await since({ batteryPercent: 10 })).toBeNull()
  })

  it('holds an open one through the hysteresis, as the notification does', async () => {
    const one = [{ id: 1, slices: battery(23) }]
    const standing = { ...STANDING, batteries: [{ deviceId: 1, since: 1 }] }
    expect(read((await ask({ devices: one })).families.batteries).total).toBe(0)
    expect(read((await ask({ devices: one, standing })).families.batteries).total).toBe(1)
  })

  it('makes up no threshold: unread without one, read with one', async () => {
    for (const standing of ['throws', 'hangs', null] as const) {
      const { families } = await ask({ devices, standing })
      expect(families.batteries).toEqual({ state: 'unread' })
      expect(read(families.offline).total).toBe(0)
    }
    const given = await ask({ devices, standing: 'throws' }, { batteryPercent: 20 })
    expect(read(given.families.batteries).total).toBe(3)
  })

  it('keeps the last level of a device that is offline', async () => {
    const slices = { ...battery(5), ...offlineFor(DAY) }
    const { families } = await ask({ devices: [{ id: 1, slices }] })
    expect([read(families.batteries).total, read(families.offline).total]).toEqual([1, 1])
  })
})

describe('consumables', () => {
  const devices: TestDevice[] = [
    {
      id: 1,
      name: 'Vacuum',
      slices: consumables(
        { key: 'filter', level: 15 },
        { key: 'brush', level: 16 },
        { key: 'mop', level: 80, status: 'replace' },
        { key: 'water', kind: 'supply', level: 0, status: 'empty' },
        { key: 'dust', kind: 'waste', level: 97, status: 'full' },
        { key: 'soap', kind: 'supply', level: 9, status: 'low' },
        { key: 'mute', level: null, status: null },
      ),
    },
    { id: 2, name: 'Told nothing', slices: { consumables: null } },
  ]

  it('gives a row to each one that is low or full, the verdicts first', async () => {
    const family = read((await ask({ devices })).families.consumables)
    expect(family.rows.map(({ item, word }) => [item?.key, word])).toEqual([
      ['dust', 'full'],
      ['mop', 'replace'],
      ['water', 'empty'],
      ['soap', 'low'],
      ['filter', 'low'],
    ])
    expect([family.total, family.unread]).toEqual([5, 2])
  })

  it('takes since from the episode of the same threshold only', async () => {
    const open = (thresholdPercent: number) => ({
      ...STANDING,
      consumables: [{ deviceId: 1, key: 'filter', thresholdPercent, since: 77 }],
    })
    const since = async (threshold: number) =>
      read((await ask({ devices, standing: open(threshold) })).families.consumables).rows.find(
        ({ item }) => item?.key === 'filter',
      )?.since
    expect([await since(15), await since(30)]).toEqual([77, null])
  })
})

describe('a consumable that can be marked as replaced', () => {
  const devices: TestDevice[] = [
    {
      id: 1,
      name: 'Vacuum',
      slices: consumables(
        { key: 'filter', level: 3, resettable: true },
        { key: 'brush', level: 4, resettable: false },
        { key: 'mop', level: 5 },
        { key: 'odd', level: 6, resettable: 'yes' },
      ),
    },
    { id: 2, name: 'Door', slices: battery(2) },
  ]
  const told = async (options: WorldOptions) => {
    const { families } = await ask({ ...options, devices })
    return read(families.consumables).rows.map(({ item }) => [item?.key, item?.resettable])
  }

  it('tells an administrator what the device says, and nothing where it says nothing', async () => {
    expect(await told({})).toEqual([
      ['filter', true],
      ['brush', false],
      ['mop', undefined],
      ['odd', undefined],
    ])
  })

  it('tells nobody else: the key is not in the answer at all', async () => {
    expect(await told({ sees: [1, 2] })).toEqual([
      ['filter', undefined],
      ['brush', undefined],
      ['mop', undefined],
      ['odd', undefined],
    ])
    expect(JSON.stringify(await ask({ devices, sees: [1, 2] }))).not.toContain('resettable')
  })

  it('never gives one to a battery', async () => {
    const { families } = await ask({ devices })
    expect(read(families.batteries).rows.map(({ item }) => item)).toEqual([null])
  })

  it('is not told in the summary of the system', async () => {
    const { provider, caller } = world({ devices })
    expect(JSON.stringify(await provider.getSystemSummary({ caller }))).not.toContain('resettable')
  })
})

describe('devices offline', () => {
  it('counts an outage that held, the longest first; an unknown one apart', async () => {
    const devices: TestDevice[] = [
      { id: 1, name: 'Short', slices: offlineFor(DEVICE_LIVENESS_HOLDOFF_MS - 1) },
      { id: 2, name: 'Hour', slices: offlineFor(60 * MINUTE) },
      { id: 3, name: 'Days', slices: offlineFor(3 * DAY) },
      { id: 4, name: 'Part', parentDeviceId: 3, slices: offlineFor(DAY) },
      {
        id: 5,
        name: 'Not told',
        slices: { 'device-status': { online: false, lastChangedAt: 1, unknown: true } },
      },
      {
        id: 9,
        name: 'Assumed',
        slices: { 'device-status': { online: true, lastChangedAt: 1, presumed: true } },
      },
      { id: 6, name: 'No state' },
      { id: 7, name: 'Group', type: 'container' },
      { id: 8, name: 'Off', disabled: true, slices: offlineFor(DAY) },
    ]
    const family = read((await ask({ devices })).families.offline)
    expect(family.rows.map(({ name, since }) => [name, since])).toEqual([
      ['Days', NOW - 3 * DAY],
      ['Hour', NOW - 60 * MINUTE],
    ])
    expect([family.total, family.unread]).toEqual([2, 3])
  })
})

describe('what is not an outage', () => {
  const asleep = {
    battery: { level: 80, lastUpdated: 1, sleeping: true },
    'device-status': online,
  }

  it('a battery device that sleeps: it stays online, however long it is silent', async () => {
    const { offline } = (await ask({ devices: [{ id: 1, slices: asleep }] })).families
    expect(read(offline)).toMatchObject({ total: 0, unread: 0 })
  })

  it('but one that left while asleep is offline, as the notification says', async () => {
    const slices = { ...asleep, ...offlineFor(DAY) }
    const { offline } = (await ask({ devices: [{ id: 1, slices }] })).families
    expect(read(offline).total).toBe(1)
  })

  it('a device somebody disabled is in no family', async () => {
    const slices = { ...battery(1), ...offlineFor(DAY), ...{ consumables: null } }
    const { families } = await ask({ devices: [{ id: 1, disabled: true, slices }] })
    for (const family of [families.batteries, families.consumables, families.offline]) {
      expect(read(family)).toMatchObject({ total: 0, unread: 0 })
    }
  })
})

describe('who is told what', () => {
  const devices: TestDevice[] = [
    { id: 1, name: 'Mine', areaId: 'hall', slices: battery(5) },
    { id: 2, name: 'Secret safe', areaId: 'attic', slices: battery(1) },
    { id: 3, name: 'Secret silent', slices: battery(null) },
    { id: 4, name: 'Secret gone', slices: offlineFor(DAY) },
    { id: 5, name: 'Secret vacuum', slices: consumables({ key: 'filter', level: 1 }) },
    { id: 6, name: 'Child', parentDeviceId: 2, slices: battery(9) },
  ]

  it('counts and names, for a restricted person, only what they see', async () => {
    const answer = await ask({ devices, sees: [1, 6] })
    const { batteries, consumables: items, offline } = answer.families
    expect([read(batteries).total, read(batteries).unread]).toEqual([2, 0])
    expect([read(items).total, read(items).unread]).toEqual([0, 0])
    expect([read(offline).total, read(offline).unread]).toEqual([0, 0])
    expect(read(batteries).rows.map(({ name, place }) => [name, place])).toEqual([
      ['Mine', 'Hall'],
      // The device it belongs to is not theirs: not even its name is told.
      ['Child', null],
    ])
    expect(JSON.stringify(answer)).not.toMatch(/Secret|Attic/)
  })

  it('tells an administrator all of it', async () => {
    const { families } = await ask({ devices })
    expect([read(families.batteries).total, read(families.batteries).unread]).toEqual([3, 1])
    expect(read(families.batteries).rows.find(({ name }) => name === 'Child')?.place).toBe(
      'Secret safe',
    )
  })
})

describe('bounds and sources', () => {
  const many = (count: number, name: string): TestDevice[] =>
    Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      name,
      slices: {
        ...battery(i % 20),
        ...offlineFor(DAY),
        consumables: { items: [{ key: 'filter', label: name, level: 1 }] },
      },
    }))

  it('cuts the rows and keeps the true total', async () => {
    const { families } = await ask({ devices: many(130, 'D') }, { limit: 7 })
    const family = read(families.batteries)
    expect([family.total, family.rows.length]).toEqual([130, 7])
    expect(family.rows.every(({ level }) => level?.value === 0)).toBe(true)
  })

  it('stays small at its worst: every list full of the longest names', async () => {
    const answer = await ask({ devices: many(400, 'à'.repeat(500)) })
    const { batteries } = answer.families
    expect([read(batteries).total, read(batteries).rows.length]).toEqual([
      400,
      SYSTEM_WIDGET_ROWS_MAX,
    ])
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(160_000)
  })

  it('answers the families asked for alone', async () => {
    const { families } = await ask({ devices: many(1, 'D') }, { families: ['offline'] })
    expect([families.batteries, families.consumables]).toEqual([null, null])
    expect(read(families.offline).total).toBe(1)
  })

  it('says unread, not empty, when the house could not be read', async () => {
    const { families, checkedAt, freshUntil } = await ask({ houseFails: true })
    expect(Object.values(families)).toEqual([
      { state: 'unread' },
      { state: 'unread' },
      { state: 'unread' },
    ])
    expect([checkedAt, freshUntil > checkedAt]).toEqual([NOW, true])
  })
})
