/** The service values an automation holds: asked when they may differ, never on a fixed tick. */
import { describe, expect, it } from 'vitest'
import type { ServiceValueAnswer, ServiceValueRef } from '../../service/refs.js'
import {
  changeConcerns,
  SERVICE_HELD_PAST_MS,
  SERVICE_REREAD_MAX_MS,
  SERVICE_REREAD_MIN_MS,
  ServiceValueDirectory,
  serviceChangeOf,
  serviceRefKey,
} from '../service-values.js'

const HOME: ServiceValueRef = { service: 'weather', item: 'home', value: 'now.temperature' }
const SEA: ServiceValueRef = { ...HOME, item: 'sea' }

function world(freshForMs: number | null) {
  const state = { now: 1_000_000, temperature: 20, down: false, asked: [] as string[][] }
  const answer = (): ServiceValueAnswer => ({
    value: state.temperature,
    quantity: 'temperature',
    display: { unit: 'C', precision: 1 },
    asOfMs: state.now,
    freshUntilMs: freshForMs === null ? null : state.now + freshForMs,
  })
  const directory = new ServiceValueDirectory(
    async (refs) => {
      state.asked.push(refs.map((ref) => ref.item ?? ''))
      if (state.down) throw new Error('the hub is busy')
      return refs.map(answer)
    },
    () => state.now,
  )
  const value = async (ref: ServiceValueRef = HOME) =>
    (await directory.read([ref])).get(serviceRefKey(ref))?.value
  return { state, directory, value }
}

describe('ServiceValueDirectory', () => {
  it('asks once, and again only when the service said that the value may differ', async () => {
    const { state, value } = world(5 * 60_000)
    expect(await value()).toBe(20)
    state.temperature = 25
    state.now += 5 * 60_000 - 1
    expect(await value()).toBe(20)
    expect(state.asked).toHaveLength(1)
    state.now += 1
    expect(await value()).toBe(25)
    expect(state.asked).toHaveLength(2)
  })

  it.each([
    ['a time already past', 0, SERVICE_REREAD_MIN_MS],
    ['no time at all', null, SERVICE_REREAD_MAX_MS],
    ['a time far away', 6 * 60 * 60_000, SERVICE_REREAD_MAX_MS],
  ])('%s is bounded', async (_name, freshForMs, waits) => {
    const { state, value } = world(freshForMs)
    await value()
    state.now += waits - 1
    await value()
    expect(state.asked).toHaveLength(1)
    state.now += 1
    await value()
    expect(state.asked).toHaveLength(2)
  })

  it('a change asks again only for the values it names', async () => {
    const { state, directory } = world(5 * 60_000)
    await directory.read([HOME, SEA])
    expect(directory.changed({ service: 'calendars', item: null })).toBe(false)
    expect(directory.changed({ service: 'weather', item: 'sea' })).toBe(true)
    await directory.read([HOME, SEA])
    expect(state.asked).toEqual([['home', 'sea'], ['sea']])
    expect(directory.changed({ service: 'weather', item: null })).toBe(true)
    await directory.read([HOME, SEA])
    expect(state.asked[2]).toEqual(['home', 'sea'])
  })

  it('a change that comes while a value is being read is not lost', async () => {
    const answers: ((value: number) => void)[] = []
    const directory = new ServiceValueDirectory(
      () =>
        new Promise((resolve) => {
          answers.push((value) =>
            resolve([{ value, quantity: null, display: null, asOfMs: 0, freshUntilMs: 9_000_000 }]),
          )
        }),
      () => 0,
    )
    const first = directory.read([HOME])
    expect(directory.changed({ service: 'weather', item: 'home' })).toBe(true)
    answers[0]?.(1)
    await first
    const second = directory.read([HOME])
    expect(answers).toHaveLength(2)
    answers[1]?.(2)
    expect((await second).get(serviceRefKey(HOME))?.value).toBe(2)
  })

  it('a hub that cannot be asked changes nothing, but not for ever', async () => {
    const { state, value } = world(5 * 60_000)
    await value()
    state.down = true
    state.now += 5 * 60_000
    expect(await value()).toBe(20)
    state.now += SERVICE_HELD_PAST_MS + 1
    expect(await value()).toBeUndefined()
    state.down = false
    expect(await value()).toBe(20)
  })

  it('answers from memory without asking', async () => {
    const { state, directory } = world(5 * 60_000)
    expect(directory.heldOf([HOME]).size).toBe(0)
    await directory.read([HOME])
    state.temperature = 25
    directory.changed({ service: 'weather', item: null })
    expect(directory.heldOf([HOME, SEA]).get(serviceRefKey(HOME))?.value).toBe(20)
    expect(directory.heldOf([SEA]).size).toBe(0)
    state.now += 5 * 60_000 + SERVICE_HELD_PAST_MS + 1
    expect(directory.heldOf([HOME]).size).toBe(0)
    expect(state.asked).toHaveLength(1)
  })

  it('refreshes asked for while one is out are one more read, not a queue', async () => {
    const answers: ((value: number) => void)[] = []
    const directory = new ServiceValueDirectory(
      () =>
        new Promise((resolve) => {
          answers.push((value) =>
            resolve([{ value, quantity: null, display: null, asOfMs: 0, freshUntilMs: 9_000_000 }]),
          )
        }),
      () => 0,
    )
    const asked = [directory.refresh([HOME])]
    for (let i = 0; i < 5; i += 1) {
      directory.changed({ service: 'weather', item: 'home' })
      asked.push(directory.refresh([HOME]))
    }
    expect(answers).toHaveLength(1)
    answers[0]?.(1)
    await expect.poll(() => answers.length).toBe(2)
    answers[1]?.(2)
    await Promise.all(asked)
    expect(answers).toHaveLength(2)
    expect(directory.heldOf([HOME]).get(serviceRefKey(HOME))?.value).toBe(2)
  })

  it('a service that keeps changing holds back nobody who asked for its value', async () => {
    let reads = 0
    const directory: ServiceValueDirectory = new ServiceValueDirectory(
      async () => {
        reads += 1
        await Promise.resolve()
        // it says so again before each of its answers, for as long as anybody would wait
        if (reads < 50) {
          directory.changed({ service: 'weather', item: 'home' })
          void directory.refresh([HOME])
        }
        throw new Error('hub gone')
      },
      () => 0,
    )
    await Promise.all([directory.refresh([HOME]), directory.refresh([HOME])])
    expect(reads).toBeLessThanOrEqual(3)
  })

  it('reads more values than one call takes', async () => {
    const { state, directory } = world(null)
    const refs = Array.from({ length: 40 }, (_, i) => ({ ...HOME, item: `place-${i}` }))
    expect((await directory.read(refs)).size).toBe(40)
    expect(state.asked.map((batch) => batch.length)).toEqual([32, 8])
  })
})

describe('service.changed', () => {
  it('is read only when it names a service', () => {
    expect(serviceChangeOf({ service: 'weather' })).toEqual({ service: 'weather', item: null })
    expect(serviceChangeOf({ item: 'home' })).toBeNull()
    expect(serviceChangeOf(undefined)).toBeNull()
  })

  it('moves a value of all the items together, whichever item it names', () => {
    const all: ServiceValueRef = { service: 'calendars', value: 'event.now' }
    expect(changeConcerns({ service: 'calendars', item: 'work' }, all)).toBe(true)
    expect(changeConcerns({ service: 'weather', item: 'work' }, all)).toBe(false)
  })

  it('moves the value of every item when it names none', () => {
    const cove: ServiceValueRef = { service: 'tides', item: 'cove', value: 'level' }
    expect(changeConcerns({ service: 'tides', item: null }, cove)).toBe(true)
  })
})
