/** How a stream opened with `auto` goes from one step to the next, and what the page hears (D1316). */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinkProbe } from '../link-probe.js'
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

  it('and the camera has its parameter sets in the SDP alone: the first keyframe had them', async () => {
    const { rig, served } = autoRig('web-socket', link(9_800), (fake) => {
      const heavy = shapeOf(CAMERA_KBPS.high)
      const inFirstOnly = (gop: number) => (gop === 0 ? undefined : [])
      fake.shapeOf = (step) =>
        step === 'high'
          ? { ...heavy, keyframeBytes: heavy.keyframeBytes * 2, setsOf: inFirstOnly }
          : shapeOf(1_000)
    })
    await rig.run(12_000, 5)
    expect(rig.said('ended')).toEqual([])
    expect(names(served())).toEqual(['low', 'high'])
    expect(rig.lines('media stream attach').at(-1)?.meta).toMatchObject({ source: 'next-keyframe' })
    expect(rig.page.media.some(({ header }) => header.run === 2)).toBe(true)
  })

  it('and its GOP is long: it is waited for, not asked for again', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(9_800), (fake) => {
      const heavy = shapeOf(CAMERA_KBPS.high)
      fake.shapeOf = (step) =>
        step === 'high'
          ? { ...heavy, keyframeBytes: heavy.keyframeBytes * 2, gop: 500 }
          : shapeOf(1_000)
    })
    await rig.run(22_000, 5)
    expect(steps.asked).toEqual(['high'])
    expect(names(served())).toEqual(['low', 'high'])
  })

  it('a source that gives nothing yet has as long as a GOP of this camera lasts', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(20_000), (fake) => {
      const low = { ...shapeOf(CAMERA_KBPS.low), gop: 450 }
      fake.shapeOf = (step) => (step === 'low' ? low : { ...low, stepMs: 17_500 })
      fake.answer = () => ({ ok: false, refusal: { why: 'unavailable' } })
    })
    await rig.run(40_000, 5)
    expect(names(served())).toEqual(['low'])
    steps.answer = () => null
    steps.held = 0
    const before = steps.asked.length
    await rig.run(55_000, 5)
    expect(steps.asked.length).toBe(before + 1)
    expect(names(served())).toHaveLength(2)
  })

  it('a next keyframe that would hold the picture up too long is not shown either', async () => {
    const { rig, steps, served } = autoRig('web-socket', link(4_000), (fake) => {
      // The bitrate of `high` has room; one keyframe of it is 1.6 s of this link.
      fake.kbpsOf = (step) => (step === 'high' ? 2_000 : CAMERA_KBPS[step])
      fake.shapeOf = (step) =>
        step === 'high'
          ? { gop: 50, keyframeBytes: 800_000, pictureBytes: 4_000 }
          : shapeOf(CAMERA_KBPS.low)
      fake.answer = (step) => (step === 'mid' ? { ok: false, refusal: { why: 'not-taken' } } : null)
    })
    await rig.run(20_000, 5)

    expect(steps.asked).toEqual(['high', 'mid'])
    expect(names(served())).toEqual(['low'])
    expect(rig.lines('media stream stood still')).toEqual([])
    expect(steps.openSources).toBe(1)
    const lines = rig.lines('media stream: automatic quality stays, the keyframe is too heavy')
    expect(lines).toMatchObject([
      { meta: { step: 'high', stays: 'low', keyframeBytes: expect.any(Number), limitMs: 1_500 } },
    ])
  })

  /** 800 KB is 0.64 s of 10 Mbit/s: the link carries it, though a probe for the bitrate alone stops far below. */
  const heavyKeyframe = (fake: FakeSteps): void => {
    fake.kbpsOf = (step) => (step === 'high' ? 2_000 : CAMERA_KBPS[step])
    fake.shapeOf = (step) =>
      step === 'high'
        ? { gop: 50, keyframeBytes: 800_000, pictureBytes: 4_000 }
        : shapeOf(CAMERA_KBPS.low)
    fake.answer = (step) => (step === 'mid' ? { ok: false, refusal: { why: 'not-taken' } } : null)
  }
  const TOO_HEAVY = 'media stream: automatic quality stays, the keyframe is too heavy'

  it('after a heavy keyframe the link is asked for what that keyframe needs, and it goes up', async () => {
    const { rig, served } = autoRig('web-socket', link(10_000), heavyKeyframe)
    await rig.run(150_000, 5)

    expect(names(served()).at(-1)).toBe('high')
    expect(rig.lines('media stream stood still')).toEqual([])
  })

  it('and a link that cannot carry it stays low, and is not asked again and again', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(4_000), heavyKeyframe)
    await rig.run(180_000, 5)

    expect(names(served())).toEqual(['low'])
    expect(rig.lines('media stream stood still')).toEqual([])
    // Once, and then once in each wait of 30 s at most.
    expect(steps.asked.filter((step) => step === 'high').length).toBeLessThanOrEqual(6)
    expect(rig.lines(TOO_HEAVY).length).toBeLessThanOrEqual(6)
    expect(steps.openSources).toBe(1)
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

describe('a page that is slow to confirm', () => {
  it.each([
    'web-socket',
    'data-channel',
  ] as const)('stands still as on every stream, and moves no step, over a %s', async (carrier) => {
    const { rig, served, steps } = autoRig(carrier, link(1_800))
    await rig.run(5_000, 5)
    rig.page.acks = false
    await rig.run(60_000, 5)
    expect(rig.said('drop').length).toBeGreaterThan(5)
    expect(names(served())).toEqual(['low'])
    expect(steps.asked).toEqual([])
  })

  it('does not hide a link that is behind', async () => {
    const { rig, served } = autoRig('web-socket', tooSlow())
    rig.page.acks = false
    await rig.run(60_000, 5)
    expect(names(served()).at(-1)).toBe('smallest')
    // Pictures it left out for the link are lost, not forgiven.
    const [line] = rig.lines('media stream: automatic quality wants another step')
    expect(line?.meta['lossRatio']).toBeGreaterThan(0.1)
  })
})

describe('the brake of the conversions', () => {
  it('lets go: the page hears that nothing is in the way, and the step is taken', async () => {
    const { rig, served, steps } = autoRig(
      'web-socket',
      tooSlow(),
      refuses('smallest', 'detection-busy'),
    )
    while (rig.said('profile').length === 0) await rig.run(100, 5)
    expect(rig.said('profile')[0]?.auto).toEqual({ step: 'low', why: 'detection-busy' })
    steps.answer = () => null
    steps.brakeGoesOff()
    await rig.run(1_000, 5)
    expect(rig.said('profile')[1]?.auto).toEqual({ step: 'low', why: 'start' })
    // Not held back for the rest of the half minute.
    await rig.run(20_000, 5)
    expect(names(served()).at(-1)).toBe('smallest')
  })
})

describe('a step that cannot be had', () => {
  it('its pictures cannot be attached: the next one is tried, and the stream goes on', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(20_000), (fake) => {
      fake.broken = 'high'
    })
    await rig.run(5_000)
    expect(steps.asked).toEqual(['high', 'mid'])
    expect(names(served())).toEqual(['low', 'mid'])
    expect(rig.lines('media stream: a quality could not be opened')).toMatchObject([
      { deviceId: DEVICE, meta: { step: 'high', error: 'no such broker' } },
    ])
  })

  it('its source does not answer: it is waited for 15 s, then the next one is tried', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(20_000), (fake) => {
      fake.silent = 'high'
    })
    await rig.run(14_000, 5)
    expect(steps.asked).toEqual(['high'])
    await rig.run(4_000, 5)
    expect(names(served())).toEqual(['low', 'mid'])
  })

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

describe('an answer about codecs', () => {
  const codec = 'avc1.640033'
  const asking = () => {
    let answers = 0
    const run = autoRig('web-socket', link(20_000), (fake) => {
      fake.answer = (step) =>
        step === 'high' ? { ok: false, refusal: { why: 'codec-unasked', codec } } : null
      fake.onAnswered = () => {
        answers += 1
      }
    })
    const highs = (): number => run.steps.asked.filter((step) => step === 'high').length
    return { ...run, highs, answers: () => answers }
  }

  it('that does not cover the codec that was named changes nothing', async () => {
    const { rig, highs, answers } = asking()
    await rig.run(30_000, 5)
    for (let index = 0; index < 20; index += 1) {
      rig.page.say({ t: 'accept', stream: 1, yes: [`avc1.6400${10 + index}`], no: [] })
      await rig.run(2_000, 5)
    }
    expect([highs(), answers()]).toEqual([1, 0])
    expect(rig.said('refused')).toEqual([])
  })

  it('is taken once for each codec', async () => {
    const { rig, highs, answers } = asking()
    await rig.run(30_000, 5)
    for (let index = 0; index < 20; index += 1) {
      rig.page.say({ t: 'accept', stream: 1, yes: [codec.toUpperCase()], no: [] })
      await rig.run(2_000, 5)
    }
    expect([highs(), answers()]).toEqual([2, 1])
  })
})

describe('the wait after a probe that was too slow', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const probesOf = (clock: () => number) => {
    const asked: { readonly stream: number; readonly at: number }[] = []
    const ask = LinkProbe.prototype.ask
    vi.spyOn(LinkProbe.prototype, 'ask').mockImplementation(function (this: LinkProbe, request) {
      asked.push({ stream: request.stream, at: clock() })
      return ask.call(this, request)
    })
    return asked
  }

  it('is 15 s, then 30, then a minute', async () => {
    let now = (): number => 0
    const asked = probesOf(() => now())
    const { rig } = autoRig('web-socket', link(1_800))
    now = () => rig.clock.now()
    await rig.run(240_000, 5)
    const gaps = asked.slice(1).map(({ at }, index) => (at - (asked[index]?.at ?? 0)) / 1_000)
    expect(gaps.length).toBeGreaterThanOrEqual(4)
    ;[15, 30, 60, 60].forEach((least, index) => {
      expect(gaps[index]).toBeGreaterThanOrEqual(least)
      expect(gaps[index]).toBeLessThan(least + 5)
    })
  })

  it('is one for all streams of the connection, and so is what was measured', async () => {
    let now = (): number => 0
    const asked = probesOf(() => now())
    const { rig, served, openAnother } = autoRig('web-socket', link(5_400))
    now = () => rig.clock.now()
    await rig.run(5_000, 5)
    const second = openAnother(2)
    second.answer = () => ({ ok: false, refusal: { why: 'unavailable' } })
    await rig.run(20_000, 5)
    second.answer = () => null
    await rig.run(240_000, 5)
    // The first one asks for high in vain, and the second goes up on what that shows.
    expect([names(served(1)).at(-1), names(served(2)).at(-1)]).toEqual(['mid', 'mid'])
    const late = asked.filter(({ at }) => at > 60_000)
    const gaps = late.slice(1).map(({ at }, index) => at - (late[index]?.at ?? 0))
    expect(gaps.length).toBeGreaterThan(1)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(15_000)
  })
})

it('what a quality needs is judged when the probe is over, not when it began', async () => {
  const judged = vi.spyOn(LinkProbe.prototype, 'judged')
  const { ask } = LinkProbe.prototype
  let highKbps = CAMERA_KBPS.high
  vi.spyOn(LinkProbe.prototype, 'ask').mockImplementation(function (this: LinkProbe, request) {
    const cancel = ask.call(this, request)
    highKbps = 4_000
    return cancel
  })
  try {
    // Too slow for 1.5 times 6 Mbit/s, and enough for 1.5 times 4.
    const { rig, served } = autoRig('web-socket', link(8_000), (fake) => {
      fake.kbpsOf = (step) => (step === 'high' ? highKbps : CAMERA_KBPS[step])
    })
    await rig.run(5_000)
    expect(judged.mock.calls[0]).toEqual([true])
    expect(names(served())).toEqual(['low', 'high'])
  } finally {
    vi.restoreAllMocks()
  }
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

  it('a source that comes when its stream is closed is released, and not attached', async () => {
    const { rig, steps } = autoRig('web-socket', link(20_000), (fake) => {
      fake.late = 'high'
    })
    await rig.run(5_000)
    expect(steps.asked).toEqual(['high'])
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(1_000)
    expect(steps.released).toBe(0)
    steps.arrives()
    await rig.run(1_000)
    expect([steps.released, steps.openSources]).toEqual([1, 0])
    expect(steps.asked).toEqual(['high'])
  })

  it.each([
    'web-socket',
    'data-channel',
  ] as const)('a %s that breaks while the page is told of a refusal: no other step is asked for', async (carrier) => {
    const { rig, steps } = autoRig(carrier, link(20_000), (fake) => {
      fake.late = 'high'
      refuses('high', 'detection-busy')(fake)
    })
    // The probe has left the link by then: what is said goes out at once.
    await rig.run(5_000)
    rig.breakAt('profile')
    steps.arrives()
    await rig.run(10_000)
    expect(rig.lines('media session ended')[0]?.meta).toMatchObject({ reason: 'carrier-lost' })
    expect(steps.asked).toEqual(['high'])
    expect([steps.openSources, steps.brakeWaiting]).toEqual([0, 0])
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
