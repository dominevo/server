import { describe, expect, it, vi } from 'vitest'
import { createBoundedReader } from '../bounded-reader.js'

function harness(read: () => Promise<string | null>) {
  const clock = { now: 0 }
  const reads = vi.fn(read)
  const onError = vi.fn()
  const { fresh: get, latest } = createBoundedReader({
    read: reads,
    ttlMs: 2_000,
    retryMs: 500,
    maxAgeMs: 60_000,
    timeoutMs: 20,
    now: () => clock.now,
    onError,
  })
  return { clock, reads, onError, get, latest }
}

describe('createBoundedReader', () => {
  it('reads once for callers that come together, and again after its time', async () => {
    const h = harness(async () => 'book')
    expect(await Promise.all([h.get(), h.get(), h.get()])).toEqual(['book', 'book', 'book'])
    expect(h.reads).toHaveBeenCalledTimes(1)
    h.clock.now = 2_000
    await h.get()
    expect(h.reads).toHaveBeenCalledTimes(2)
  })

  it('gives the last answer at once while the next read runs', async () => {
    const answers: Array<(value: string) => void> = []
    const h = harness(() => new Promise((resolve) => answers.push(resolve)))
    expect(h.latest()).toBeNull()
    answers[0]?.('first')
    expect(await h.get()).toBe('first')
    h.clock.now = 2_000
    expect(h.latest()).toBe('first')
    expect(h.reads).toHaveBeenCalledTimes(2)
    answers[1]?.('second')
    expect(await h.get()).toBe('second')
    expect(h.latest()).toBe('second')
  })

  it('a read that does not end holds nobody up for longer than the timeout', async () => {
    const h = harness(() => new Promise(() => undefined))
    expect(await h.get()).toBeNull()
    expect(h.onError).toHaveBeenCalledTimes(1)
    h.clock.now = 500
    expect(await h.get()).toBeNull()
    expect(h.reads).toHaveBeenCalledTimes(2)
  })

  it('an answer that comes after the timeout is not used', async () => {
    const late: Array<(value: string) => void> = []
    const h = harness(() => new Promise((resolve) => late.push(resolve)))
    expect(await h.get()).toBeNull()
    late[0]?.('late')
    await Promise.resolve()
    expect(await h.get()).toBeNull()
  })

  it.each<readonly [string, () => Promise<string | null>]>([
    ['fails', () => Promise.reject(new Error('down'))],
    ['has nothing', () => Promise.resolve(null)],
  ])('when a read %s, the last answer serves up to its greatest age', async (_name, later) => {
    let read = (): Promise<string | null> => Promise.resolve('book')
    const h = harness(() => read())
    await h.get()
    read = later
    h.clock.now = 59_999
    expect(h.latest()).toBe('book')
    h.clock.now = 60_000
    expect(h.latest()).toBeNull()
  })

  it('an older answer does not stand in for a fresh one that did not come', async () => {
    let read = (): Promise<string | null> => Promise.resolve('book')
    const h = harness(() => read())
    await h.get()
    read = () => Promise.reject(new Error('down'))
    h.clock.now = 1_999
    expect(await h.get()).toBe('book')
    h.clock.now = 2_000
    expect(await h.get()).toBeNull()
    expect(h.latest()).toBe('book')
  })
})
