/**
 * Commands that come while another one is under way (planning#1368): each answer names its own
 * command and its own number, and the last command is what the recording does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAllTime, RecordedRig } from './fixtures/recorded-rig.js'
import { SEGMENT_MS, STEP_MS, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000
const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

async function playing(): Promise<RecordedRig> {
  const rig = new RecordedRig()
  rig.openAt(AT)
  await rig.run(500)
  return rig
}

/** The runs after the first one: the number and the speed. */
const answers = (rig: RecordedRig): readonly unknown[] =>
  rig
    .runs()
    .slice(1)
    .map(({ cmd, rate }) => [cmd, rate])

const nothingCanBeFound = (): number => {
  throw new Error('the recorder does not answer')
}

describe('the answer to a speed', () => {
  it.each([
    [{ t: 'resume', ...STREAM, cmd: 5 }, 'resume'],
    [{ t: 'setRate', ...STREAM, rate: 2, cmd: 5 }, 'setRate'],
  ] as const)('%j that fails is refused by its own name', async (command, name) => {
    const rig = await playing()
    if (name === 'resume') rig.ask({ t: 'pause', ...STREAM })
    await rig.run(100)
    rig.recorder.locateMs = nothingCanBeFound
    rig.ask(command)
    await rig.run(500)
    expect(rig.said('refused')).toMatchObject([{ command: name, cmd: 5 }])
  })

  it('a resume of what runs does not take the number of a speed that waits', async () => {
    const rig = await playing()
    rig.recorder.locateMs = () => 50
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + MINUTE, cmd: 4 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 5 })
    rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
    await rig.run(800)
    expect(answers(rig)).toEqual([
      [4, 1],
      [5, 2],
    ])
  })

  it('a speed that is on its way for an older command answers the newest one', async () => {
    const rig = await playing()
    rig.recorder.locateMs = () => 50
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 5 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 1, cmd: 6 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 7 })
    await rig.run(800)
    expect(answers(rig)).toEqual([[7, 2]])
  })

  it('a resume logs no recording that is shown: only its place is one', async () => {
    const rig = await playing()
    const shown = rig.lines('media stream shows a recording').length
    rig.ask({ t: 'pause', ...STREAM })
    await rig.run(100)
    rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
    await rig.run(300)
    expect(answers(rig)).toEqual([[5, 1]])
    expect(rig.lines('media stream shows a recording')).toHaveLength(shown)
  })
})

describe('a resume after a step', () => {
  it('plays when the step waited for a position', async () => {
    const rig = await playing()
    rig.recorder.locateMs = () => 50
    rig.ask({ t: 'seek', ...STREAM, atMs: AT + MINUTE, cmd: 4 })
    rig.ask({ t: 'step', ...STREAM, dir: 1, cmd: 5 })
    rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
    await rig.run(1_500)
    expect(rig.runs().at(-1)).toMatchObject({ cmd: 6, rate: 1 })
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
    expect(rig.shown().at(-1)).toBeGreaterThan(AT + MINUTE + 500)
  })

  it.each([1, -1] as const)('plays when the step %i reads another place', async (dir) => {
    const rig = await playing()
    rig.ask({ t: 'pause', ...STREAM })
    const edge = AT + 5 * SEGMENT_MS
    rig.ask({ t: 'seek', ...STREAM, atMs: dir === 1 ? edge - STEP_MS : edge })
    await rig.run(500)
    rig.recorder.locateMs = () => 100
    rig.ask({ t: 'step', ...STREAM, dir, cmd: 5 })
    await rig.run(20)
    rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
    await rig.run(1_500)
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'playing' })
    expect(rig.runs().at(-1)).toMatchObject({ cmd: 6, rate: 1 })
    expect(rig.shown().at(-1)).toBeGreaterThan(edge + 500)
  })
})

describe('what is read ahead', () => {
  it('and fails while the pictures before it play is handled where it is waited for', async () => {
    const lost: unknown[] = []
    const onLost = (reason: unknown): void => void lost.push(reason)
    process.on('unhandledRejection', onLost)
    try {
      const rig = new RecordedRig()
      rig.recorder.failsAt = (_, startMs) => startMs >= AT + SEGMENT_MS
      rig.openAt(AT)
      await rig.run(1_000)
      await vi.waitFor(() => expect(rig.shown().length).toBeGreaterThan(5))
      expect(lost).toEqual([])
      await rig.run(SEGMENT_MS)
      expect(rig.said('refused')).toMatchObject([{ reason: 'source-unavailable' }])
    } finally {
      process.off('unhandledRejection', onLost)
    }
  })
})
