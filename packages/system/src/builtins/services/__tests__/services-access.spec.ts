import type { CapCaller, ServiceArgs } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ADMIN, ADMIN_TOKEN, FEATURE, openDoor, person, WARDEN } from './door-world.js'

const anna = person('anna')

function level(item?: string) {
  return { service: 'tides', value: 'level', ...(item === undefined ? {} : { item }) }
}

async function readOne(caller: CapCaller, item: string) {
  const { answers } = await openDoor().door.read({ caller, refs: [level(item)] })
  return answers[0]
}

async function runAs(
  door: ReturnType<typeof openDoor>['door'],
  caller: CapCaller,
  item: string,
  actionId: string,
) {
  const args: ServiceArgs = actionId === 'mark' ? { level: 7.25 } : {}
  return door.run({ caller, service: 'tides', item, actionId, args })
}

describe('services: what an add-on keeps for one person', () => {
  const asOwner = async (userId: string, item: string) => {
    const { door, calls } = openDoor()
    const { answers } = await Reflect.apply(door.readForOwner, door, [
      { userId, refs: [level(item)], callerAddonId: 'pipeline-analytics' },
    ])
    return { reason: answers[0]?.reason, value: answers[0]?.value, calls }
  }

  it('is read as that person: the house, their own items, and nobody else’s', async () => {
    expect((await asOwner('anna', 'house-1')).value).toBe(2)
    expect((await asOwner('anna', 'anna-1')).value).toBe(2)
    expect((await asOwner('anna', 'bruno-1')).reason).toBe('not-visible')
    expect((await asOwner('anna', 'anna-gone')).reason).toBe('item-removed')
  })

  it.each([
    'carla',
    'dario',
    'nobody',
  ])('%s lacks the feature, is switched off or is gone: the service is not asked', async (userId) => {
    const { reason, calls } = await asOwner(userId, 'house-1')
    expect(reason).toBe('not-visible')
    expect(calls).toEqual([])
  })

  it('nobody who signed in reads as somebody else, not even an administrator', async () => {
    const { door, calls } = openDoor()
    for (const caller of [anna, ADMIN, ADMIN_TOKEN]) {
      const input = { caller, userId: 'anna', refs: [level('anna-1')] }
      await expect(
        Reflect.apply(door.readForOwner, door, [{ ...input, callerAddonId: 'pipeline-analytics' }]),
      ).rejects.toThrow(/only the notification centre/)
    }
    expect(calls).toEqual([])
  })
})

describe('services: who may run what', () => {
  const warden = person('anna', [FEATURE, WARDEN])
  const DONE = { status: 'done' }
  const NO = { status: 'refused', reason: 'not-allowed' }

  it.each<[string, CapCaller, string, string, object]>([
    ['an action that says nothing, on the house', anna, 'house-1', 'mark', NO],
    ['… on their own item', anna, 'anna-1', 'mark', DONE],
    ['… an administrator, on the house', ADMIN, 'house-1', 'mark', DONE],
    ['… an administrator’s token, on the house', ADMIN_TOKEN, 'house-1', 'mark', DONE],
    ['a feature they lack, on their own item', anna, 'anna-1', 'warn', NO],
    ['a feature they hold, on the house', warden, 'house-1', 'warn', DONE],
    ['a feature, an administrator', ADMIN, 'house-1', 'warn', DONE],
    ['administrators only, on their own item', warden, 'anna-1', 'reset', NO],
    ['administrators only, an administrator', ADMIN, 'house-1', 'reset', DONE],
  ])('%s', async (_case, caller, item, actionId, expected) => {
    const { door, calls } = openDoor()
    expect(await runAs(door, caller, item, actionId)).toEqual(expected)
    expect(calls.filter(({ verb }) => verb === 'run')).toHaveLength(expected === DONE ? 1 : 0)
  })

  it('a call with no person behind it runs nothing', async () => {
    const { door, calls } = openDoor()
    const input = { service: 'tides', item: 'house-1', actionId: 'mark', args: { level: 1 } }
    await expect(Reflect.apply(door.run, door, [input])).rejects.toThrow(/person/)
    expect(calls).toEqual([])
  })

  it('a reader is told of the actions they could run, and which are not for the house', async () => {
    const actionsFor = async (caller: CapCaller) => {
      const { services } = await openDoor().door.describe({ caller })
      return services[0]?.actions.map(({ id, houseAdminOnly }) => [id, houseAdminOnly])
    }
    expect(await actionsFor(anna)).toEqual([['mark', true]])
    expect(await actionsFor(warden)).toEqual([
      ['mark', true],
      ['warn', false],
    ])
    expect(await actionsFor(ADMIN)).toEqual([
      ['mark', true],
      ['warn', false],
      ['reset', true],
    ])
  })

  it('every run is in the log: who, what and how it ended, never what was given', async () => {
    const { door, lines } = openDoor({
      run: async ({ item }) =>
        item === 'anna-1'
          ? { status: 'refused', message: 'no 7.25 there' }
          : Promise.reject(new Error('cannot do 7.25')),
    })
    await runAs(door, anna, 'anna-1', 'mark')
    await runAs(door, ADMIN, 'house-1', 'mark')
    await runAs(door, anna, 'house-1', 'mark')
    await runAs(door, anna, 'bruno-1', 'made-up-7.25')
    await door.run({ caller: anna, service: 'made-up-7.25', actionId: 'x' })
    await expect(runAs(door, { ...anna, shareView: true }, 'house-1', 'mark')).rejects.toThrow()
    const said = lines('info').filter((line) => line.includes('action'))
    const facts = [
      ['anna', 'tides', 'mark', 'refused'],
      ['root', 'tides', 'mark', 'failed'],
      ['anna', 'tides', 'mark', 'not-allowed'],
      ['anna', 'tides', null, 'not-visible'],
      ['anna', null, null, 'not-visible'],
      ['anna', null, null, 'forbidden'],
    ]
    expect(said).toHaveLength(facts.length)
    facts.forEach(([by, service, action, outcome], at) => {
      expect(said[at]).toContain(JSON.stringify({ by, service, action, outcome }))
    })
    expect([...lines('info'), ...lines('warn')].join()).not.toMatch(/7\.25|house-1|anna-1/)
  })
})

describe('services: who may read what', () => {
  it('a person reads the house’s items and their own', async () => {
    expect(await readOne(anna, 'house-1')).toMatchObject({ value: 2 })
    expect(await readOne(anna, 'anna-1')).toMatchObject({ value: 2 })
  })

  it('another person’s item is answered exactly like one that never was', async () => {
    const theirs = await readOne(anna, 'bruno-1')
    expect(theirs).toMatchObject({ value: null, reason: 'not-visible' })
    expect(await readOne(anna, 'never-was')).toEqual(theirs)
    // A removed item of somebody else is not told either.
    expect(await readOne(anna, 'bruno-gone')).toEqual(theirs)
  })

  it('an administrator does not see a person’s item either', async () => {
    expect(await readOne(ADMIN, 'anna-1')).toMatchObject({ reason: 'not-visible' })
    expect(await readOne(ADMIN, 'house-1')).toMatchObject({ value: 2 })
  })

  it('a token of an administrator is not that person: the house’s items alone', async () => {
    expect(await readOne(ADMIN, 'root-1')).toMatchObject({ value: 2 })
    expect(await readOne(ADMIN_TOKEN, 'root-1')).toMatchObject({ reason: 'not-visible' })
    expect(await readOne(ADMIN_TOKEN, 'house-1')).toMatchObject({ value: 2 })
    const { door, calls } = openDoor()
    const { items } = await door.listItems({ caller: ADMIN_TOKEN, service: 'tides' })
    expect(items?.map(({ id }) => id)).toEqual(['house-1'])
    expect(await runAs(door, ADMIN_TOKEN, 'root-1', 'mark')).toEqual({
      status: 'refused',
      reason: 'not-visible',
    })
    expect(calls.map(({ input }) => input)).toMatchObject([
      { forUserId: null },
      { forUserId: null },
    ])
  })

  it('the source is never asked for an item the caller may not see', async () => {
    const { door, calls } = openDoor()
    await door.read({ caller: anna, refs: [level('bruno-1'), level('house-1')] })
    await door.readList({ caller: anna, ref: { service: 'tides', item: 'bruno-1', list: 'next' } })
    await door.run({ caller: anna, service: 'tides', item: 'bruno-1', actionId: 'mark', args: {} })
    const asked = calls.filter(({ verb }) => verb !== 'listItems')
    expect(asked).toEqual([
      {
        verb: 'read',
        input: {
          service: 'tides',
          forUserId: 'anna',
          refs: [{ item: 'house-1', value: 'level', args: {} }],
        },
      },
    ])
  })

  it('a removed item says so to who could see it', async () => {
    for (const item of ['house-gone', 'anna-gone']) {
      expect(await readOne(anna, item)).toMatchObject({ value: null, reason: 'item-removed' })
    }
  })

  it('without the feature the source is not asked at all', async () => {
    const { door, calls } = openDoor()
    const caller = person('anna', ['other.view'])
    const { answers } = await door.read({ caller, refs: [level('house-1')] })
    const list = await door.readList({
      caller,
      ref: { service: 'tides', item: 'house-1', list: 'next' },
    })
    const items = await door.listItems({ caller, service: 'tides' })
    const run = await door.run({
      caller,
      service: 'tides',
      item: 'house-1',
      actionId: 'mark',
      args: { level: 1 },
    })
    expect([answers[0]?.reason, list.reason, items.reason]).toEqual(Array(3).fill('not-visible'))
    expect(run).toEqual({ status: 'refused', reason: 'not-visible' })
    expect((await door.describe({ caller })).services).toEqual([])
    expect(calls).toEqual([])
  })

  it('the list of items says whose they are, never a user id', async () => {
    const { items } = await openDoor().door.listItems({ caller: anna, service: 'tides' })
    expect(items).toEqual([
      { id: 'house-1', name: 'Harbour', owner: 'house', timeZone: 'Europe/Rome' },
      { id: 'anna-1', name: 'Cove', owner: 'mine' },
    ])
  })

  it.each<[string, CapCaller]>([
    ['a phone or watch credential', { userId: 'anna', isAdmin: false, deviceBinding: 7 }],
    ['an administrator’s phone', { userId: 'root', isAdmin: true, deviceBinding: 7 }],
    ['a share link', { ...anna, shareView: true }],
    ['a token that is nobody', { userId: 'anna', isAdmin: false }],
    ['an empty user', { ...ADMIN, userId: '' }],
  ])('%s is refused by every method', async (_who, caller) => {
    const { door, calls } = openDoor()
    const asks = [
      door.describe({ caller }),
      door.listItems({ caller, service: 'tides' }),
      door.read({ caller, refs: [level('house-1')] }),
      door.readList({ caller, ref: { service: 'tides', item: 'house-1', list: 'next' } }),
      door.run({ caller, service: 'tides', item: 'house-1', actionId: 'mark', args: {} }),
    ]
    const settled = await Promise.allSettled(asks)
    expect(settled.map(({ status }) => status)).toEqual(Array(5).fill('rejected'))
    expect(calls).toEqual([])
  })
})
