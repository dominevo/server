/**
 * A stream of the media protocol that shows recordings (planning#1368, D1316): the session, the
 * timeline and the reader are the real ones, over a recorder that is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { fakeAllTime, HOUR, RecordedRig, CAMERA } from './fixtures/recorded-rig.js'
import { STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

/** No unit of a run that was replaced arrives after the word of the new one. */
function expectNoOldUnits(rig: RecordedRig): void {
  const numbers = rig.page.units(1).map(({ header }) => header.run)
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b))
  const times = rig.page.units(1).map(({ header }) => header.timeMs)
  expect(times).toEqual([...new Set(times)].toSorted((a, b) => a - b))
}

describe.each(['web-socket', 'data-channel'] as const)('on a %s', (carrier) => {
  it('starts in a recording without a look at the live camera', async () => {
    const rig = new RecordedRig(HOUR, { carrier })
    rig.openAt(AT)
    await rig.run(400)
    expect(rig.said('welcome')).toMatchObject([
      { features: ['auto', 'sound', 'recorded', 'sound-clock', 'auto-hold'] },
    ])
    expect(rig.said('opened')).toMatchObject([
      { profiles: ['high', 'low'], served: 'low', codecPath: 'as-is', recorded: true },
    ])
    expect(rig.runs()).toEqual([
      { t: 'run', stream: 1, run: 1, source: 'recorded', atMs: AT, rate: 1, ptsBase: 0 },
    ])
    expect(rig.shown()[0]).toBe(AT)
    expect(rig.sources.slots).toHaveBeenCalledTimes(1)
    expect(rig.sources.admit).not.toHaveBeenCalled()
    expect(rig.sources.broker).not.toHaveBeenCalled()
    expect(rig.lines('media stream shows a recording')).toMatchObject([
      { deviceId: CAMERA, meta: { command: 'open', askedMs: AT, atMs: AT, profile: 'low' } },
    ])
  })

  it('plays at the pace of the recording, and every picture says its moment', async () => {
    const rig = new RecordedRig(HOUR, { carrier })
    rig.openAt(AT)
    await rig.run(3_100)
    const shown = rig.shown()
    expect(shown).toEqual(shown.map((_moment, index) => AT + index * STEP_MS))
    expect(shown.length).toBeGreaterThan(65)
    expect(shown.length).toBeLessThan(85)
    expect(rig.runs()).toHaveLength(1)
  })

  it('sends the decoder config before the first picture of every run', async () => {
    const rig = new RecordedRig(HOUR, { carrier })
    rig.openAt(AT)
    await rig.run(300)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 60_000 })
    // Replaced before a picture of it left, or right after: a page drops what it had of it.
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 120_000 })
    await rig.run(400)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 180_000 })
    await rig.run(400)

    const video = rig.page.media.filter(({ header }) => header.kind.startsWith('video-'))
    const runs = [...new Set(video.map(({ header }) => header.run))]
    expect(runs.length).toBeGreaterThanOrEqual(3)
    expect(runs.map((run) => video.find(({ header }) => header.run === run)?.header.kind)).toEqual(
      runs.map(() => 'video-config'),
    )
  })

  it('goes from live to a recording and back, on the same id', async () => {
    const rig = new RecordedRig(HOUR, { carrier })
    const camera = new SyntheticCamera(rig.clock, LOW, 5)
    await rig.open(1, CAMERA, camera)
    await rig.run(100)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(300)
    expect(camera.closed).toBe(true)
    const again = new SyntheticCamera(rig.clock, LOW, 5)
    rig.cameras.set(CAMERA, again)
    rig.ask({ t: 'goLive', stream: 1 })
    await rig.run(300)
    expect(again.closed).toBe(false)
    const { length } = rig.recorder.reads
    await rig.run(20_000)
    expect(rig.recorder.reads).toHaveLength(length)
    expect(rig.runs().map(({ source }) => source)).toEqual(['live', 'recorded', 'live'])
    expect(rig.said('opened')).toHaveLength(1)
    expect(rig.said('refused')).toEqual([])
    expectNoOldUnits(rig)
  })

  it('shows one picture per position of the finger, and lands on the release', async () => {
    const rig = new RecordedRig(HOUR, { carrier })
    rig.openAt(AT)
    await rig.run(300)
    rig.ask({ t: 'scrubStart', stream: 1, dragId: 'd-1' })
    for (let index = 1; index <= 20; index += 1) {
      rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + index * 10_000 })
      await rig.run(50)
    }
    const stills = rig.page.units(1).filter(({ header }) => header.flags.still)
    const moments = stills.map((unit) => rig.momentOf(unit))
    expect(moments.length).toBeGreaterThan(10)
    expect(moments.at(-1)).toBe(AT + 200_000)
    rig.ask({ t: 'scrubCommit', stream: 1, atMs: AT + 200_000, dragId: 'd-1' })
    await rig.run(500)
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + 200_000)
    expect(rig.lines('media stream shows a recording').at(-1)).toMatchObject({
      deviceId: CAMERA,
      meta: { command: 'scrubCommit', dragId: 'd-1' },
    })
    expectNoOldUnits(rig)
  })
})
