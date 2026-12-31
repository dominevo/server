/** What of the offsets of every stream is written, and how often. */
import { describe, expect, it, vi } from 'vitest'
import { VALUE_OFFSET_LINE_EVERY_MS } from '../limits.js'
import { type OffsetWindow, ValueOffsetLog } from '../value-offset-log.js'

const window = (over: Partial<OffsetWindow> = {}): OffsetWindow => ({
  deviceId: 104,
  stream: 3,
  run: 1,
  runnerNodeId: 'agent-7',
  values: 12,
  windowMs: 30_000,
  behindMedianMs: 200,
  behindMinMs: 180,
  behindMaxMs: 220,
  sinceRunMedianMs: -4,
  ahead: 0,
  beforeRun: 0,
  unstamped: 0,
  ...over,
})

function log() {
  let now = 0
  const info = vi.fn()
  const warn = vi.fn()
  return {
    log: new ValueOffsetLog({ info, warn }, () => now),
    info,
    warn,
    medians: (): readonly unknown[] =>
      info.mock.calls.map(([, extras]) => extras?.meta?.['behindMedianMs']),
    pass(ms: number): void {
      now += ms
    },
  }
}

describe('the log of the offsets', () => {
  it('writes a camera and node the first time, with the camera as a tag and all it was told', () => {
    const { log: made, info } = log()

    expect(made.note(window())).toBe(true)

    const { deviceId, ...meta } = window()
    expect(info).toHaveBeenCalledWith('media stream value offset', { tags: { deviceId }, meta })
  })

  it('does not write an unchanged offset again: not for another stream, another run or hours later', () => {
    const { log: made, medians, pass } = log()
    made.note(window())

    pass(VALUE_OFFSET_LINE_EVERY_MS * 100)
    expect(made.note(window({ stream: 9, run: 4, behindMedianMs: 230 }))).toBe(false)
    expect(made.note(window({ behindMedianMs: 151 }))).toBe(false)

    expect(medians()).toEqual([200])
  })

  it('writes one that moved, compared with what was written last', () => {
    const { log: made, medians, pass } = log()
    made.note(window())
    pass(VALUE_OFFSET_LINE_EVERY_MS)

    made.note(window({ behindMedianMs: 240 }))
    made.note(window({ behindMedianMs: 250 }))

    expect(medians()).toEqual([200, 250])
  })

  it('writes an offset that keeps moving once a minute at most', () => {
    const { log: made, medians, pass } = log()
    made.note(window())

    for (let second = 1; second <= 150; second += 1) {
      pass(1_000)
      made.note(window({ behindMedianMs: second % 2 === 0 ? 200 : 900 }))
    }

    // At 60 s it stands where it was written, so the next that moved is the one at 61 s; a minute
    // after that it stands there again, and the one at 122 s is written.
    expect(medians()).toEqual([200, 900, 200])
  })

  it('keeps cameras and nodes apart', () => {
    const { log: made, info } = log()

    made.note(window())
    made.note(window({ deviceId: 105 }))
    made.note(window({ runnerNodeId: 'hub' }))
    made.note(window())

    expect(info).toHaveBeenCalledTimes(3)
  })

  it('writes unknown as null, and writes it when it becomes known', () => {
    const { log: made, medians, pass } = log()

    made.note(window({ behindMedianMs: null }))
    made.note(window({ behindMedianMs: null }))
    pass(VALUE_OFFSET_LINE_EVERY_MS)
    made.note(window({ behindMedianMs: 0 }))

    expect(medians()).toEqual([null, 0])
  })

  it('says once per camera that its values could not be placed', () => {
    const { log: made, warn } = log()

    made.placingFailed(104, 1, new Error('no clock'))
    made.placingFailed(104, 2, new Error('no clock'))
    made.placingFailed(105, 1, 'gone')

    expect(warn.mock.calls.map(([, extras]) => [extras?.tags?.deviceId, extras?.meta])).toEqual([
      [104, { stream: 1, error: 'no clock' }],
      [105, { stream: 1, error: 'gone' }],
    ])
  })
})
