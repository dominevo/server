/** What the page of one device is asked for, and what a failed read leaves out (planning#1422). */

import { type CapCaller, DeviceType, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { type HeroPageReaderDeps, heroPageReader } from '../hero-page-reader.js'

const warn = vi.fn()
const quiet = (): void => undefined
const logger: IScopedLogger = {
  debug: quiet,
  info: quiet,
  warn,
  error: quiet,
  child: () => logger,
  withTags: () => logger,
}
const reader = (part: Partial<HeroPageReaderDeps> = {}) =>
  heroPageReader({
    logger,
    linkedDoor: async () => ({ id: 9, name: 'Sample contact' }),
    usersWhoSee: async (_deviceId, userIds) => userIds.filter((id) => id === 'alice'),
    slice: async () => ({ entryOpen: true, lastChangedAt: 1 }),
    fanPresets: async () => [{ id: 'p1', name: 'Night' }],
    sirenOptions: async () => Promise.reject(new Error('camera away')),
    dishwasherPrograms: async () => [{ key: 'Eco50', name: 'Eco 50' }],
    ...part,
  })
const alice: CapCaller = { userId: 'alice', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }
const lock = { deviceId: 7, type: DeviceType.Lock, caps: ['lock-control'], caller: alice }
const seen = { deviceId: 9, name: 'Sample contact', open: true }

describe('hero page reader', () => {
  it("reads the linked door's own contact", async () => {
    expect(await reader()(lock)).toEqual({ lockDoor: seen })
  })

  it('a contact that cannot be read is linked with an unknown reading, never closed', async () => {
    const slice = async (): Promise<unknown> => Promise.reject(new Error('gone'))
    expect(await reader({ slice })(lock)).toEqual({
      lockDoor: { ...seen, open: null },
    })
  })

  it('no link is an answer; a link that could not be looked up is not', async () => {
    expect(await reader({ linkedDoor: async () => null })(lock)).toEqual({ lockDoor: null })
    const failing = reader({ linkedDoor: async () => Promise.reject(new Error('store')) })
    expect(await failing(lock)).toEqual({})
  })

  it('a failed read is logged with the device and leaves its part out', async () => {
    warn.mockClear()
    expect(
      await reader()({ deviceId: 8, type: DeviceType.Siren, caps: ['siren'], caller: alice }),
    ).toEqual({})
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: 8 } })
  })

  it('an administrator and a person who may see the contact get its name and reading', async () => {
    for (const caller of [alice, admin])
      expect(await reader()({ ...lock, caller })).toEqual({ lockDoor: seen })
  })

  it.each([
    ['a person who may not see the contact', bob, {}],
    ['a call that carries nobody', null, {}],
    ['a share link', { ...admin, shareView: true as const }, {}],
    [
      'a person whose access could not be read',
      alice,
      { usersWhoSee: async () => Promise.reject(new Error('away')) },
    ],
  ])('%s is told of no linked door, and it is not read for them', async (_who, caller, part) => {
    const slice = vi.fn(async () => ({ entryOpen: true, lastChangedAt: 1 }))
    expect(await reader({ slice, ...part })({ ...lock, caller })).toEqual({ lockDoor: null })
    expect(slice).not.toHaveBeenCalled()
  })

  it("reads the names of a dishwasher's programmes, and serves the page without them", async () => {
    const dish = { deviceId: 6, type: DeviceType.Dishwasher, caps: ['dishwasher'], caller: alice }
    expect(await reader()(dish)).toEqual({
      dishwasherPrograms: [{ key: 'Eco50', name: 'Eco 50' }],
    })
    const dishwasherPrograms = async () => Promise.reject(new Error('away'))
    expect(await reader({ dishwasherPrograms })(dish)).toEqual({})
  })

  it('a part that does not answer in time does not hold the page', async () => {
    vi.useFakeTimers()
    try {
      const siren = { deviceId: 8, type: DeviceType.Siren, caps: ['siren'], caller: alice }
      const answer = reader({ sirenOptions: () => new Promise(() => undefined) })(siren)
      await vi.advanceTimersByTimeAsync(3000)
      expect(await answer).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })
})
