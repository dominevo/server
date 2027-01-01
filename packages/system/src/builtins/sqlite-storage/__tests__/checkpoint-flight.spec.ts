/**
 * The shared cells the checkpoint worker marks and the serving thread reads
 * (`checkpoint-flight.ts`): a slow statement must be able to say whether a
 * checkpoint was running, with no message to a thread it cannot wait for.
 */
import { describe, expect, it } from 'vitest'
import {
  checkpointOverlap,
  createCheckpointFlight,
  isCheckpointFlight,
  markCheckpointEnd,
  markCheckpointStart,
} from '../checkpoint-flight.js'

describe('checkpoint flight', () => {
  it('reads none before the worker ran a pass', () => {
    expect(checkpointOverlap(createCheckpointFlight(), 1_000, 2_000)).toEqual({
      checkpoint: 'none',
    })
  })

  it('reads in-flight, with how long the pass has run, between start and end', () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, 10_000)
    expect(checkpointOverlap(flight, 10_200, 10_900)).toEqual({
      checkpoint: 'in-flight',
      checkpointMs: 900,
    })
  })

  it('reads ended-during, with the pass duration, when the pass ended inside the stretch', () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, 10_000)
    markCheckpointEnd(flight, 10_700)
    expect(checkpointOverlap(flight, 10_200, 10_900)).toEqual({
      checkpoint: 'ended-during',
      checkpointMs: 700,
    })
  })

  it('reads none when the last pass ended before the stretch began', () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, 10_000)
    markCheckpointEnd(flight, 10_100)
    expect(checkpointOverlap(flight, 10_200, 10_900)).toEqual({ checkpoint: 'none' })
  })

  it('a second pass after an ended one is in flight again', () => {
    const flight = createCheckpointFlight()
    markCheckpointStart(flight, 10_000)
    markCheckpointEnd(flight, 10_100)
    markCheckpointStart(flight, 20_000)
    expect(checkpointOverlap(flight, 20_100, 20_400).checkpoint).toBe('in-flight')
  })

  it('narrows only a buffer of its own size', () => {
    expect(isCheckpointFlight(createCheckpointFlight())).toBe(true)
    expect(isCheckpointFlight(new SharedArrayBuffer(4))).toBe(false)
    expect(isCheckpointFlight(new ArrayBuffer(16))).toBe(false)
  })
})
