/** A stream that starts with another picture than the one asked for, and goes over to it (D1293). */
import { describe, expect, it, vi } from 'vitest'
import type { FullPicture, LiveOpener, QualitySteps, StepOpening } from '../live-source.js'
import { HOME, OPENED, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, OTHER_PPS, PARAMETER_SETS, SyntheticCamera } from './fixtures/synthetic-camera.js'

const NOW = { served: 'low', codecPath: 'lower-stream', reduced: 'conversion-starting' } as const
const FULL = { served: 'high', codecPath: 'converted', reduced: null } as const
const OTHERWISE = { ...NOW, reduced: null }
/** Told apart from the first picture by its config. */
const CONVERTED = { ...LOW, setsOf: () => [...PARAMETER_SETS.slice(0, 1), OTHER_PPS] }

/** A stream that shows the lower picture; `comes` brings the full one, or nothing. */
async function start(held = 5, auto?: QualitySteps) {
  let comes = (_full: FullPicture | null): void => {}
  let fails = (_err: Error): void => {}
  let over: AbortSignal | null = null
  const release = vi.fn()
  const opener: LiveOpener = {
    open: async () => ({
      ok: true,
      ...(auto === undefined ? {} : { auto }),
      opened: { ...OPENED, ...NOW },
      attach: (handlers) => lower.attach(handlers),
      release: () => {},
      later: {
        otherwise: OTHERWISE,
        full: (signal) => {
          over = signal
          return new Promise((resolve, reject) => {
            comes = resolve
            fails = reject
          })
        },
      },
    }),
  }
  const rig = new SessionRig('web-socket', HOME, { opener })
  const lower = new SyntheticCamera(rig.clock, LOW, 5)
  const converted = new SyntheticCamera(rig.clock, CONVERTED, held)
  rig.page.say(openLive(1, 101))
  await rig.run(400)
  const full: FullPicture = {
    served: FULL,
    pictures: { attach: (handlers) => converted.attach(handlers), release },
  }
  return {
    rig,
    lower,
    converted,
    release,
    isOver: () => over?.aborted,
    comes: (picture: FullPicture | null = full) => comes(picture),
    fails: (err: Error) => fails(err),
  }
}

describe('the picture that was asked for comes later', () => {
  it('goes over at its keyframe: the page hears what it gets, then a new run', async () => {
    const { rig, lower, comes } = await start()
    const before = rig.page.units(1).length
    expect(before).toBeGreaterThan(5)
    comes()
    await rig.run(400)
    expect(lower.closed).toBe(true)
    expect(rig.said('profile')).toEqual([{ t: 'profile', stream: 1, ...FULL }])
    expect(rig.said('run').map(({ run }) => run)).toEqual([1, 2])
    const words = rig.page.texts.map(({ t }) => t)
    expect(words.indexOf('profile')).toBeLessThan(words.lastIndexOf('run'))
    const after = rig.page
      .units(1)
      .slice(before)
      .map(({ header }) => header)
    const firstNew = after.findIndex(({ run }) => run === 2)
    expect(after[firstNew]?.flags.keyframe).toBe(true)
    expect(after.length - firstNew).toBeGreaterThan(5)
    // Nothing of the lower stream follows.
    expect(after.slice(firstNew).every(({ run }) => run === 2)).toBe(true)
  })

  it('until its keyframe is there the other one goes on', async () => {
    const { rig, lower, comes } = await start(0)
    comes()
    await rig.run(20)
    expect(lower.closed).toBe(false)
    expect(rig.said('profile')).toEqual([])
    await rig.run(100)
    expect(lower.closed).toBe(true)
    expect(rig.said('run')).toHaveLength(2)
  })

  it.each([
    'none',
    'an error',
    'a stopped broker',
    'pictures out of order',
  ] as const)('%s: the page keeps what it has, and is told that this is it', async (how) => {
    const { rig, lower, converted, comes, fails } = await start(0)
    if (how === 'none') comes(null)
    else if (how === 'an error') fails(new Error('no child'))
    else {
      comes()
      await rig.run(10)
      if (how === 'a stopped broker') converted.brokerStops()
      else converted.begin(3, { reordering: 'reordered' })
    }
    await rig.run(400)
    expect(rig.said('profile')).toEqual([{ t: 'profile', stream: 1, ...OTHERWISE }])
    expect(rig.said('ended')).toEqual([])
    expect(lower.closed).toBe(false)
    expect(rig.lines('media stream: the full picture does not come')).toMatchObject([
      { deviceId: 101 },
    ])
    if (how === 'pictures out of order') expect(converted.closed).toBe(true)
  })

  it('a stream that ends meanwhile lets it go, whether it came or not', async () => {
    const waiting = await start()
    waiting.rig.page.say({ t: 'close', stream: 1 })
    await waiting.rig.run(20)
    expect(waiting.isOver()).toBe(true)
    waiting.comes()
    await waiting.rig.run(20)
    expect(waiting.release).toHaveBeenCalledOnce()
    expect(waiting.rig.said('profile')).toEqual([])

    const attached = await start(0)
    attached.comes()
    await attached.rig.run(10)
    attached.rig.session.carrierLost('gone')
    await attached.rig.run(10)
    expect(attached.converted.closed).toBe(true)
    expect(attached.lower.closed).toBe(true)
  })

  it('ends as any stream when the full picture is lost later', async () => {
    const { rig, converted, comes } = await start()
    comes()
    await rig.run(100)
    converted.brokerStops()
    await rig.run(20)
    expect(rig.said('ended')).toMatchObject([{ reason: 'source-lost' }])
  })
})

describe('and the quality is left to the hub', () => {
  it('no step is taken until the picture to begin with is there, or does not come', async () => {
    const open = vi.fn(
      async (): Promise<StepOpening> => ({ ok: false, refusal: { why: 'unavailable' } }),
    )
    const steps: QualitySteps = {
      ...{ tiers: ['high', 'low'], start: 'low', answered: () => {}, open },
      untilNotBusy: async () => false,
      kbps: () => 1_000,
    }
    const { rig, comes } = await start(5, steps)
    await rig.run(10_000)
    expect(open).not.toHaveBeenCalled()
    comes(null)
    await rig.run(1_000)
    expect(rig.said('profile')[0]).toMatchObject({
      ...OTHERWISE,
      auto: { step: 'low', why: 'start' },
    })
    expect(open).toHaveBeenCalledOnce()
  })
})
