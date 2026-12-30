/**
 * The clip stream feeder for a host that places pictures by their own moment (planning#1368): every
 * position and speed begins with a keyframe, sound comes the same way, and the host holds the pace.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ClipAudioReport,
  type ClipStreamHandlers,
  createClipStreamFeeder,
} from '../clip-stream-feeder.js'
import type { PlacedSound, PlacedUnit } from '../recorded-feeder.js'

/** 30 pictures in 2 s, with a keyframe at 0 and at 1000 ms. */
const PICTURES = readFileSync(join(__dirname, 'fixtures/clip-frag.mp4'))
/** 4 s with Opus. */
const WITH_SOUND = readFileSync(join(__dirname, 'fixtures/clip-frag-opus.mp4'))
const HANDLE = { deviceId: 107, clipId: 'c-1', provider: 'provider-x', profile: null } as const

function host(file: Uint8Array = PICTURES) {
  const units: PlacedUnit[] = []
  const sounds: PlacedSound[] = []
  const states: string[] = []
  const reports: ClipAudioReport[] = []
  const socket = { pause: vi.fn(), resume: vi.fn(), destroy: vi.fn() }
  const seen: { handlers: ClipStreamHandlers | null } = { handlers: null }
  const pace: { held: (() => void) | null; full: boolean } = { held: null, full: false }
  const feeder = createClipStreamFeeder({
    handle: HANDLE,
    dial: async (_handle, audio) => ({
      ...{ kind: 'dialed', url: 'http://127.0.0.1:1/t', expiresAtMs: 0 },
      servedAudio: audio,
    }),
    open: async (_url, handlers) => {
      seen.handlers = handlers
      return { kind: 'open', connection: socket }
    },
    audio: 'opus',
    sink: {
      pushAccessUnit: () => {
        throw new Error('this host places its pictures')
      },
      pushPlacedUnit: (unit) => units.push(unit),
      pushPlacedSound: (sound) => sounds.push(sound),
      ready: () =>
        pace.full
          ? new Promise((resolve) => {
              pace.held = resolve
            })
          : null,
    },
    onState: ({ to }) => states.push(to),
    onPosition: () => {},
    onAudio: (report) => reports.push(report),
    now: () => Date.now(),
  })
  return {
    ...{ feeder, units, sounds, states, reports, socket, pace },
    arrives: (from = 0, to = file.length) => seen.handlers?.onData(file.subarray(from, to)),
    ends: () => seen.handlers?.onEnd(null),
    since: (count: number) => units.slice(count),
  }
}

const run = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const shown = (units: readonly PlacedUnit[]): readonly number[] =>
  units.filter(({ role }) => role !== 'prime').map(({ epochMs }) => epochMs)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a clip stream for a host that places pictures', () => {
  it('begins with a keyframe and says the moment and the speed of every picture', async () => {
    const { feeder, units, arrives, ends } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    ends()
    await run(1_900)
    expect(units[0]).toMatchObject({
      epochMs: 0,
      keyframe: true,
      cut: 'seek',
      role: 'play',
      rate: 1,
    })
    expect(units.slice(1).every(({ cut }) => cut === null)).toBe(true)
    expect(shown(units).slice(0, 4)).toEqual([0, 67, 133, 200])
    feeder.dispose()
  })

  it('leads in to a position from the keyframe before it, and shows only that one', async () => {
    const { feeder, units, arrives } = host()
    void feeder.seek(1_400)
    await run(0)
    arrives()
    expect(units[0]).toMatchObject({ epochMs: 1_000, keyframe: true, cut: 'seek', role: 'prime' })
    expect(shown(units)).toEqual([1_400])
    feeder.dispose()
  })

  it.each([2, 0.5])('begins again with a keyframe at %sx, from where it is', async (rate) => {
    const { feeder, units, arrives, since } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    await run(500)
    const { length } = units
    const at = units.at(-1)?.epochMs
    feeder.setRate(rate)
    expect(since(length)[0]).toMatchObject({ epochMs: 0, keyframe: true, cut: 'seek', rate })
    expect(shown(since(length))).toEqual([at])
    feeder.dispose()
  })

  it('stands still, steps on by one picture, and begins again on the resume', async () => {
    const { feeder, units, states, arrives, since } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    await run(500)
    feeder.setRate(0)
    const paused = units.length
    await run(5_000)
    expect(units).toHaveLength(paused)
    feeder.stepFrame(1)
    expect(since(paused)).toMatchObject([{ cut: null, role: 'still' }])
    feeder.setRate(1)
    expect(since(paused + 1)[0]).toMatchObject({ keyframe: true, cut: 'seek' })
    expect(shown(since(paused + 1))[0]).toBe(units[paused]?.epochMs)
    expect(states.slice(-2)).toEqual(['paused', 'playing'])
    feeder.dispose()
  })

  it('goes back as far as it kept, and not further', async () => {
    const { feeder, units, arrives, ends, since } = host(WITH_SOUND)
    void feeder.seek(0)
    await run(0)
    expect(feeder.reachesBackToMs()).toBeNull()
    arrives()
    ends()
    await run(3_900)
    const from = feeder.reachesBackToMs() ?? -1
    expect(from).toBeGreaterThanOrEqual(0)
    const { length } = units
    void feeder.seek(from + 500)
    expect(shown(since(length))[0]).toBeGreaterThan(from + 400)
    expect(shown(since(length))[0]).toBeLessThanOrEqual(from + 500)
    const again = units.length
    void feeder.seek(from - 1)
    expect(units).toHaveLength(again)
    feeder.dispose()
  })

  it('waits while the host has enough, and does not catch up with what it waited', async () => {
    const { feeder, units, pace, arrives } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    await run(200)
    pace.full = true
    await run(100)
    const { length } = units
    await run(10_000)
    expect(units).toHaveLength(length)
    pace.full = false
    pace.held?.()
    await run(200)
    expect(units.length - length).toBeLessThanOrEqual(4)
    expect(units.length).toBeGreaterThan(length)
    feeder.dispose()
  })

  it('a hold that another command overtook moves nothing', async () => {
    const { feeder, units, pace, arrives } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    pace.full = true
    await run(100)
    const letGo = pace.held
    feeder.setRate(0)
    const { length } = units
    pace.full = false
    letGo?.()
    await run(1_000)
    expect(units).toHaveLength(length)
    feeder.dispose()
  })

  it('gives the sound with its moment, and has it again after a jump back', async () => {
    const { feeder, sounds, reports, arrives } = host(WITH_SOUND)
    void feeder.seek(0)
    await run(0)
    arrives()
    expect(reports).toMatchObject([{ carried: true, codec: 'opus' }])
    await run(1_000)
    expect(sounds[0]?.sound).toMatchObject({ kind: 'opus' })
    const moments = sounds.map(({ epochMs }) => epochMs)
    expect(moments).toEqual(moments.toSorted((a, b) => a - b))
    const { length } = sounds
    void feeder.seek(200)
    await run(100)
    expect(sounds[length]?.epochMs).toBeLessThan(400)
    feeder.dispose()
  })

  it('lets the socket and what it kept go when it is over', async () => {
    const { feeder, units, socket, arrives } = host()
    void feeder.seek(0)
    await run(0)
    arrives()
    await run(300)
    feeder.dispose()
    const { length } = units
    await run(5_000)
    expect(units).toHaveLength(length)
    expect(socket.destroy).toHaveBeenCalledTimes(1)
    expect(feeder.reachesBackToMs()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('sound that a jump passes', () => {
  it('after a new speed is still there for a short jump back', async () => {
    const { feeder, sounds, arrives, ends } = host(WITH_SOUND)
    void feeder.seek(0)
    await run(0)
    arrives()
    ends()
    await run(2_500)
    feeder.setRate(0)
    feeder.setRate(1)
    await run(0)
    const from = feeder.reachesBackToMs() ?? Number.NaN
    expect(from).toBeLessThan(2_300)
    const before = sounds.length
    void feeder.seek(from)
    await run(500)
    const heard = sounds.slice(before).map(({ epochMs }) => epochMs)
    expect(heard[0]).toBeLessThan(from + 50)
    expect(heard.length).toBeGreaterThan(15)
    feeder.dispose()
  })
})
