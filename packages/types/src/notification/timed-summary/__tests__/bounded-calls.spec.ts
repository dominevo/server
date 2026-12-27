/** The limit on the calls of the timed-summary engine, and which hung ones are started again. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BoundedCalls } from '../bounded-calls.js'

const LIMIT = 1_000
const never = (): Promise<never> => new Promise(() => {})

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Asks once a limit, for that many limits. Answers what each ask got. */
async function askFor(limits: number, ask: () => Promise<string>): Promise<readonly string[]> {
  const got: string[] = []
  for (let i = 0; i < limits; i += 1) {
    const one = ask().then(
      (answer) => got.push(answer),
      (err: unknown) => got.push(String(err)),
    )
    await vi.advanceTimersByTimeAsync(LIMIT)
    await one
  }
  return got
}

it('a read that hangs is started again after ten limits, and that is said once', async () => {
  const again: string[] = []
  const calls = new BoundedCalls(LIMIT, (what) => again.push(what))
  let starts = 0
  let answers = false
  let endFirst = (): void => {}
  const people = (): Promise<string> =>
    calls.read('people', () => {
      starts += 1
      if (answers) return Promise.resolve('ann')
      if (starts > 1) return never()
      return new Promise((resolve) => {
        endFirst = () => resolve('late')
      })
    })
  await askFor(10, people)
  expect([starts, again]).toEqual([1, []])
  await askFor(1, people)
  expect([starts, again]).toEqual([2, ['people']])
  // The forgotten one ends: the one that took its place still counts as running.
  endFirst()
  await askFor(9, people)
  expect(starts).toBe(2)
  await askFor(1, people)
  expect([starts, again]).toEqual([3, ['people']])
  answers = true
  expect((await askFor(10, people)).at(-1)).toBe('ann')
  answers = false
  await askFor(11, people)
  expect(again).toEqual(['people', 'people'])
})

it('a send or a write that hangs is never started again beside itself', async () => {
  const calls = new BoundedCalls(LIMIT, () => {})
  let starts = 0
  const got = await askFor(50, () =>
    calls.call('send', ['r1'], () => {
      starts += 1
      return never()
    }),
  )
  expect(starts).toBe(1)
  expect(new Set(got)).toEqual(new Set(['UnansweredCallError: send did not answer within 1 s']))
})

it('its timer does not keep a process alive', async () => {
  vi.useRealTimers()
  const set = vi.spyOn(globalThis, 'setTimeout')
  let answer = (): void => {}
  const call = new BoundedCalls(LIMIT, () => {}).call(
    'build',
    [],
    () =>
      new Promise<void>((resolve) => {
        answer = resolve
      }),
  )
  const [timer] = set.mock.results
  expect(timer?.value.hasRef()).toBe(false)
  answer()
  await call
  set.mockRestore()
})
