/**
 * A clip whose provider begins a stream at any position, and plays no faster than it was recorded
 * (planning#1751): where a jump waits and where it is dialled, what a speed that is not served is
 * answered with, and a clip that is opened again after the device was asked about its codec.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAllTime } from '../../media-recorded/__tests__/fixtures/recorded-rig.js'
import { CLIP_JUMP_WAIT_MS, CLIP_UNASKED_KEPT_MS } from '../limits.js'
import { ClipRig, HEVC } from './fixtures/clip-rig.js'

const STREAM = { stream: 1 } as const
const AS_FAST_AS_IT_PLAYS = [0.25, 0.5, 1]

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

/** 2 s have arrived, and the stream goes on. */
const playing = async (startsAnywhere = true): Promise<ClipRig> => {
  const rig = new ClipRig()
  rig.provider.arrivesWhole = false
  rig.provider.dialed = { served: 'low', ...(startsAnywhere ? { startsAnywhere } : {}) }
  rig.provider.rates = AS_FAST_AS_IT_PLAYS
  rig.openClip()
  await rig.run(20)
  rig.provider.arrives(0)
  await rig.run(300)
  return rig
}
const starts = (rig: ClipRig): readonly (number | undefined)[] =>
  rig.provider.access.dial.mock.calls.map(([{ startMs }]) => startMs)

describe('a jump to where the stream is not', () => {
  it('ends the stream, dials there, and plays from where the provider begins', async () => {
    const rig = await playing()
    rig.ask({ t: 'seek', ...STREAM, atMs: 10_700, cmd: 4 })
    await rig.run(50)
    expect(rig.provider.socket.destroy).toHaveBeenCalledTimes(1)
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'loading' })
    await rig.run(300)
    expect(starts(rig)).toEqual([undefined, 10_700])
    rig.provider.arrives(0)
    await rig.run(1_500)
    expect(rig.runs().at(-1)).toMatchObject({ atMs: 10_000, cmd: 4, rate: 1 })
    expect(rig.newest()).toBeGreaterThan(10_500)
    expect(rig.provider.overlaps).toBe(0)
    expect([rig.said('refused'), rig.said('ended')]).toEqual([[], []])
  })

  it('a pause holds: the picture of the position is shown, and no later one', async () => {
    const rig = await playing()
    rig.ask({ t: 'pause', ...STREAM })
    rig.ask({ t: 'seek', ...STREAM, atMs: 10_700, cmd: 4 })
    await rig.run(300)
    rig.provider.arrives(0)
    await rig.run(500)
    expect(rig.newest()).toBeGreaterThan(10_600)
    expect(rig.newest()).toBeLessThanOrEqual(10_700)
    rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
    await rig.run(1_000)
    expect(rig.runs().at(-1)).toMatchObject({ cmd: 5, rate: 1 })
    expect(rig.newest()).toBeGreaterThan(10_800)
  })

  it('a small gap waits for what is on its way', async () => {
    const rig = await playing()
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_900 + CLIP_JUMP_WAIT_MS, cmd: 4 })
    await rig.run(500)
    expect(starts(rig)).toEqual([undefined])
    expect(rig.provider.socket.destroy).not.toHaveBeenCalled()
  })

  it('of quick jumps only the last is dialled, and never two streams at once', async () => {
    const rig = await playing()
    for (const [index, atMs] of [20_000, 30_000, 40_000].entries()) {
      rig.ask({ t: 'seek', ...STREAM, atMs, cmd: index + 4 })
      await rig.run(50)
    }
    await rig.run(400)
    expect(starts(rig)).toEqual([undefined, 40_000])
    rig.provider.arrives(0)
    await rig.run(200)
    expect(rig.runs().map(({ cmd, atMs }) => [cmd, atMs])).toEqual([
      [undefined, 0],
      [6, 40_000],
    ])
    expect(rig.provider.overlaps).toBe(0)
  })

  it('a jump while the provider still answers takes the place of the one before', async () => {
    const rig = await playing()
    let answer = (): void => {}
    rig.provider.gate = new Promise((resolve) => {
      answer = resolve
    })
    rig.ask({ t: 'seek', ...STREAM, atMs: 20_000, cmd: 4 })
    await rig.run(300)
    rig.ask({ t: 'seek', ...STREAM, atMs: 30_000, cmd: 5 })
    await rig.run(20)
    answer()
    await rig.run(400)
    // The address of the first one is never opened.
    expect(rig.provider.opened).toHaveLength(2)
    rig.provider.arrives(0)
    await rig.run(100)
    expect(rig.runs().at(-1)).toMatchObject({ atMs: 30_000, cmd: 5 })
  })

  it('goes back too, also to the start, and after the end', async () => {
    const rig = await playing()
    rig.ask({ t: 'seek', ...STREAM, atMs: 10_000, cmd: 4 })
    await rig.run(300)
    rig.provider.arrives(0)
    rig.provider.handlers?.onEnd(null)
    await rig.run(3_000)
    expect(rig.said('ended')).toMatchObject([{ reason: 'clip-end' }])
    // What came after a position is not the length of the clip.
    expect(rig.said('clipInfo').at(-1)).toMatchObject({ durationMs: null })
    rig.ask({ t: 'seek', ...STREAM, atMs: 0, cmd: 5 })
    await rig.run(300)
    rig.provider.arrives(0)
    await rig.run(500)
    expect(starts(rig)).toEqual([undefined, 10_000, undefined])
    expect(rig.runs().at(-1)).toMatchObject({ atMs: 0, cmd: 5 })
    expect(rig.said('refused')).toEqual([])
  })

  it('that the provider refuses ends the stream', async () => {
    const rig = await playing()
    rig.provider.answer = { kind: 'refused', code: 'fetch-failed', detail: 'no' }
    rig.ask({ t: 'seek', ...STREAM, atMs: 10_000 })
    await rig.run(400)
    expect(rig.said('ended')).toMatchObject([{ reason: 'source-lost' }])
    expect(rig.places.size).toBe(0)
  })

  describe('that finds the camera busy', () => {
    const refused = async (): Promise<ClipRig> => {
      const rig = await playing()
      rig.provider.isBusy = true
      rig.ask({ t: 'seek', ...STREAM, atMs: 10_000, cmd: 4 })
      await rig.run(400)
      return rig
    }

    it('is refused, and the clip stands still where it was', async () => {
      const rig = await refused()
      expect(rig.said('refused')).toMatchObject([{ command: 'seek', reason: 'busy', cmd: 4 }])
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
      expect(rig.said('ended')).toEqual([])
      expect(rig.places.size).toBe(1)
      rig.ask({ t: 'close', ...STREAM })
      await rig.run(20)
      expect(rig.places.size).toBe(0)
    })

    it('a resume goes on from the picture that is shown', async () => {
      const rig = await refused()
      const at = rig.newest()
      rig.provider.isBusy = false
      rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
      await rig.run(300)
      expect(starts(rig)).toEqual([undefined, 10_000, at])
      rig.provider.arrives(0)
      await rig.run(200)
      expect(rig.runs().at(-1)).toMatchObject({ cmd: 5, rate: 1 })
      expect(rig.said('refused')).toHaveLength(1)
    })

    /** The camera is free, and what was asked is dialled and arrives. */
    const goesOn = async (rig: ClipRig, message: Parameters<ClipRig['ask']>[0]): Promise<void> => {
      rig.provider.isBusy = false
      rig.ask(message)
      await rig.run(300)
      rig.provider.arrives(0)
      await rig.run(600)
      expect(rig.provider.overlaps).toBe(0)
      expect(rig.said('refused')).toHaveLength(1)
    }

    it('another jump plays by itself: nobody has paused, and a player sends nothing else', async () => {
      const rig = await refused()
      await goesOn(rig, { t: 'seek', ...STREAM, atMs: 20_000, cmd: 5 })
      expect(starts(rig)).toEqual([undefined, 10_000, 20_000])
      expect(rig.runs().at(-1)).toMatchObject({ atMs: 20_000, cmd: 5, rate: 1 })
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
      expect(rig.newest()).toBeGreaterThan(20_300)
    })

    it.each(['before the jump', 'after the refusal'])('a pause %s holds', async (when) => {
      const rig = await playing()
      rig.provider.isBusy = true
      if (when === 'before the jump') rig.ask({ t: 'pause', ...STREAM })
      rig.ask({ t: 'seek', ...STREAM, atMs: 10_000, cmd: 4 })
      await rig.run(400)
      if (when === 'after the refusal') rig.ask({ t: 'pause', ...STREAM })
      await goesOn(rig, { t: 'seek', ...STREAM, atMs: 20_500, cmd: 5 })
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
      expect(rig.newest()).toBeGreaterThan(20_400)
      expect(rig.newest()).toBeLessThanOrEqual(20_500)
      rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
      await rig.run(500)
      expect(rig.runs().at(-1)).toMatchObject({ cmd: 6, rate: 1 })
      expect(rig.newest()).toBeGreaterThan(20_700)
    })

    it('a step opens it again, and shows one picture', async () => {
      const rig = await refused()
      const at = rig.newest()
      await goesOn(rig, { t: 'step', ...STREAM, dir: 1, cmd: 5 })
      expect(starts(rig)).toEqual([undefined, 10_000, at])
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
      const stood = rig.newest()
      expect(stood).toBeGreaterThan(at)
      expect(stood).toBeLessThan(at + 200)
      rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
      await rig.run(500)
      expect(rig.newest()).toBeGreaterThan(stood + 200)
    })

    it('a speed does not dial, and is the one the next jump plays at', async () => {
      const rig = await refused()
      rig.ask({ t: 'setRate', ...STREAM, rate: 0.5, cmd: 5 })
      await rig.run(300)
      expect(starts(rig)).toHaveLength(2)
      expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
      await goesOn(rig, { t: 'seek', ...STREAM, atMs: 20_000, cmd: 6 })
      expect(rig.runs().at(-1)).toMatchObject({ atMs: 20_000, cmd: 6, rate: 0.5 })
      expect(rig.newest()).toBeGreaterThan(20_100)
    })

    it('a resume is refused as one', async () => {
      const rig = await refused()
      rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
      await rig.run(400)
      expect(rig.said('refused').at(-1)).toMatchObject({
        command: 'resume',
        reason: 'busy',
        cmd: 5,
      })
      expect(rig.said('ended')).toEqual([])
    })
  })

  it('an open far into the clip is dialled there', async () => {
    const rig = new ClipRig()
    rig.provider.dialed = { served: 'low', startsAnywhere: true }
    rig.openClip({}, 1, 20_400)
    await rig.run(300)
    expect(starts(rig)).toEqual([20_400])
    expect(rig.runs()).toMatchObject([{ atMs: 20_000 }])
  })

  it('a provider that does not say it can is not dialled again', async () => {
    const rig = await playing(false)
    rig.ask({ t: 'seek', ...STREAM, atMs: 30_000, cmd: 4 })
    await rig.run(500)
    expect(rig.provider.access.dial).toHaveBeenCalledTimes(1)
    expect(rig.provider.socket.destroy).not.toHaveBeenCalled()
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'loading' })
  })
})

describe('what a clip allows', () => {
  it.each([true, false])('is said with it (begins anywhere: %s)', async (startsAnywhere) => {
    const rig = await playing(startsAnywhere)
    expect(rig.said('clipInfo').at(-1)).toMatchObject({
      ...{ seekBack: startsAnywhere, drag: false, rates: AS_FAST_AS_IT_PLAYS },
    })
  })

  it('a faster speed is answered with the fastest there is, and the clip goes on', async () => {
    const rig = await playing()
    rig.ask({ t: 'setRate', ...STREAM, rate: 4, cmd: 9 })
    await rig.run(100)
    expect(rig.runs().at(-1)).toMatchObject({ cmd: 9, rate: 1 })
    const at = rig.newest()
    await rig.run(500)
    expect(rig.newest() - at).toBeGreaterThan(350)
    expect(rig.newest() - at).toBeLessThan(700)
    expect(rig.said('refused')).toEqual([])
  })

  it('such a speed is answered too while a position is looked for', async () => {
    const rig = await playing()
    rig.ask({ t: 'seek', ...STREAM, atMs: 10_000, cmd: 4 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 4, cmd: 5 })
    await rig.run(300)
    rig.provider.arrives(0)
    await rig.run(100)
    expect(rig.runs().map(({ cmd, rate }) => [cmd, rate])).toEqual([
      [undefined, 1],
      [4, 1],
      [5, 1],
    ])
  })

  it('a provider that does not answer about its speeds holds nothing up', async () => {
    const rig = new ClipRig()
    rig.provider.access.rates.mockReturnValue(new Promise(() => {}))
    rig.openClip()
    await rig.run(1_300)
    expect(rig.runs()).toHaveLength(1)
    expect(rig.said('clipInfo').at(-1)?.rates?.at(-1)).toBe(8)
  })
})

describe('a clip that is refused because the device was not asked', () => {
  const YES = { yes: ['hvc1.1.6.L30.90'], no: [] }
  const refused = async (): Promise<ClipRig> => {
    const rig = new ClipRig()
    rig.provider.bytes = HEVC
    rig.openClip({ accept: { yes: [], no: [] } })
    await rig.run(100)
    expect(rig.said('refused')).toMatchObject([{ reason: 'codec-unasked' }])
    return rig
  }

  it('is there for the open that follows: one dial, one stream, one place', async () => {
    const rig = await refused()
    const codec = rig.said('refused')[0]?.codec ?? ''
    rig.openClip({ accept: { yes: [codec], no: [] } }, 2)
    await rig.run(200)
    expect(rig.said('opened')).toHaveLength(1)
    expect(rig.shown(2).length).toBeGreaterThan(1)
    expect(rig.provider.access.dial).toHaveBeenCalledTimes(1)
    expect(rig.provider.opened).toHaveLength(1)
    expect(rig.places.size).toBe(1)
    rig.ask({ t: 'close', stream: 2 })
    await rig.run(20)
    expect(rig.places.size).toBe(0)
    expect(rig.provider.socket.destroy).toHaveBeenCalled()
  })

  it.each([
    [0, 30_000],
    [30_000, 0],
  ])('opened at %i ms and again at %i ms: never two streams at once', async (first, then) => {
    const rig = new ClipRig()
    rig.provider.bytes = HEVC
    rig.provider.dialed = { served: 'low', startsAnywhere: true }
    rig.openClip({ accept: { yes: [], no: [] } }, 1, first)
    await rig.run(100)
    const codec = rig.said('refused')[0]?.codec ?? ''
    rig.openClip({ accept: { yes: [codec], no: [] } }, 2, then)
    await rig.run(500)
    expect(rig.provider.overlaps).toBe(0)
    expect(starts(rig)).toEqual([first, then].map((ms) => (ms === 0 ? undefined : ms)))
    expect(rig.runs(2)).toMatchObject([{ atMs: then }])
    rig.ask({ t: 'close', stream: 2 })
    await rig.run(20)
    expect(rig.places.size).toBe(0)
    expect(rig.provider.socket.destroy).toHaveBeenCalledTimes(2)
  })

  it('is let go when nobody comes', async () => {
    const rig = await refused()
    expect(rig.provider.socket.destroy).not.toHaveBeenCalled()
    await rig.run(CLIP_UNASKED_KEPT_MS)
    expect(rig.provider.socket.destroy).toHaveBeenCalledTimes(1)
    expect(rig.places.size).toBe(0)
  })

  it('is let go before another clip of the camera is dialled', async () => {
    const rig = await refused()
    const start = { kind: 'clip', clipId: 'clip-8', provider: 'provider-x', offsetMs: 0 } as const
    rig.openClip({ start, accept: YES }, 2)
    await rig.run(100)
    expect(rig.provider.access.dial).toHaveBeenCalledTimes(2)
    expect(rig.provider.overlaps).toBe(0)
    expect(rig.places.size).toBeLessThanOrEqual(1)
  })

  it('is let go with the connection', async () => {
    const rig = await refused()
    rig.session.carrierLost('gone')
    await rig.run(20)
    expect(rig.provider.socket.destroy).toHaveBeenCalledTimes(1)
    expect(rig.places.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
