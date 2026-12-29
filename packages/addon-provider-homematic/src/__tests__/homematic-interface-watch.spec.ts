/** The connection of each CCU interface while the library waits for one of them (planning#1721). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HmInterfaceWatch } from '../homematic-interface-watch.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function watching() {
  const waiting: ((answered: boolean) => void)[] = []
  const changes: string[] = []
  const watch = new HmInterfaceWatch({
    names: ['a', 'b', 'c'],
    ask: () => new Promise((resolve) => waiting.push(resolve)),
    onChange: (name, link) => changes.push(`${name} ${link}`),
  })
  const links = (): string =>
    watch
      .states()
      .map(({ link }) => link)
      .join(' ')
  return { watch, waiting, changes, links }
}

it('an answer to a question asked before the latest loss proves nothing', async () => {
  const { watch, waiting, links } = watching()
  watch.told('a', false)
  watch.told('b', false)
  expect(links()).toBe('down down unconfirmed')
  // Two were asked at the first loss; the third question is the one of the second loss.
  waiting[1]?.(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(links()).toBe('down down unconfirmed')
  waiting[2]?.(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(links()).toBe('down down up')
})

it('an interface the library lost is brought back by the library alone', async () => {
  const { watch, waiting, changes, links } = watching()
  watch.told('a', false)
  watch.told('b', false)
  for (const answer of waiting) answer(true)
  await vi.advanceTimersByTimeAsync(1)
  watch.heard('b')
  expect(links()).toBe('down down up')
  watch.told('b', true)
  expect(links()).toBe('down up up')
  expect(changes).toEqual(['c up'])
})

it('the answer that arrives after the session ended is dropped', async () => {
  const { watch, waiting, changes } = watching()
  watch.told('a', false)
  watch.stop()
  for (const answer of waiting) answer(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(changes).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})
