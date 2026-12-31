/** The line that says how far the values of a stream are behind its pictures. */
import { describe, expect, it, vi } from 'vitest'
import { VALUE_OFFSET_WINDOW_MS } from '../limits.js'
import type { ValuePlace } from '../value-clock.js'
import { medianOf, ValueOffsets } from '../value-offsets.js'

const behind = (behindMs: number, sinceRunMs = 0): ValuePlace => ({
  timeMs: 0,
  by: behindMs < 0 ? 'held' : 'capture',
  behindMs,
  sinceRunMs,
})
const UNSTAMPED: ValuePlace = { timeMs: 0, by: 'unstamped', behindMs: null, sinceRunMs: null }

function offsets() {
  let now = 0
  const info = vi.fn()
  const made = new ValueOffsets({
    stream: 3,
    deviceId: 104,
    clock: { now: () => now },
    logger: { info },
  })
  made.begin(1)
  const lines = (): readonly Record<string, unknown>[] =>
    info.mock.calls.map(([, extras]) => ({ ...extras?.meta }))
  return {
    offsets: made,
    info,
    lines,
    /** A whole window: a value every 100 ms, 301 of them, the last of which ends it. */
    window(place: (index: number) => ValuePlace, node?: string): void {
      const startedAt = now
      for (let index = 0, full = false; !full; index += 1) {
        made.note(place(index), node)
        full = now - startedAt >= VALUE_OFFSET_WINDOW_MS
        now += 100
      }
    },
    pass(ms: number): void {
      now += ms
    },
  }
}

describe('the median', () => {
  it('is null for nothing, the middle one, or the mean of the two in the middle', () => {
    expect(medianOf([])).toBeNull()
    expect(medianOf([30, 10, 20])).toBe(20)
    expect(medianOf([40, 10, 20, 30])).toBe(25)
  })
})

describe('the offsets of the values of a stream', () => {
  it('says the first window of a node in one line, with the camera as a tag', () => {
    const rig = offsets()

    rig.window((index) => behind(180 + (index % 5) * 10, -4), 'agent-7')

    expect(rig.info).toHaveBeenCalledTimes(1)
    expect(rig.info.mock.calls[0]?.[0]).toBe('media stream value offset')
    expect(rig.info.mock.calls[0]?.[1]?.tags).toEqual({ deviceId: 104 })
    expect(rig.lines()).toEqual([
      {
        stream: 3,
        run: 1,
        runnerNodeId: 'agent-7',
        values: 301,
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

  it('does not say a steady offset again, and says one that moved', () => {
    const rig = offsets()

    rig.window(() => behind(200), 'hub')
    rig.window(() => behind(230), 'hub')
    rig.window(() => behind(215), 'hub')
    expect(rig.lines().map((line) => line['behindMedianMs'])).toEqual([200])

    rig.window(() => behind(260), 'hub')
    expect(rig.lines().map((line) => line['behindMedianMs'])).toEqual([200, 260])
  })

  it('keeps two nodes apart', () => {
    const rig = offsets()

    rig.window(() => behind(120))
    rig.offsets.note(behind(400), 'agent-7')
    rig.offsets.close()

    expect(
      rig.lines().map((line) => [line['runnerNodeId'], line['behindMedianMs'], line['values']]),
    ).toEqual([
      ['unknown', 120, 301],
      ['agent-7', 400, 1],
    ])
  })

  it('says what was gathered when the stream closes before a window is full, once', () => {
    const rig = offsets()
    rig.offsets.note(behind(150), 'hub')
    rig.pass(900)
    rig.offsets.note(behind(-20), 'hub')
    rig.pass(100)

    rig.offsets.close()
    rig.offsets.close()

    expect(rig.lines()).toMatchObject([
      { values: 2, windowMs: 1_000, behindMedianMs: 65, behindMinMs: -20, ahead: 1 },
    ])
  })

  it('says null, never 0, for values that gave no moment, and says it when they begin to', () => {
    const rig = offsets()

    rig.window(() => UNSTAMPED, 'hub')
    rig.window(() => UNSTAMPED, 'hub')
    rig.window(() => behind(0), 'hub')

    expect(
      rig.lines().map((line) => [line['behindMedianMs'], line['unstamped'], line['values']]),
    ).toEqual([
      [null, 301, 301],
      [0, 0, 301],
    ])
    expect(rig.lines()[0]).toMatchObject({ behindMinMs: null, behindMaxMs: null })
    expect(rig.lines()[0]?.['sinceRunMedianMs']).toBeNull()
  })

  it('ends the window of a run when the next one begins, under the number of the run it was gathered in', () => {
    const rig = offsets()
    rig.offsets.note(behind(100), 'hub')

    rig.offsets.begin(2)
    rig.offsets.note(behind(400), 'hub')
    rig.offsets.close()

    expect(rig.lines().map((line) => [line['run'], line['behindMedianMs']])).toEqual([
      [1, 100],
      [2, 400],
    ])
  })

  it('writes nothing for a stream that saw no value', () => {
    const rig = offsets()

    rig.offsets.close()

    expect(rig.info).not.toHaveBeenCalled()
  })
})
