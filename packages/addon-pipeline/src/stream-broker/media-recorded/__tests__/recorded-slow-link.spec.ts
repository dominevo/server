/**
 * Recordings on a link that is slower than they are (planning#1368): only there something waits, and
 * what waits must neither leave after the word of a new run nor pile up in the hub.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STREAM_WAITING_MAX_BYTES } from '../../media-session/limits.js'
import { fakeAllTime, HOUR, RecordedRig, type RecordedRigOptions } from './fixtures/recorded-rig.js'
import { STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
/** About 1.9 Mbit/s. */
const HEAVY = HOUR.map((footage) => ({ ...footage, pictureBytes: 8_000 }))
/** Half of what the recording takes. */
const SLOWER = { bitsPerSecond: 1_000_000, roundTripMs: 40 }

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

/** Counts the pictures that arrive after the word of a run they are not of. */
function watchStrays(rig: RecordedRig): () => number {
  let strays = 0
  const receive = rig.carrier.onArrived
  rig.carrier.onArrived = (message) => {
    const before = rig.page.units(1).length
    receive(message)
    const units = rig.page.units(1)
    const run = rig.runs().at(-1)?.run
    if (units.length > before && units.at(-1)?.header.run !== run) strays += 1
  }
  return () => strays
}

async function playing(options: RecordedRigOptions): Promise<RecordedRig> {
  const rig = new RecordedRig(HEAVY, options)
  rig.openAt(AT)
  await rig.run(3_000)
  return rig
}

describe.each(['web-socket', 'data-channel'] as const)('a slow %s', (carrier) => {
  it('sends nothing of an old run after the word of a new one: seeks, a drag, live and back', async () => {
    const rig = await playing({ carrier, path: SLOWER })
    const strays = watchStrays(rig)
    for (let index = 1; index <= 4; index += 1) {
      rig.ask({ t: 'seek', stream: 1, atMs: AT + index * MINUTE })
      await rig.run(700)
    }
    rig.ask({ t: 'scrubStart', stream: 1 })
    for (let index = 1; index <= 20; index += 1) {
      rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + index * 2 * MINUTE })
      await rig.run(50)
    }
    await rig.run(2_000)
    expect(rig.shown().at(-1)).toBe(AT + 40 * MINUTE)
    rig.ask({ t: 'scrubCommit', stream: 1, atMs: AT })
    await rig.run(2_000)
    rig.ask({ t: 'setRate', stream: 1, rate: 2 })
    await rig.run(2_000)
    expect(rig.runs().length).toBeGreaterThan(7)
    expect(strays()).toBe(0)
  })

  it('a seek does not wait behind the pictures of the place before it', async () => {
    const rig = await playing({ carrier, path: SLOWER })
    await rig.run(5_000)
    rig.ask({ t: 'setRate', stream: 1, rate: 4 })
    await rig.run(3_000)
    const asked = rig.clock.now()
    rig.ask({ t: 'seek', stream: 1, atMs: AT + 30 * MINUTE })
    await rig.run(4_000)
    const run = rig.runs().find(({ atMs }) => atMs === AT + 30 * MINUTE)
    const first = rig.page.units(1).find(({ header }) => header.run === run?.run)
    expect(first?.at ?? Infinity).toBeLessThan(asked + 1_200)
  })

  it('a drag does not wait behind what was played before it', async () => {
    const rig = await playing({ carrier, path: SLOWER })
    await rig.run(5_000)
    rig.ask({ t: 'setRate', stream: 1, rate: 4 })
    await rig.run(3_000)
    const asked = rig.clock.now()
    rig.ask({ t: 'scrubStart', stream: 1 })
    rig.ask({ t: 'scrubTo', stream: 1, atMs: AT + 30 * MINUTE })
    await rig.run(8_000)
    const first = rig.page.units(1).find(({ header }) => header.flags.still)
    expect(first?.at ?? Infinity).toBeLessThan(asked + 1_800)
  })

  it('reads on only as fast as the pictures arrive, and leaves none out', async () => {
    const rig = await playing({ carrier, path: SLOWER })
    await rig.run(27_000)
    const shown = rig.shown().at(-1) ?? 0
    expect(shown).toBeLessThan(AT + 20_000)
    // What was made and not shown yet still comes after a pause.
    rig.ask({ t: 'pause', stream: 1 })
    await rig.run(20_000)
    expect((rig.shown().at(-1) ?? 0) - shown).toBeLessThan(4_000)
    expect(rig.said('drop')).toEqual([])
    const moments = rig.shown()
    expect(moments).toEqual(moments.map((_moment, index) => AT + index * STEP_MS))
  })
})

it('heavy pictures: the reader waits for the weight of what is not sent, not only for its time', async () => {
  const heavy = HOUR.map((footage) => ({ ...footage, pictureBytes: 400_000 }))
  const path = { ...SLOWER }
  const rig = new RecordedRig(heavy, { path })
  rig.openAt(AT)
  await rig.run(4_000)
  expect(rig.page.units(1)).toEqual([])
  // What was taken by now still comes after a pause, and nothing else does.
  rig.ask({ t: 'pause', stream: 1 })
  await rig.run(200)
  path.bitsPerSecond = 1_000_000_000
  await rig.run(30_000)
  const taken = rig.page.units(1).reduce((sum, { payload }) => sum + payload.byteLength, 0)
  expect(taken).toBeGreaterThan(STREAM_WAITING_MAX_BYTES / 2)
  // The one that fills it up is taken whole.
  expect(taken).toBeLessThan(STREAM_WAITING_MAX_BYTES + 5_000_000)
})

describe('the queue of reads', () => {
  it('a stream that closes leaves the queue: what it waited for is not read', async () => {
    const rig = new RecordedRig()
    rig.recorder.readMs = 300
    rig.openAt(AT, {}, 1)
    await rig.run(50)
    rig.openAt(AT + 30 * MINUTE, {}, 2)
    await rig.run(50)
    rig.ask({ t: 'close', stream: 2 })
    await rig.run(1_500)
    const places = rig.recorder.reads.map(({ startMs }) => startMs)
    expect(places).toContain(AT)
    expect(places.filter((startMs) => startMs >= AT + 20 * MINUTE)).toEqual([])
  })
})
