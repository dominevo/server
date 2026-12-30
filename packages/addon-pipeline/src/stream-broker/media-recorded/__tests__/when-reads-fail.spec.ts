/** A disk or a list that does not answer, on a stream that shows recordings (planning#1368). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

async function playing(profile: 'low' | 'high' = 'low'): Promise<RecordedRig> {
  const rig = new RecordedRig(HOUR)
  rig.openAt(AT, { profile })
  await rig.run(1_000)
  return rig
}
const servedOf = (rig: RecordedRig): unknown => rig.said('profile').at(-1)?.served

describe('another quality that cannot be read', () => {
  it('asked for by the page: refused, and the recording goes on as it was', async () => {
    const rig = await playing()
    rig.recorder.failsAt = (profile) => profile === 'high'
    rig.ask({ t: 'setProfile', stream: 1, profile: 'high' })
    await rig.run(3_000)
    expect(rig.said('refused')).toMatchObject([
      { command: 'setProfile', reason: 'source-unavailable' },
    ])
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + 2_500)
  })

  it('not even the old one can be read: refused, and the page knows that it stands still', async () => {
    const rig = await playing()
    rig.recorder.fails = true
    rig.ask({ t: 'setProfile', stream: 1, profile: 'high' })
    await rig.run(500)
    expect(rig.said('refused').map(({ command }) => command)).toEqual(['setProfile', 'resume'])
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
  })

  it('that follows by itself is tried again, and is there when it can be read', async () => {
    const rig = new RecordedRig(HOUR)
    rig.recorder.failsAt = (profile) => profile === 'high'
    rig.openAt(AT, { profile: 'high' })
    await rig.run(12_000)
    expect(rig.said('profile')).toEqual([])
    const lines = rig.lines('media stream: a better quality cannot be read, the smaller one stays')
    expect(lines).toMatchObject([{ deviceId: CAMERA, meta: { stream: 1, to: 'high', tries: 1 } }])
    rig.recorder.failsAt = () => false
    await rig.run(20_000)
    expect(servedOf(rig)).toBe('high')
    expect(rig.said('refused')).toEqual([])
  })

  it('that begins from memory and cannot be read further: the small one goes on', async () => {
    const rig = new RecordedRig(HOUR)
    // The group of the change can be read, the segment it is in cannot.
    let groups = 0
    rig.recorder.failsAt = (profile, startMs) => {
      if (profile !== 'high') return false
      groups += 1
      return startMs % 8_000 === 0 && groups > 1
    }
    rig.openAt(AT, { profile: 'high' })
    await rig.run(40_000)
    const lines = rig.lines('media stream: a better quality cannot be read, the smaller one stays')
    expect(lines.map(({ meta }) => meta['tries'])).toEqual(lines.map((_line, index) => index + 1))
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.length).toBeLessThan(5)
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + 38_000)
  })
})

describe('a drag that reads nothing', () => {
  it('is refused once, with the number of the position, and shows what can be read after it', async () => {
    const rig = await playing()
    rig.recorder.fails = true
    rig.ask({ t: 'scrubStart', stream: 1 })
    for (let index = 1; index <= 4; index += 1) {
      rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + index * 2 * MINUTE, cmd: index })
      await rig.run(200)
    }
    expect(rig.said('refused')).toMatchObject([
      { command: 'scrubTo', reason: 'source-unavailable', cmd: 1 },
    ])
    rig.recorder.fails = false
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 20 * MINUTE })
    await rig.run(300)
    expect(rig.shown().at(-1)).toBe(AT + 20 * MINUTE)
  })

  it('over live pictures: they stay, and the first position that can be read is shown', async () => {
    const rig = new RecordedRig(HOUR)
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(200)
    rig.recorder.fails = true
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT })
    await rig.run(300)
    expect(rig.said('refused')).toHaveLength(1)
    expect(rig.runs()).toHaveLength(1)
    rig.recorder.fails = false
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + MINUTE })
    await rig.run(300)
    expect(rig.shown().at(-1)).toBe(AT + MINUTE)
  })

  it('says nothing about one position that failed after pictures were shown', async () => {
    const rig = await playing()
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 2 * MINUTE })
    await rig.run(300)
    rig.recorder.fails = true
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 4 * MINUTE })
    await rig.run(300)
    expect(rig.said('refused')).toEqual([])
  })
})

describe('the start in a recording', () => {
  it('is refused after half a minute, also when not even the qualities are known', async () => {
    const rig = new RecordedRig(HOUR)
    vi.mocked(rig.sources.slots).mockImplementation(() => new Promise(() => {}))
    rig.openAt(AT)
    await rig.run(30_100)
    expect(rig.said('refused')).toMatchObject([{ command: 'open', reason: 'source-unavailable' }])
  })

  it('does not end a stream that went live before the qualities were known', async () => {
    const rig = new RecordedRig(HOUR)
    const slots = vi.mocked(rig.sources.slots)
    const answer = slots.getMockImplementation()
    slots.mockImplementation(async (camera) => {
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      return (await answer?.(camera)) ?? []
    })
    rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    rig.openAt(AT)
    await rig.run(500)
    rig.ask({ t: 'goLive', stream: 1 })
    await rig.run(40_000)
    expect(rig.said('refused')).toEqual([])
    expect(rig.runs().map(({ source }) => source)).toEqual(['live'])
  })
})

describe('the lines of a reader', () => {
  it('say why a read failed, whatever else the reader wrote', async () => {
    const rig = await playing()
    rig.ask({ t: 'scrubStart', stream: 1 })
    for (let index = 1; index <= 120; index += 1) {
      rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + (index % 40) * MINUTE })
      await rig.run(40)
      if (index % 5 === 0) {
        rig.ask({ t: 'scrubCommit', stream: 1, atMs: AT + index * 1_000 })
        await rig.run(20)
        rig.ask({ t: 'scrubStart', stream: 1 })
      }
    }
    rig.recorder.fails = true
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 45 * MINUTE })
    await rig.run(300)
    expect(rig.lines('media stream: a recording could not be read')).not.toEqual([])
  })
})

it('a carrier that breaks while a recording says that it loads: nothing is armed any more', async () => {
  const rig = new RecordedRig(HOUR)
  rig.breakAt('state')
  rig.openAt(AT)
  await rig.run(100)
  expect(rig.carrier.closed).toBe(true)
  expect(rig.clock.pending).toBe(0)
})
