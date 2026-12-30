/**
 * `resume` and `seek` in the same moment (planning#1368): a page that plays from another place sends
 * both. One of them wins, and one run answers it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { GOP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})
vi.mock('../../recorded/segment-sound.js', async (original) => {
  const { packetsOfModel, soundOfModel } = await import('./fixtures/recordings-model.js')
  return {
    ...(await original<object>()),
    readFragmentSound: packetsOfModel,
    soundOfFragment: soundOfModel,
  }
})

const AT = T0 + 600_000
const FAR = AT + 1_200_000
const LATER = { profile: 'low', from: FAR, to: FAR + 600_000 }
const STREAM = { stream: 1 } as const
const RESUME = { t: 'resume', ...STREAM, cmd: 6 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

/** Where the seek goes: the group that is shown, one nearby and one far away. */
const PLACES = { here: 0, next: 2 * GOP_MS, far: 1_200_000 } as const
/** How long each lookup takes, in the order they are asked for. */
const LOOKUPS = {
  'at once': [],
  'the first one last': [90, 10, 10, 10],
  'the last one last': [10, 90, 90, 90],
  'a little apart': [20, 25, 21, 30],
} as const

describe.each(['paused', 'playing'] as const)('while it is %s', (stands) => {
  describe.each([true, false])('with sound: %j', (audio) => {
    describe.each(Object.keys(PLACES) as readonly (keyof typeof PLACES)[])('%s', (place) => {
      it.each(
        Object.keys(LOOKUPS) as readonly (keyof typeof LOOKUPS)[],
      )('%s: one run, and it answers the seek', async (order) => {
        const rig = new RecordedRig(HOUR.map((one) => ({ ...one, sound: 'aac' as const })))
        rig.openAt(AT, { audio, profile: 'low' })
        await rig.run(700)
        if (stands === 'paused') rig.ask({ t: 'pause', ...STREAM, cmd: 5 })
        await rig.run(300)
        const before = rig.runs().length
        const waits = [...LOOKUPS[order]]
        rig.recorder.locateMs = () => waits.shift() ?? 0
        rig.recorder.readMs = 15
        const atMs = AT + PLACES[place]
        rig.ask(RESUME)
        rig.ask({ t: 'seek', ...STREAM, atMs, cmd: 7 })
        await rig.run(1_500)
        const runs = rig.runs().slice(before)
        expect(runs).toMatchObject([{ cmd: 7, rate: 1 }])
        // A place nearby is travelled to, so that its run may begin before it.
        if (place !== 'next') expect(runs[0]?.atMs).toBe(atMs)
        expect(rig.shown().at(-1)).toBeGreaterThan(atMs + 500)
        expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
      })
    })
  })
})

it('a seek that comes while the one before it arrives is answered by its own run', async () => {
  const rig = new RecordedRig()
  rig.openAt(AT, { profile: 'low' })
  await rig.run(1_000)
  // The first one is found at once and read; the lookup of the second one lasts longer than that.
  rig.recorder.readMs = 40
  rig.recorder.locateMs = (epochMs) => (epochMs === FAR ? 0 : 200)
  rig.ask({ t: 'seek', ...STREAM, atMs: FAR, cmd: 6 })
  await rig.run(20)
  rig.ask({ t: 'seek', ...STREAM, atMs: FAR + 600_000, cmd: 7 })
  await rig.run(2_000)
  expect(rig.runs().slice(1)).toMatchObject([{ cmd: 7, atMs: FAR + 600_000 }])
})

it('what plays goes on while another place is looked up, and its end is not the answer', async () => {
  const rig = new RecordedRig(HOUR.map((one) => ({ ...one, to: AT + 8_000 })).concat(LATER))
  rig.openAt(AT, { profile: 'low' })
  await rig.run(6_500)
  rig.recorder.locateMs = (epochMs) => (epochMs === FAR ? 3_000 : 0)
  rig.ask({ t: 'seek', ...STREAM, atMs: FAR, cmd: 7 })
  await rig.run(1_000)
  expect(rig.shown().at(-1)).toBeGreaterThan(AT + 7_000)
  await rig.run(9_000)
  expect(rig.said('ended')).toEqual([])
  expect(rig.runs().at(-1)).toMatchObject({ cmd: 7, atMs: FAR })
})
