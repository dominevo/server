/** The number a page gives a command comes back with the word that answers it (planning#1368). */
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
const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

/** What was answered: the word and the number, `null` where there is none. */
const answers = (rig: RecordedRig): readonly unknown[] =>
  rig.page.texts
    .filter(({ t }) => t === 'run' || t === 'gap' || t === 'ended' || t === 'refused')
    .map((said) => [said.t, 'cmd' in said ? (said.cmd ?? null) : null])

async function inRecording(profile: 'low' | 'high' = 'low'): Promise<RecordedRig> {
  const rig = new RecordedRig()
  rig.openAt(AT, { profile })
  await rig.run(500)
  return rig
}

describe('the number of a command', () => {
  it('is on the run that a seek, a speed, a resume, a step back and the way to live begin', async () => {
    const rig = await inRecording()
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + MINUTE, cmd: 0 })
    await rig.run(300)
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 11 })
    await rig.run(300)
    rig.ask({ t: 'pause', ...STREAM, cmd: 12 })
    await rig.run(300)
    rig.ask({ t: 'step', ...STREAM, dir: -1, cmd: 13 })
    await rig.run(300)
    rig.ask({ t: 'resume', ...STREAM, cmd: 4_294_967_295 })
    await rig.run(300)
    rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    rig.ask({ t: 'goLive', ...STREAM, cmd: 15 })
    await rig.run(500)
    expect(answers(rig)).toEqual([
      ['run', null],
      ['run', 0],
      ['run', 11],
      ['run', 13],
      ['run', 4_294_967_295],
      ['run', 15],
    ])
  })

  it('is on the picture of a finger and on the release', async () => {
    const rig = await inRecording()
    rig.ask({ t: 'scrubStart', ...STREAM, dragId: 'd' })
    for (const [cmd, minute] of [
      [21, 5],
      [22, 2],
      [23, 8],
    ] as const) {
      rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT + minute * MINUTE, cmd })
      await rig.run(300)
    }
    rig.ask({ t: 'scrubCommit', ...STREAM, atMs: AT + 9 * MINUTE, dragId: 'd', cmd: 24 })
    await rig.run(300)
    expect(answers(rig)).toEqual([
      ['run', null],
      ['run', 21],
      ['run', 22],
      ['run', 23],
      ['run', 24],
    ])
  })

  it('is never on an answer when another command overtook it', async () => {
    const rig = await inRecording()
    rig.recorder.locateMs = () => 50
    for (const cmd of [31, 32, 33]) {
      rig.ask({ t: 'seek', ...STREAM, atMs: AT + cmd * MINUTE, cmd })
      await rig.run(10)
    }
    await rig.run(500)
    expect(answers(rig)).toEqual([
      ['run', null],
      ['run', 33],
    ])
  })

  it('is not on a run that nobody asked for', async () => {
    const rig = await inRecording('high')
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + MINUTE, cmd: 41 })
    // The better quality follows by itself.
    await rig.run(7_000)
    expect(rig.said('profile').at(-1)).toMatchObject({ served: 'high' })
    expect(answers(rig)).toEqual([
      ['run', null],
      ['run', 41],
      ['run', null],
    ])
  })

  it('is on a gap, for a position and for a finger', async () => {
    const rig = await inRecording()
    const nowhere = T0 - 60 * MINUTE
    rig.ask({ t: 'seek', ...STREAM, atMs: nowhere, cmd: 51 })
    await rig.run(300)
    rig.ask({ t: 'scrubStart', ...STREAM })
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: nowhere - MINUTE, cmd: 52 })
    await rig.run(300)
    expect(answers(rig)).toEqual([
      ['run', null],
      ['gap', 51],
      ['gap', 52],
    ])
  })

  it('is on a refusal: of the timeline, of the opener and of the right to the camera', async () => {
    const rig = await inRecording()
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT, cmd: 61 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 1_000, cmd: 62 })
    await rig.run(100)
    rig.ask({ t: 'goLive', ...STREAM, cmd: 63 })
    await rig.run(300)
    rig.recorder.fails = true
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + 20 * MINUTE, cmd: 64 })
    await rig.run(300)
    const refused = rig.said('refused').map(({ command, cmd }) => [command, cmd])
    expect(refused).toEqual([
      ['scrubTo', 61],
      ['setRate', 62],
      ['goLive', 63],
      ['seek', 64],
    ])
  })

  it('is on the refusal of a camera that is no longer allowed', async () => {
    const rig = new RecordedRig(HOUR, {
      gate: { enter: () => ({ ok: true, leave: () => {} }), mayPlay: () => false },
    })
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(300)
    rig.ask({ t: 'seek', ...STREAM, atMs: AT, cmd: 71 })
    await rig.run(300)
    expect(rig.said('refused')).toMatchObject([{ command: 'seek', cmd: 71 }])
  })

  it('is not on an end that playing came to: the picture answered the command long before', async () => {
    const rig = new RecordedRig([{ profile: 'low', from: T0, to: AT }])
    rig.openAt(AT - 1_000)
    await rig.run(2_500)
    rig.ask({ t: 'resume', ...STREAM, cmd: 81 })
    await rig.run(300)
    expect(answers(rig)).toEqual([
      ['run', null],
      ['ended', null],
      ['run', 81],
      ['ended', null],
    ])
  })
})
