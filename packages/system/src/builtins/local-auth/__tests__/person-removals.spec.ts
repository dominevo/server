/** What a deleted person leaves behind goes, however often it takes and whatever stops half way. */
import { createRecordsAccess, type IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSecrets } from '../../../auth/__tests__/fake-secrets.js'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { personRemovalRecordKinds } from '../person-removal-record-kinds.js'
import { PersonRemovals, type RemovalStep } from '../person-removals.js'

const MINUTE = 60_000

interface Line {
  readonly level: string
  readonly message: string
}

function recordingLogger(lines: Line[]): IScopedLogger {
  const at = (level: string) => (message: string) => void lines.push({ level, message })
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

async function makeRows() {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: world.transportFor('local-auth'),
    secrets: fakeSecrets(),
  })
  await records.declare(personRemovalRecordKinds)
  return records.kind(personRemovalRecordKinds['person-removals'])
}

describe('PersonRemovals', () => {
  let rows: Awaited<ReturnType<typeof makeRows>>
  let people: Set<string>
  let lines: Line[]
  let now = 0

  beforeEach(async () => {
    rows = await makeRows()
    people = new Set(['anna', 'marco'])
    lines = []
    now = 1_000_000
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const removalsWith = (
    steps: (userId: string) => readonly RemovalStep[],
    exists: (userId: string) => Promise<boolean> = async (userId) => people.has(userId),
  ) =>
    new PersonRemovals({
      rows,
      steps,
      exists,
      logger: recordingLogger(lines),
      now: () => now,
    })
  const drop = (userId: string) => async () => void people.delete(userId)
  const left = async () =>
    (await rows.query({ order: 'id', limit: 100 })).records.map(({ id, data }) => [id, data.left])

  it('runs every step, also after one that failed, and repeats only that one until it ends', async () => {
    const sessions = vi.fn(async () => undefined)
    const accounts = vi.fn(async () => undefined)
    accounts.mockRejectedValueOnce(new Error('not up yet'))
    accounts.mockRejectedValueOnce(new Error('not up yet'))
    const removals = removalsWith(() => [
      ['accounts', accounts],
      ['sessions', sessions],
    ])
    await removals.remove('anna', drop('anna'))
    expect(sessions).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([['anna', ['accounts']]])

    now += MINUTE
    await removals.tick()
    now += 2 * MINUTE
    await removals.tick()
    expect(accounts).toHaveBeenCalledTimes(3)
    expect(sessions).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([])
    now += 60 * MINUTE
    await removals.tick()
    expect(accounts).toHaveBeenCalledTimes(3)
  })

  it('goes on after a restart', async () => {
    const down = removalsWith(() => [['accounts', () => Promise.reject(new Error('down'))]])
    await down.remove('anna', drop('anna'))
    const accounts = vi.fn(async () => undefined)
    await removalsWith(() => [['accounts', accounts]]).resume()
    expect(accounts).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([])
  })

  it('is written down before the person goes: a hub that stops in between still finishes', async () => {
    const accounts = vi.fn(async () => undefined)
    let seen: unknown = null
    await removalsWith(() => [['accounts', accounts]]).remove('anna', async () => {
      seen = await left()
      people.delete('anna')
    })
    expect(seen).toEqual([['anna', ['accounts']]])
  })

  it('nothing goes of a person who could not be deleted, now or after a restart', async () => {
    const accounts = vi.fn(async () => undefined)
    const removals = removalsWith(() => [['accounts', accounts]])
    await expect(
      removals.remove('anna', () => Promise.reject(new Error('the last administrator'))),
    ).rejects.toThrow('the last administrator')
    expect(await left()).toEqual([])

    // The hub stopped after the note and before the deletion: the person is still there.
    await rows.put({ id: 'marco', data: { left: ['accounts'], since: now } })
    await removals.resume()
    expect(accounts).not.toHaveBeenCalled()
    expect(await left()).toEqual([])
  })

  it('goes on after a restart also when the notes cannot be read at first', async () => {
    await rows.put({ id: 'gone', data: { left: ['accounts'], since: now } })
    const accounts = vi.fn(async () => undefined)
    const exists = vi.fn(async () => false)
    exists.mockRejectedValueOnce(new Error('not up yet'))
    exists.mockRejectedValueOnce(new Error('not up yet'))
    const removals = removalsWith(() => [['accounts', accounts]], exists)
    await expect(removals.resume()).rejects.toThrow('not up yet')
    await expect(removals.tick()).rejects.toThrow('not up yet')
    expect(accounts).not.toHaveBeenCalled()

    await removals.tick()
    expect(accounts).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([])
    // Read to the end once: from here on only what is due.
    await removals.tick()
    expect(exists).toHaveBeenCalledTimes(3)
  })

  it('one note that cannot be judged does not hold the ones before it', async () => {
    await rows.put({ id: 'a-gone', data: { left: ['accounts'], since: now } })
    await rows.put({ id: 'b-unread', data: { left: ['accounts'], since: now } })
    const accounts = vi.fn(async (_userId: string) => undefined)
    const removals = removalsWith(
      (userId) => [['accounts', () => accounts(userId)]],
      async (userId) => {
        if (userId === 'b-unread') throw new Error('not up yet')
        return false
      },
    )
    await expect(removals.resume()).rejects.toThrow('not up yet')
    expect(accounts.mock.calls).toEqual([['a-gone']])
    expect(await left()).toEqual([['b-unread', ['accounts']]])
  })

  it('a deletion that fails after the person is gone still takes what is theirs', async () => {
    const accounts = vi.fn(async () => undefined)
    const removals = removalsWith(() => [['accounts', accounts]])
    await removals.resume()
    const failing = async () => {
      people.delete('anna')
      throw new Error('gone, and then it failed')
    }
    await expect(removals.remove('anna', failing)).rejects.toThrow('gone, and then it failed')
    expect(await left()).toEqual([['anna', ['accounts']]])

    await removals.tick()
    expect(accounts).toHaveBeenCalledTimes(1)
    expect(await left()).toEqual([])
  })

  it('a failed deletion keeps the note while nobody can say whether the person is there', async () => {
    const accounts = vi.fn(async () => undefined)
    const exists = vi.fn(async (userId: string) => people.has(userId))
    const removals = removalsWith(() => [['accounts', accounts]], exists)
    await removals.resume()
    exists.mockRejectedValueOnce(new Error('unread'))
    await expect(
      removals.remove('anna', () => Promise.reject(new Error('the last administrator'))),
    ).rejects.toThrow('the last administrator')
    expect(await left()).toEqual([['anna', ['accounts']]])

    // Read again later: the person is there, so the note goes and nothing of theirs does.
    await removals.tick()
    expect(accounts).not.toHaveBeenCalled()
    expect(await left()).toEqual([])
  })

  it('reading the notes leaves alone a deletion that is under way', async () => {
    const accounts = vi.fn(async () => undefined)
    accounts.mockRejectedValueOnce(new Error('not up yet'))
    const removals = removalsWith(() => [['accounts', accounts]])
    let during: unknown = null
    await removals.remove('anna', async () => {
      await removals.resume()
      during = await left()
      people.delete('anna')
    })
    expect(during).toEqual([['anna', ['accounts']]])
    expect(await left()).toEqual([['anna', ['accounts']]])
  })

  it('a step that never answers does not hold the deletion, and is tried again', async () => {
    vi.useFakeTimers()
    const accounts = vi.fn(async () => undefined)
    accounts.mockImplementationOnce(() => new Promise(() => undefined))
    const removals = removalsWith(() => [['accounts', accounts]])
    const removed = removals.remove('anna', drop('anna'))
    await vi.advanceTimersByTimeAsync(10_000)
    await removed
    now += MINUTE
    await removals.tick()
    expect(accounts).toHaveBeenCalledTimes(2)
    expect(await left()).toEqual([])
  })

  it('waits longer after each failure, and says it once', async () => {
    const accounts = vi.fn(() => Promise.reject(new Error('gone for good')))
    const removals = removalsWith(() => [['accounts', accounts]])
    await removals.remove('anna', drop('anna'))
    for (let minute = 0; minute < 24 * 60; minute++) {
      now += MINUTE
      await removals.tick()
    }
    expect(accounts.mock.calls.length).toBeLessThan(40)
    expect(accounts.mock.calls.length).toBeGreaterThan(20)
    expect(lines.filter(({ level }) => level === 'error')).toHaveLength(1)
  })
})
