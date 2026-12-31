/** The windows the offsets of a stream are gathered in. */
import { describe, expect, it, vi } from 'vitest'
import { VALUE_OFFSET_WINDOW_MS } from '../limits.js'
import type { ValuePlace } from '../value-clock.js'
import { type OffsetWindow, ValueOffsetLog } from '../value-offset-log.js'
import { medianOf, ValueOffsets } from '../value-offsets.js'
import { FakeClock } from './fixtures/fake-clock.js'

const behind = (behindMs: number, sinceRunMs = 0): ValuePlace => ({
  timeMs: 0,
  by: behindMs < 0 ? 'held' : 'capture',
  behindMs,
  sinceRunMs,
})
const UNSTAMPED: ValuePlace = { timeMs: 0, by: 'unstamped', behindMs: null, sinceRunMs: null }

function offsets() {
  const clock = new FakeClock()
  const windows: OffsetWindow[] = []
  const log = new ValueOffsetLog({ info: vi.fn(), warn: vi.fn() })
  vi.spyOn(log, 'note').mockImplementation((window) => {
    windows.push(window)
    return true
  })
  const made = new ValueOffsets({ stream: 3, deviceId: 104, clock, log })
  made.begin(1)
  return { offsets: made, clock, windows }
}

describe('the median', () => {
  it('is null for nothing, the middle one, or the mean of the two in the middle', () => {
    expect(medianOf([])).toBeNull()
    expect(medianOf([30, 10, 20])).toBe(20)
    expect(medianOf([40, 10, 20, 30])).toBe(25)
  })
})

describe('the windows of the offsets of a stream', () => {
  it('hands over a window 30 s after its first value, with all that came in it', () => {
    const { offsets: made, clock, windows } = offsets()

    for (let index = 0; index < 300; index += 1) {
      made.note(behind(180 + (index % 5) * 10, -4), 'agent-7')
      clock.advance(100)
    }

    expect(windows).toEqual([
      {
        deviceId: 104,
        stream: 3,
        run: 1,
        runnerNodeId: 'agent-7',
        values: 300,
        windowMs: VALUE_OFFSET_WINDOW_MS,
        behindMedianMs: 200,
        behindMinMs: 180,
        behindMaxMs: 220,
        sinceRunMedianMs: -4,
        ahead: 0,
        beforeRun: 0,
        unstamped: 0,
      },
    ])
  })

  it('ends a window by the clock when no value follows: detections hours apart are two windows', () => {
    const { offsets: made, clock, windows } = offsets()

    made.note(behind(120), 'hub')
    clock.advance(3 * 3_600_000)
    expect(windows).toMatchObject([
      { values: 1, windowMs: VALUE_OFFSET_WINDOW_MS, behindMedianMs: 120 },
    ])

    made.note(behind(900), 'hub')
    clock.advance(VALUE_OFFSET_WINDOW_MS)

    expect(
      windows.map((window) => [window.values, window.windowMs, window.behindMedianMs]),
    ).toEqual([
      [1, VALUE_OFFSET_WINDOW_MS, 120],
      [1, VALUE_OFFSET_WINDOW_MS, 900],
    ])
  })

  it('keeps two nodes apart, each with a window of its own', () => {
    const { offsets: made, clock, windows } = offsets()

    made.note(behind(120), undefined)
    clock.advance(10_000)
    made.note(behind(400), 'agent-7')
    clock.advance(20_000)
    expect(windows.map((window) => window.runnerNodeId)).toEqual(['unknown'])
    clock.advance(10_000)

    expect(windows.map((window) => [window.runnerNodeId, window.behindMedianMs])).toEqual([
      ['unknown', 120],
      ['agent-7', 400],
    ])
  })

  it('hands over what was gathered when the stream closes, with its real length, and leaves no timer', () => {
    const { offsets: made, clock, windows } = offsets()
    made.note(behind(150), 'hub')
    clock.advance(900)
    made.note(behind(-20), 'hub')
    clock.advance(100)

    made.close()
    made.close()
    clock.advance(VALUE_OFFSET_WINDOW_MS)

    expect(windows).toMatchObject([
      { values: 2, windowMs: 1_000, behindMedianMs: 65, behindMinMs: -20, ahead: 1 },
    ])
    expect(clock.pending).toBe(0)
  })

  it('says null, never 0, for values that gave no moment', () => {
    const { offsets: made, windows } = offsets()

    made.note(UNSTAMPED, 'hub')
    made.note(UNSTAMPED, 'hub')
    made.close()

    expect(windows).toMatchObject([
      {
        values: 2,
        unstamped: 2,
        behindMedianMs: null,
        behindMinMs: null,
        behindMaxMs: null,
        sinceRunMedianMs: null,
      },
    ])
  })

  it('ends the window of a run when the next one begins, under the number of the run it was gathered in', () => {
    const { offsets: made, windows } = offsets()
    made.note(behind(100), 'hub')

    made.begin(2)
    made.note(behind(400), 'hub')
    made.close()

    expect(windows.map((window) => [window.run, window.behindMedianMs])).toEqual([
      [1, 100],
      [2, 400],
    ])
  })

  it('hands over nothing for a stream that saw no value', () => {
    const { offsets: made, windows } = offsets()

    made.close()

    expect(windows).toEqual([])
  })
})
