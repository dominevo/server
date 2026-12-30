/**
 * A command that the timeline does not do is refused, and nothing else happens (planning#1368): what
 * plays goes on, what opens opens, and a position on its way is still answered.
 */
import type { PageMessage } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import { CAMERA, fakeAllTime, RecordedRig } from './fixtures/recorded-rig.js'
import { T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const NOT_DONE: readonly PageMessage[] = [
  { t: 'setRate', ...STREAM, rate: -1, cmd: 9 },
  { t: 'setRate', ...STREAM, rate: 64, cmd: 9 },
  { t: 'scrubTo', ...STREAM, atMs: AT + MINUTE, cmd: 9 },
]

const refusals = (rig: RecordedRig): readonly unknown[] =>
  rig.said('refused').map(({ command, cmd }) => [command, cmd])

describe.each(NOT_DONE)('%j', (message) => {
  it('while a recording plays: it plays on, and says no state', async () => {
    const rig = new RecordedRig()
    rig.openAt(AT)
    await rig.run(1_000)
    const states = rig.said('state').length
    const shown = rig.shown().length
    rig.ask(message)
    await rig.run(1_000)
    expect(refusals(rig)).toEqual([[message.t, 9]])
    expect(rig.said('state')).toHaveLength(states)
    expect(rig.shown().length).toBeGreaterThan(shown + 15)
  })

  it('before the first picture: the recording opens all the same', async () => {
    const rig = new RecordedRig()
    rig.recorder.locateMs = () => 100
    rig.openAt(AT)
    await rig.run(50)
    rig.ask(message)
    await rig.run(1_000)
    expect(refusals(rig)).toEqual([[message.t, 9]])
    expect(rig.said('opened')).toHaveLength(1)
    expect(rig.shown().length).toBeGreaterThan(5)
  })
})

describe('from live pictures', () => {
  const onLive = async (): Promise<RecordedRig> => {
    const rig = new RecordedRig()
    await rig.open(1, CAMERA, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.run(300)
    rig.recorder.locateMs = () => 100
    return rig
  }

  it('a position on its way is shown and answered after a speed that is refused', async () => {
    const rig = await onLive()
    rig.ask({ t: 'seek', ...STREAM, atMs: AT, cmd: 4 })
    await rig.run(20)
    rig.ask({ t: 'setRate', ...STREAM, rate: -1, cmd: 5 })
    await rig.run(1_000)
    expect(refusals(rig)).toEqual([['setRate', 5]])
    expect(rig.runs().at(-1)).toMatchObject({ source: 'recorded', atMs: AT, cmd: 4 })
  })

  it('the finger is shown and answered after a step that is refused', async () => {
    const rig = await onLive()
    rig.ask({ t: 'scrubStart', ...STREAM })
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: AT, cmd: 4 })
    await rig.run(20)
    rig.ask({ t: 'step', ...STREAM, dir: 1, cmd: 5 })
    await rig.run(1_000)
    expect(refusals(rig)).toEqual([['step', 5]])
    expect(rig.runs().at(-1)).toMatchObject({ source: 'recorded', atMs: AT, cmd: 4 })
  })
})
