/**
 * Talk is for live pictures (planning#1368).
 *
 * Disarm (each was run): `live` always true -> "is refused"; the talk not ended when the stream shows
 * something else -> "ends".
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import type { TalkDesk } from '../../media-session/stream-talks.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const voice = { push: vi.fn(), end: vi.fn() }
const begin = vi.fn<TalkDesk['begin']>(() => ({ voice }))
const talk: TalkDesk = { canTalk: () => Promise.resolve(true), begin }

beforeEach(fakeAllTime)
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('is refused on a recording', async () => {
  const rig = new RecordedRig(HOUR, { talk })
  rig.openAt(AT)
  await rig.run(400)
  rig.ask({ t: 'talk.start', stream: 1, talkSid: 'one' })
  await rig.run(50)
  expect(rig.said('talk.refused')).toEqual([
    { t: 'talk.refused', stream: 1, reason: 'command-unsupported' },
  ])
  expect(begin).not.toHaveBeenCalled()
})

it('ends when the stream goes to a recording', async () => {
  const rig = new RecordedRig(HOUR, { talk })
  await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
  await rig.run(100)
  rig.ask({ t: 'talk.start', stream: 1, talkSid: 'one' })
  await rig.run(50)
  expect(rig.said('talk.started')).toHaveLength(1)
  rig.ask({ t: 'seek', stream: 1, atMs: AT })
  await rig.run(300)
  expect(rig.said('talk.ended')).toEqual([{ t: 'talk.ended', stream: 1, reason: 'stopped' }])
  expect(voice.end.mock.calls).toEqual([['stopped']])
})
