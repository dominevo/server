/** How a stream opened with `auto` goes from one step to the next, and what the page hears (D1316). */
import { describe, expect, it } from 'vitest'
import { autoRig, DEVICE, type FakeSteps } from './fixtures/auto-rig.js'
import { LinkTrace } from './fixtures/link-trace.js'
import { CAMERA_KBPS, shapeOf } from './fixtures/quality-camera.js'

const link = (kbps: number, roundTripMs = 50): LinkTrace =>
  new LinkTrace([{ at: 0, kbps }], roundTripMs)
/** Enough for low at first, then under it, then as before. */
const tooSlow = (until = Infinity): LinkTrace =>
  new LinkTrace(
    [
      { at: 0, kbps: 1_500 },
      { at: 4_000, kbps: 450 },
      ...(until === Infinity ? [] : [{ at: until, kbps: 20_000 }]),
    ],
    50,
  )
const refuses =
  (step: string, why: 'detection-busy' | 'not-taken' | 'unavailable') =>
  (steps: FakeSteps): void => {
    steps.answer = (asked) => (asked === step ? { ok: false, refusal: { why } } : null)
  }
const names = (served: readonly { readonly step: string }[]): string[] =>
  served.map(({ step }) => step)

describe('a stream opened with automatic quality', () => {
  it('says where it starts, and the page needs to know nothing of the filler', async () => {
    const { rig, served } = autoRig('web-socket', link(20_000))
    await rig.run(5_000)
    expect(rig.said('opened')[0]).toMatchObject({
      served: 'low',
      auto: { step: 'low', why: 'start' },
    })
    expect(rig.said('profile')).toEqual([
      {
        ...{ t: 'profile', stream: 1, served: 'high', codecPath: 'as-is', reduced: null },
        auto: { step: 'high', why: 'link-proven' },
      },
    ])
    expect(names(served())).toEqual(['low', 'high'])
    expect(rig.page.refusals).toEqual([])
  })

  it.each([
    'web-socket',
    'data-channel',
  ] as const)('the old quality flows until the new one has a keyframe, over a %s', async (carrier) => {
    const { rig, steps } = autoRig(carrier, link(20_000))
    let mostOpen = 0
    for (let at = 0; at < 6_000; at += 20) {
      await rig.run(20)
      mostOpen = Math.max(mostOpen, steps.openSources)
    }
    const units = rig.page.units(1)
    const [first, second] = [units[0], units.find(({ header }) => header.run === 2)]
    expect(first?.header.flags.keyframe).toBe(true)
    expect(second?.header.flags.keyframe).toBe(true)
    const gaps = units.slice(1).map(({ at }, index) => at - (units[index]?.at ?? 0))
    // The start of the new one weighs about 100 ms of this link.
    expect(Math.max(...gaps)).toBeLessThan(250)
    expect(mostOpen).toBeLessThanOrEqual(2)
    expect(steps.openSources).toBe(1)
    expect(rig.said('state').map(({ state }) => state)).toEqual(['live', 'live'])
  })

  it('a start that would keep the link busy is not sent: its next keyframe is waited for', async () => {
    const { rig, steps } = autoRig('web-socket', link(9_800), (fake) => {
      const heavy = shapeOf(CAMERA_KBPS.high)
      fake.shapeOf = (step) =>
        step === 'high' ? { ...heavy, keyframeBytes: heavy.keyframeBytes * 2 } : shapeOf(1_000)
    })
    await rig.run(8_000)
    expect(steps.asked).toEqual(['high'])
    expect(rig.lines('media stream attach').at(-1)?.meta).toMatchObject({
      ...{ run: 2, source: 'next-keyframe', burstMs: 0, outcome: 'caught up' },
    })
    expect(rig.lines('media stream stood still')).toEqual([])
  })

  it('a quality that nobody measured and that is too much is not shown', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(10_500), (fake) => {
      fake.held = 40
      fake.kbpsOf = (step) => (step === 'high' ? null : CAMERA_KBPS[step])
      fake.shapeOf = (step) => shapeOf(step === 'high' ? 12_000 : CAMERA_KBPS[step])
    })
    await rig.run(20_000)
    expect(steps.asked).toEqual(['high', 'mid'])
    expect(names(served())).toEqual(['low', 'mid'])
    expect(steps.openSources).toBe(1)
  })

  it('what a quality needs may be known only once it is open: then it is judged again', async () => {
    let isMeasured = false
    const { rig, served, steps } = autoRig('web-socket', link(10_500), (fake) => {
      fake.kbpsOf = (step) => (step === 'high' ? (isMeasured ? 9_000 : null) : CAMERA_KBPS[step])
      fake.answer = (step) => {
        isMeasured ||= step === 'high'
        return null
      }
    })
    await rig.run(20_000)
    expect(names(served())).toEqual(['low', 'mid'])
    expect(steps.released).toBe(1)
  })
})

describe('the bottom step', () => {
  it('is taken when the link does not carry the lowest quality, and left when it does', async () => {
    const { rig, served } = autoRig('web-socket', tooSlow(40_000))
    await rig.run(120_000, 5)
    expect(names(served()).slice(0, 3)).toEqual(['low', 'smallest', 'mid'])
    expect(rig.said('profile')[0]).toMatchObject({
      ...{ served: 'low', codecPath: 'converted', reduced: 'link-slow' },
      auto: { step: 'smallest', why: 'link-behind' },
    })
  })

  it('goes back to the lowest quality when the link has no room for the one above', async () => {
    const steps = [
      { at: 0, kbps: 1_500 },
      { at: 4_000, kbps: 450 },
      { at: 40_000, kbps: 1_500 },
    ]
    const { rig, served } = autoRig('web-socket', new LinkTrace(steps, 50))
    await rig.run(150_000, 5)
    expect(names(served())).toEqual(['low', 'smallest', 'low'])
  })

  it('is not started while detection is slow: the picture stays, and the page is told why', async () => {
    const { rig, served, steps } = autoRig(
      'web-socket',
      tooSlow(),
      refuses('smallest', 'detection-busy'),
    )
    await rig.run(60_000, 5)
    expect(rig.said('profile')).toEqual([
      {
        ...{ t: 'profile', stream: 1, served: 'low', codecPath: 'as-is', reduced: null },
        auto: { step: 'low', why: 'detection-busy' },
      },
    ])
    expect(rig.said('ended')).toEqual([])
    // Asked again now and then, not at every tick.
    expect(steps.asked.length).toBeLessThanOrEqual(3)
    const [line] = rig.lines('media stream: automatic quality stays, the step cannot be had')
    expect(line).toMatchObject({ deviceId: DEVICE, meta: { reason: 'detection-busy' } })

    steps.answer = () => null
    await rig.run(60_000, 5)
    expect(names(served()).at(-1)).toBe('smallest')
  })
})

describe('a step that cannot be had', () => {
  it('on the way down, the next lower one is taken', async () => {
    const trace = new LinkTrace(
      [
        { at: 0, kbps: 20_000 },
        { at: 10_000, kbps: 1_500 },
      ],
      50,
    )
    const { rig, served } = autoRig('web-socket', trace, refuses('mid', 'unavailable'))
    await rig.run(30_000, 5)
    expect(names(served())).toEqual(['low', 'high', 'low'])
  })

  it('a codec the device was never asked about: the page is told which, and its answer opens it', async () => {
    const codec = 'avc1.640033'
    const { rig, served, steps } = autoRig('web-socket', link(20_000), (fake) => {
      fake.answer = (step) =>
        step === 'high' ? { ok: false, refusal: { why: 'codec-unasked', codec } } : null
      fake.onAnswered = () => {
        fake.answer = () => null
      }
    })
    await rig.run(60_000, 5)
    expect(rig.said('profile')[0]?.auto).toEqual({ step: 'low', why: 'codec-unasked', codec })
    expect(names(served()).at(-1)).toBe('mid')
    expect(steps.asked.filter((step) => step === 'high')).toHaveLength(1)

    rig.page.say({ t: 'accept', stream: 1, yes: [codec], no: [] })
    await rig.run(60_000, 5)
    expect(names(served()).at(-1)).toBe('high')
    expect(rig.said('refused')).toEqual([])
  })
})

describe('a climb that is on its way', () => {
  it('is given up when the link does not keep up any more', async () => {
    const trace = new LinkTrace(
      [
        { at: 0, kbps: 20_000 },
        { at: 1_600, kbps: 300 },
      ],
      50,
    )
    const { rig, served, steps } = autoRig('web-socket', trace, (fake) => {
      // Its source has to be dialled, and gives nothing for a long time.
      fake.held = 0
      fake.shapeOf = (step) => ({
        ...shapeOf(CAMERA_KBPS[step]),
        ...(step === 'low' ? {} : { stepMs: 14_000 }),
      })
    })
    await rig.run(40_000, 5)
    expect(steps.asked.slice(0, 1)).toEqual(['high'])
    expect(names(served())).toEqual(['low', 'smallest'])
    expect(steps.openSources).toBe(1)
  })
})

describe('what a stream does to the rest of the connection', () => {
  it('two views share the link: neither takes the room the other needs', async () => {
    const { rig, served, openAnother } = autoRig('web-socket', link(14_000))
    openAnother(2)
    await rig.run(60_000, 5)
    // 14 Mbit/s are 1.5 times a high of 6 beside a mid of 1.8, not beside another high.
    expect([names(served(1)).at(-1), names(served(2)).at(-1)].sort()).toEqual(['high', 'mid'])
    expect(rig.lines('media stream stood still')).toEqual([])
  })

  it('one that opens beside another proves the room for both, and gets it at once', async () => {
    const { rig, served, openAnother } = autoRig(
      'web-socket',
      link(40_000, 200),
      refuses('high', 'unavailable'),
    )
    await rig.run(10_000, 5)
    openAnother(2)
    await rig.run(3_000, 5)
    expect([names(served(1)), names(served(2))]).toEqual([
      ['low', 'mid'],
      ['low', 'high'],
    ])
  })

  it('a stream that is closed while a step opens leaves nothing behind', async () => {
    const { rig, steps } = autoRig('web-socket', link(20_000, 200))
    // The probe is on its way.
    await rig.run(1_200)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(1_000)
    const handed = rig.page.media.length
    await rig.run(10_000)
    expect(rig.page.media.length).toBe(handed)
    expect(steps.openSources).toBe(0)
    expect(rig.lines('media stream ended')[0]?.meta).toMatchObject({ auto: { step: 'low' } })
    rig.session.close('normal')
    await rig.run(1_000)
    expect(rig.clock.pending).toBe(0)
  })

  it('every line about it names the camera', async () => {
    const { rig } = autoRig('web-socket', tooSlow(30_000))
    await rig.run(60_000, 5)
    for (const said of ['wants another step', 'does not climb']) {
      const lines = rig.lines(`media stream: automatic quality ${said}`)
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.every(({ deviceId }) => deviceId === DEVICE)).toBe(true)
    }
  })
})
