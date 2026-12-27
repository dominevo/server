/** What a slow or a hung source costs the readers. The clock is a fake one. */
import { serviceSource, type IServiceSourceProvider } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestLogger } from '../../app-rules/__tests__/test-logger.js'
import { AddonRoster } from '../addon-roster.js'
import { MOON, NOW, openDoor, person, reading, tidesSource } from './door-world.js'

const caller = person('anna')
const LEVEL = { service: 'tides', item: 'house-1', value: 'level' }
const LIT = { service: 'moon', value: 'lit' }

const never = (): Promise<never> => new Promise(() => undefined)
const after = <T>(ms: number, value: T): Promise<T> =>
  new Promise((resolve) => {
    setTimeout(() => resolve(value), ms)
  })

const moon = serviceSource(MOON, { read: async () => reading({ value: 40 }), now: () => NOW })

/** The answer, and how long it took on the fake clock. */
async function timed<T>(
  ask: () => Promise<T>,
): Promise<{ readonly took: number; readonly value: T }> {
  const start = performance.now()
  const answer = ask().then((value) => ({ value, took: performance.now() - start }))
  await vi.runAllTimersAsync()
  return answer
}

describe('services: a source that is slow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a whole read has one bound, however many parts of it are slow', async () => {
    const slow = tidesSource()
    const source: Partial<IServiceSourceProvider> = {
      describe: async (input) => after(1_500, await slow.describe(input)),
      listItems: async (input) => after(3_000, await slow.listItems(input)),
      read: never,
    }
    const { door } = openDoor(source)
    const { took, value } = await timed(() => door.read({ caller, refs: [LEVEL] }))
    expect(value.answers[0]?.reason).toBe('read-failed')
    expect(took).toBe(5_000)
  })

  it('a hung add-on leaves the others the time to answer', async () => {
    const hung = tidesSource({ describe: never })
    const { door } = openDoor({}, [
      { addonId: 'hung', provider: hung },
      { addonId: 'moon-addon', provider: moon },
    ])
    const { took, value } = await timed(() => door.read({ caller, refs: [LEVEL, LIT] }))
    expect(value.answers.map((answer) => answer.value)).toEqual([2, 40])
    expect(took).toBe(2_000)
  })

  it('one that hung is left alone for a while, then asked again', async () => {
    const describeHung = vi.fn(never)
    const { door, lines } = openDoor({}, [
      { addonId: 'hung', provider: tidesSource({ describe: describeHung }) },
    ])
    const read = () => timed(() => door.read({ caller, refs: [LEVEL, LIT] }))
    expect((await read()).took).toBe(2_000)
    const second = await read()
    expect(second.took).toBe(0)
    // Skipped is not absent: a service nobody offers is still not known.
    expect(second.value.answers.map(({ value, reason }) => value ?? reason)).toEqual([
      2,
      'read-failed',
    ])
    expect(describeHung).toHaveBeenCalledTimes(1)
    expect(lines('warn')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect((await read()).took).toBe(2_000)
    expect(describeHung).toHaveBeenCalledTimes(2)
  })

  it.each([
    'read',
    'listItems',
  ] as const)('a slow `%s` costs its own caller only: the next one is answered', async (slow) => {
    let isSlow = true
    const tides = tidesSource()
    const { door } = openDoor({
      listItems: async (input) =>
        isSlow && slow === 'listItems' ? never() : tides.listItems(input),
      read: async (input) => (isSlow && slow === 'read' ? never() : tides.read(input)),
    })
    const first = await timed(() => door.read({ caller, refs: [LEVEL] }))
    expect(first.took).toBe(5_000)
    expect(first.value.answers[0]?.reason).toBe('read-failed')
    isSlow = false
    const { answers } = await door.read({ caller: person('ben'), refs: [LEVEL] })
    expect(answers[0]?.value).toBe(2)
  })

  it('one that failed at once is asked again at once', async () => {
    let isDown = true
    const { door } = openDoor({
      listItems: async (input) =>
        isDown ? Promise.reject(new Error('boom')) : tidesSource().listItems(input),
    })
    const read = async () => (await door.read({ caller, refs: [LEVEL] })).answers[0]
    expect((await read())?.reason).toBe('read-failed')
    isDown = false
    expect((await read())?.value).toBe(2)
  })

  it('a slow action does not make the reads give up on the source', async () => {
    const { door } = openDoor({ run: never })
    const ask = { caller, service: 'tides', item: 'anna-1', actionId: 'mark', args: { level: 1 } }
    const ran = await timed(() => door.run(ask))
    expect(ran).toEqual({ took: 10_000, value: { status: 'refused', reason: 'failed' } })
    const { answers } = await door.read({ caller, refs: [LEVEL] })
    expect(answers[0]?.value).toBe(2)
  })
})

describe('the roster of the installed add-ons', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('has a bound and is left alone for a while when it hangs; what was known stays', async () => {
    const read = vi.fn<() => Promise<readonly string[]>>(async () => ['off'])
    const { logger, lines } = createTestLogger()
    const roster = new AddonRoster(read, logger)
    expect(await roster.installed(['on'])).toEqual({ addonIds: ['off', 'on'], known: true })
    read.mockImplementation(never)
    const hung = await timed(() => roster.installed([]))
    expect(hung).toEqual({ took: 2_000, value: { addonIds: ['off', 'on'], known: true } })
    expect((await timed(() => roster.installed([]))).took).toBe(0)
    expect(read).toHaveBeenCalledTimes(2)
    expect(lines('warn')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(30_000)
    read.mockResolvedValue([])
    expect(await roster.installed([])).toEqual({ addonIds: [], known: true })
  })

  it('that was never read is not an empty one', async () => {
    const { logger } = createTestLogger()
    const roster = new AddonRoster(async () => Promise.reject(new Error('down')), logger)
    expect(await roster.installed(['on'])).toEqual({ addonIds: ['on'], known: false })
  })
})
