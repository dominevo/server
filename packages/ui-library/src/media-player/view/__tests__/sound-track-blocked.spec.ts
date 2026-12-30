/** A browser that lets nothing sound: before the first touch, and later in the middle of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { begun, type Studio } from './sound-track-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const touch = (): void => void document.dispatchEvent(new Event('click'))
const kinds = (made: Studio): readonly string[] => made.news.map(({ kind }) => kind)

/** The track has had sound for a second. */
async function sounding(): Promise<Studio> {
  const made = await begun()
  made.borrows()
  await made.goesOn(1_000)
  expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
  return made
}

describe('a browser that wants a touch', () => {
  it('is said, and the next touch is used', async () => {
    const made = await begun({ mayRun: false })
    made.borrows()
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
    made.studio.mayRun = true
    document.dispatchEvent(new Event('click'))
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
    expect(made.isInTrack()).toBe(true)
  })

  it('and stops the sound later starts it when the page is back', async () => {
    const made = await begun()
    made.borrows()
    await made.goesOn(1_000)
    made.studio.is('interrupted')
    await made.goesOn(200)
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'waiting' })
    document.dispatchEvent(new Event('visibilitychange'))
    await made.goesOn(1_000)
    expect(made.isInTrack()).toBe(true)
  })

  it('has given up the context: the track is over', async () => {
    const made = await begun()
    const { track } = made.borrows()
    await made.goesOn(1_000)
    made.studio.is('closed')
    expect(track.readyState).toBe('ended')
    expect(made.news.at(-1)).toEqual({ kind: 'ended', reason: 'browser' })
    await made.goesOn(40)
    expect(made.asked()).toEqual([true, false])
  })
})

describe('sound that the browser suspends in the middle', () => {
  it('goes on by itself when the browser lets it: nobody is asked for a touch', async () => {
    const made = await sounding()
    made.studio.is('suspended')
    await made.goesOn(2_000)
    expect(kinds(made)).not.toContain('blocked')
    expect(made.isInTrack()).toBe(true)
  })

  it('is blocked when it does not, and the next touch is used', async () => {
    const made = await sounding()
    made.studio.mayRun = false
    made.studio.is('suspended')
    await made.goesOn(400)
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'waiting' })
    await made.goesOn(400)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
    // A touch that is not enough changes nothing.
    touch()
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
    made.studio.mayRun = true
    touch()
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
    expect(made.isInTrack()).toBe(true)
    expect(kinds(made).filter((kind) => kind === 'blocked')).toHaveLength(1)
  })

  it('touches do not put it off', async () => {
    const made = await sounding()
    made.studio.mayRun = false
    made.studio.is('suspended')
    for (let times = 0; times < 4; times += 1) {
      touch()
      await made.goesOn(200)
    }
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
  })
})

describe('sound that another app takes', () => {
  it('for a moment comes back by itself: no touch, and nobody pulls at it', async () => {
    const made = await sounding()
    const { resumes } = made.studio
    made.studio.is('interrupted')
    await made.goesOn(2_000)
    expect(made.news.at(-1)).toEqual({ kind: 'silent', reason: 'waiting' })
    expect(made.studio.resumes).toBe(resumes)
    made.studio.is('running')
    await made.goesOn(5_000)
    expect(kinds(made)).not.toContain('blocked')
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
  })

  it('for good is blocked, and the next touch is used', async () => {
    const made = await sounding()
    made.studio.is('interrupted')
    await made.goesOn(4_000)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
    touch()
    await made.goesOn(1_000)
    expect(made.news.at(-1)).toEqual({ kind: 'sounding' })
  })

  it('and gives back only for a touch is blocked soon after', async () => {
    const made = await sounding()
    made.studio.mayRun = false
    made.studio.is('interrupted')
    await made.goesOn(2_000)
    made.studio.is('suspended')
    await made.goesOn(600)
    expect(made.news.at(-1)).toEqual({ kind: 'blocked' })
  })
})

it('a track that is given back leaves nothing in the document, and no clock', async () => {
  const listens = vi.spyOn(document, 'addEventListener')
  const made = await begun({ mayRun: false })
  const timers = vi.getTimerCount()
  const lent = made.borrows()
  const signals = listens.mock.calls.flatMap(([, , options]) =>
    typeof options === 'object' && options.signal !== undefined ? [options.signal] : [],
  )
  expect(signals.length).toBeGreaterThan(0)
  expect(signals.some(({ aborted }) => aborted)).toBe(false)
  lent.giveBack()
  expect(signals.every(({ aborted }) => aborted)).toBe(true)
  expect(vi.getTimerCount()).toBe(timers)
})
