/**
 * A clip whose provider has no stream to give and one file to read (planning#1368): the timeline of
 * the recordings over that file, so it goes anywhere.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeAllTime } from '../../media-recorded/__tests__/fixtures/recorded-rig.js'
import { CAMERA, ClipRig, FILE_WITH_AAC, PROVIDER } from './fixtures/clip-rig.js'

// The parser itself, without the process beside it.
vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxSegmentFullJs } = await import('../../recorded/segment-demux-js.js')
  const demux = async (bytes: Uint8Array) => (await demuxSegmentFullJs(bytes)) ?? []
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demux }
})

const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const rigWithFile = (): ClipRig => {
  const rig = new ClipRig()
  rig.provider.answer = { kind: 'unavailable', detail: 'no such method' }
  rig.provider.bytes = FILE_WITH_AAC
  return rig
}

it('is read once, and plays to its end with its length known from the start', async () => {
  const rig = rigWithFile()
  rig.openClip({ audio: true })
  await rig.run(3_000)
  expect(rig.provider.access.readBytes.mock.calls).toMatchObject([
    [{ deviceId: CAMERA, clipId: 'clip-7', provider: PROVIDER, profile: null, wake: 'authorised' }],
  ])
  expect(rig.said('opened')).toMatchObject([{ served: null, codecPath: 'as-is', audio: true }])
  expect(rig.said('clipInfo')).toEqual([
    {
      ...{ t: 'clipInfo', stream: 1, durationMs: 2_000 },
      ...{ audio: true, audioReason: null, incomplete: null },
    },
  ])
  expect(rig.runs()).toMatchObject([{ source: 'clip', atMs: 0 }])
  expect(rig.newest()).toBeGreaterThan(1_900)
  expect(rig.page.sound(1).length).toBeGreaterThan(10)
  expect(rig.said('ended')).toMatchObject([{ reason: 'clip-end' }])
  expect(rig.lines('media stream shows a clip')).toHaveLength(1)
  expect(rig.lines('media stream shows a recording')).toHaveLength(0)
})

it('goes back, by a picture and by a drag, and behind its end is its last picture', async () => {
  const rig = rigWithFile()
  rig.openClip({}, 1, 1_500)
  await rig.run(200)
  rig.ask({ t: 'pause', ...STREAM })
  rig.ask({ t: 'seek', ...STREAM, atMs: 100, cmd: 3 })
  await rig.run(200)
  expect(rig.runs().at(-1)).toMatchObject({ source: 'clip', atMs: 0, cmd: 3 })
  const at = rig.newest()
  rig.ask({ t: 'step', ...STREAM, dir: 1 })
  await rig.run(100)
  rig.ask({ t: 'step', ...STREAM, dir: -1 })
  await rig.run(100)
  expect(rig.newest()).toBe(at)
  rig.ask({ t: 'scrubStart', ...STREAM })
  rig.ask({ t: 'scrubTo', ...STREAM, atMs: 1_200, cmd: 4 })
  await rig.run(300)
  expect(rig.newest()).toBeGreaterThanOrEqual(1_000)
  rig.ask({ t: 'scrubCommit', ...STREAM, atMs: 60_000 })
  await rig.run(400)
  expect(rig.newest()).toBeGreaterThan(1_900)
  expect(rig.said('refused')).toEqual([])
  expect(rig.said('gap')).toEqual([])
})

it('opened behind its end it shows the last picture', async () => {
  const rig = rigWithFile()
  rig.openClip({}, 1, 60_000)
  await rig.run(400)
  expect(rig.newest()).toBeGreaterThan(1_900)
  expect(rig.said('gap')).toEqual([])
  expect(rig.said('ended')).toMatchObject([{ reason: 'clip-end' }])
})

it('a pause that is there already, and a resume of what runs, change nothing', async () => {
  const rig = rigWithFile()
  rig.openClip()
  await rig.run(300)
  const said = rig.page.texts.length
  rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
  await rig.run(200)
  expect(rig.page.texts).toHaveLength(said)
  rig.ask({ t: 'pause', ...STREAM })
  await rig.run(100)
  const paused = rig.page.texts.length
  rig.ask({ t: 'pause', ...STREAM })
  await rig.run(200)
  expect(rig.page.texts).toHaveLength(paused)
})

it.each([
  ['catalog-miss: no such clip', 'not-found'],
  ['the connection is gone', 'source-unavailable'],
])('a file that is refused with "%s" is %s', async (message, reason) => {
  const rig = rigWithFile()
  rig.provider.access.readBytes.mockRejectedValue(new Error(message))
  rig.openClip()
  await rig.run(100)
  expect(rig.said('refused')).toMatchObject([{ command: 'open', reason, fallback: false }])
  expect(rig.lines('media stream: a clip is refused')).toHaveLength(1)
  expect(rig.places.size).toBe(0)
})
