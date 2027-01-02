/**
 * "Automatic" held where it stands (D1354, planning#1769): a page that writes the live stream to a
 * file asks for it, because a change of quality would break the file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTO_HOLD_MAX_MS } from '../limits.js'
import { LinkProbe } from '../link-probe.js'
import { autoRig, DEVICE } from './fixtures/auto-rig.js'
import { emptyRecordings } from './fixtures/empty-recordings.js'
import { LinkTrace } from './fixtures/link-trace.js'
import { CAMERA_KBPS, shapeOf } from './fixtures/quality-camera.js'

const link = (kbps: number): LinkTrace => new LinkTrace([{ at: 0, kbps }], 50)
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
const names = (served: readonly { readonly step: string }[]): string[] =>
  served.map(({ step }) => step)
const HELD = { t: 'autoHold', stream: 1, on: true, forMs: AUTO_HOLD_MAX_MS }
const FREE = { t: 'autoHold', stream: 1, on: false }
const hold = (on: boolean) => ({ t: 'setAutoHold', stream: 1, on }) as const

describe('automatic quality that is held', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('the welcome names it', async () => {
    const { rig } = autoRig('web-socket', link(20_000))
    await rig.run(200)
    expect(rig.said('welcome')[0]?.features).toContain('auto-hold')
  })

  it('does not climb, says for how long, and climbs when it is let go', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(10_000)

    expect(rig.said('autoHold')).toEqual([HELD])
    expect(rig.said('refused')).toEqual([])
    expect(rig.said('profile')).toEqual([])
    expect(steps.asked).toEqual([])
    expect(steps.openSources).toBe(1)

    rig.page.say(hold(false))
    await rig.run(10_000)
    expect(rig.said('autoHold')).toEqual([HELD, FREE])
    expect(names(served())).toEqual(['low', 'high'])
  })

  it('a step that is on its way is given up: its source is let go, and the picture stays', async () => {
    const { rig, served, steps } = autoRig('web-socket', link(20_000), (fake) => {
      // Its source has to be dialled, and gives nothing for a long time.
      fake.held = 0
      fake.shapeOf = (step) => ({
        ...shapeOf(CAMERA_KBPS[step]),
        ...(step === 'low' ? {} : { stepMs: 14_000 }),
      })
    })
    await rig.run(3_000, 5)
    expect(steps.asked).toEqual(['high'])
    expect(steps.openSources).toBe(2)

    rig.page.say(hold(true))
    await rig.run(100)
    expect(steps.openSources).toBe(1)
    await rig.run(30_000, 5)
    expect(steps.asked).toEqual(['high'])
    expect(names(served())).toEqual(['low'])
    expect(rig.lines('media stream: automatic quality stays, the step cannot be had')).toEqual([])
  })

  it('does not step down either, and is judged again when it is let go', async () => {
    const { rig, served, steps } = autoRig('web-socket', tooSlow())
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(30_000, 5)
    expect(steps.asked).toEqual([])
    expect(names(served())).toEqual(['low'])

    rig.page.say(hold(false))
    await rig.run(30_000, 5)
    expect(names(served())).toEqual(['low', 'smallest'])
  })

  it('what the link did while it was held causes no step the moment it is let go', async () => {
    const { rig, served } = autoRig('web-socket', tooSlow(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    // The link is as it was for a second when it is let go.
    await rig.run(21_000, 5)
    rig.page.say(hold(false))
    await rig.run(40_000, 5)
    expect(names(served())).not.toContain('smallest')
    expect(names(served()).at(-1)).toBe('high')
  })

  it('the link is not asked while it is held', async () => {
    const asked: number[] = []
    const ask = LinkProbe.prototype.ask
    let now = (): number => 0
    vi.spyOn(LinkProbe.prototype, 'ask').mockImplementation(function (this: LinkProbe, request) {
      asked.push(now())
      return ask.call(this, request)
    })
    // Too little for the next step: it is asked again after 15 s, then 30, then a minute.
    const { rig } = autoRig('web-socket', link(1_800))
    now = () => rig.clock.now()
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(200)
    const before = asked.length
    await rig.run(120_000, 5)
    expect(asked).toHaveLength(before)

    rig.page.say(hold(false))
    await rig.run(120_000, 5)
    expect(asked.length).toBeGreaterThan(before)
  })

  it('ends by itself after its time, is said so, and is judged again', async () => {
    const { rig, served } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(AUTO_HOLD_MAX_MS - 1_000, 20)
    expect(rig.said('autoHold')).toEqual([HELD])
    expect(names(served())).toEqual(['low'])

    await rig.run(11_000, 20)
    expect(rig.said('autoHold')).toEqual([HELD, FREE])
    expect(names(served())).toEqual(['low', 'high'])
  })

  it('said again, its time starts again and it is answered again', async () => {
    const { rig } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(AUTO_HOLD_MAX_MS / 2, 20)
    rig.page.say(hold(true))
    await rig.run(AUTO_HOLD_MAX_MS / 2 + 5_000, 20)
    expect(rig.said('autoHold')).toEqual([HELD, HELD])

    await rig.run(AUTO_HOLD_MAX_MS / 2, 20)
    expect(rig.said('autoHold')).toEqual([HELD, HELD, FREE])
  })

  it('let go when it was not held is answered, and changes nothing', async () => {
    const { rig, served } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(false))
    await rig.run(8_000)
    expect(rig.said('autoHold')).toEqual([FREE])
    expect(names(served())).toEqual(['low', 'high'])
  })

  it('a stream that is closed leaves no time running, and is told nothing more', async () => {
    const { rig } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(100)
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(AUTO_HOLD_MAX_MS + 5_000, 50)
    expect(rig.said('autoHold')).toEqual([HELD])
  })

  it('a stream that goes over to the recordings is told that nothing is held, once, and may not ask there', async () => {
    const { rig } = autoRig('web-socket', link(20_000), undefined, undefined, emptyRecordings)
    await rig.run(50)
    rig.page.say(hold(true))
    await rig.run(100)
    rig.page.say({ t: 'seek', stream: 1, atMs: 1_000, cmd: 2 })
    await rig.run(100)
    expect(rig.said('autoHold')).toEqual([HELD, FREE])

    rig.page.say(hold(true))
    await rig.run(AUTO_HOLD_MAX_MS + 5_000, 50)
    expect(rig.said('autoHold')).toEqual([HELD, FREE])
    expect(rig.said('refused')).toMatchObject([
      { stream: 1, command: 'setAutoHold', reason: 'command-unsupported' },
    ])
  })

  it('a stream that goes over to the recordings without a hold is told nothing of one', async () => {
    const { rig } = autoRig('web-socket', link(20_000), undefined, undefined, emptyRecordings)
    await rig.run(50)
    rig.page.say({ t: 'seek', stream: 1, atMs: 1_000, cmd: 2 })
    await rig.run(100)
    expect(rig.said('autoHold')).toEqual([])
  })

  it('every line about it names the camera', async () => {
    const { rig } = autoRig('web-socket', link(20_000))
    await rig.run(50)
    rig.page.say(hold(true))
    rig.page.say(hold(false))
    await rig.run(100)
    const lines = rig.lines('media stream: automatic quality is held')
    expect(lines.map(({ deviceId }) => deviceId)).toEqual([DEVICE])
    const freed = rig.lines('media stream: automatic quality is not held any more')
    expect(freed.map(({ deviceId }) => deviceId)).toEqual([DEVICE])
  })
})
