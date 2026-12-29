/** What a stream keeps, and gives back, when it goes between live and a recording (planning#1368). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimelineStream } from '../../media-session/timeline-stream.js'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { SEGMENT_MS, STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000

beforeEach(fakeAllTime)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function goLive(rig: RecordedRig): Promise<void> {
  rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
  rig.ask({ t: 'goLive', stream: 1 })
  await rig.run(300)
}

describe('the memory of a viewer', () => {
  it('is not taken by an answer about codecs on a live stream', async () => {
    const rig = new RecordedRig()
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    rig.ask({ t: 'accept', stream: 1, yes: [], no: ['hvc1.1.6.L120.90'] })
    await rig.run(100)
    expect(rig.windows.taken).toBe(0)
  })

  it('is given back on the way to live, and taken again for the next recording', async () => {
    const rig = new RecordedRig()
    rig.openAt(AT)
    await rig.run(500)
    expect(rig.windows.taken).toBe(1)
    await goLive(rig)
    await rig.run(10_000)
    expect(rig.windows.taken).toBe(0)
    rig.ask({ t: 'seek', stream: 1, atMs: AT })
    await rig.run(500)
    expect(rig.windows.taken).toBe(1)
    expect(rig.shown().at(-1)).toBeGreaterThanOrEqual(AT)
  })
})

describe('a pause', () => {
  it('does not outlive the recording: a seek from live plays', async () => {
    const rig = new RecordedRig()
    rig.openAt(AT)
    await rig.run(500)
    rig.ask({ t: 'pause', stream: 1 })
    await rig.run(100)
    await goLive(rig)
    rig.ask({ t: 'seek', stream: 1, atMs: AT + MINUTE })
    await rig.run(2_000)
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + MINUTE + 1_000)
  })

  it('takes nothing of the link, and neither does the end of what there is', async () => {
    const started = vi.spyOn(TimelineStream.prototype, 'startRecorded')
    const until = AT + 8_000
    const rig = new RecordedRig([{ profile: 'low', from: T0, to: until }])
    rig.openAt(AT)
    await rig.run(3_000)
    const stream = started.mock.contexts.find((of) => of instanceof TimelineStream)
    expect(stream?.needsKbps()).toBeGreaterThan(100)
    rig.ask({ t: 'pause', stream: 1 })
    await rig.run(300)
    expect(stream?.needsKbps()).toBe(0)
    rig.ask({ t: 'resume', stream: 1 })
    await rig.run(300)
    expect(stream?.needsKbps()).toBeGreaterThan(100)
    await rig.run(8_000)
    expect(rig.said('ended')).toHaveLength(1)
    expect(stream?.needsKbps()).toBe(0)
  })
})

describe('the end of a recording', () => {
  const HEAVY = [{ profile: 'low', from: T0, to: AT + 8_000, pictureBytes: 8_000 }]
  const SLOWER = { path: { bitsPerSecond: 1_000_000, roundTripMs: 40 } }

  it('is said after its last picture, on a slow link too', async () => {
    const rig = new RecordedRig(HEAVY, SLOWER)
    let shownBefore: number | null = null
    const receive = rig.carrier.onArrived
    rig.carrier.onArrived = (message) => {
      receive(message)
      if (rig.said('ended').length > 0) shownBefore ??= rig.shown().length
    }
    rig.openAt(AT)
    await rig.run(30_000)
    expect(rig.shown().at(-1)).toBe(AT + 8_000 - STEP_MS)
    expect(rig.said('ended')).toHaveLength(1)
    expect(shownBefore).toBe(rig.shown().length)
  })

  it('is not said any more when the page went on before it', async () => {
    const rig = new RecordedRig(HEAVY, SLOWER)
    rig.openAt(AT + 4_000)
    // The reader is done, and its last pictures are not with the page yet.
    await rig.run(14_500)
    expect(rig.shown().at(-1)).toBeLessThan(AT + 7_500)
    expect(rig.said('ended')).toEqual([])
    // One picture there, at the start of a segment, and then nothing more waits.
    const there = AT - 38 * SEGMENT_MS
    rig.ask({ t: 'pause', stream: 1 })
    rig.ask({ t: 'seek', stream: 1, atMs: there })
    await rig.run(8_000)
    expect(rig.shown().at(-1)).toBe(there)
    expect(rig.said('ended')).toEqual([])
  })
})

describe('the way to live', () => {
  it('that is one too many is refused, and the recording plays on', async () => {
    const opener = { open: () => new Promise<never>(() => {}) }
    const rig = new RecordedRig(HOUR, { opener })
    rig.openAt(AT)
    await rig.run(300)
    for (let index = 1; index <= 2; index += 1) {
      rig.ask({ t: 'goLive', stream: 1 })
      await rig.run(100)
      rig.ask({ t: 'seek', stream: 1, atMs: AT + index * MINUTE })
      await rig.run(300)
    }
    rig.ask({ t: 'goLive', stream: 1, cmd: 7 })
    await rig.run(1_000)
    expect(rig.said('refused')).toMatchObject([{ command: 'goLive', reason: 'busy', cmd: 7 }])
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + 2 * MINUTE + 1_000)
  })
})
