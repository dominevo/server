import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  discardRequestBody,
  type DiscardLimits,
  type DiscardOutcome,
  type StartDiscardTimer,
} from '../discard-request-body.js'

interface FakeTimer {
  readonly ms: number
  readonly fire: () => void
  live: boolean
  restarts: number
}

/** Timers that only a spec fires: no test here waits for a clock. */
function manualTimers(): { readonly start: StartDiscardTimer; readonly timers: FakeTimer[] } {
  const timers: FakeTimer[] = []
  const start: StartDiscardTimer = (fire, ms) => {
    const timer: FakeTimer = { ms, fire, live: true, restarts: 0 }
    timers.push(timer)
    return {
      cancel: () => {
        timer.live = false
      },
      restart: () => {
        timer.restarts += 1
      },
    }
  }
  return { start, timers }
}

const LIMITS: DiscardLimits = { idleMs: 11, maxMs: 222, maxBytes: 1000 }

function discarding(limits: DiscardLimits = LIMITS) {
  const stream = new PassThrough()
  const clock = manualTimers()
  const exits: DiscardOutcome[] = []
  discardRequestBody({
    stream,
    limits,
    startTimer: clock.start,
    onExit: (outcome) => exits.push(outcome),
  })
  const timer = (ms: number): FakeTimer => {
    const found = clock.timers.find((candidate) => candidate.ms === ms)
    if (found === undefined) throw new Error(`no timer of ${String(ms)} ms`)
    return found
  }
  return {
    stream,
    exits,
    timers: clock.timers,
    idle: () => timer(LIMITS.idleMs),
    total: () => timer(LIMITS.maxMs),
  }
}

const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('discardRequestBody', () => {
  it('takes a body to its end, keeps none of it, and reports the bytes it dropped', async () => {
    const d = discarding()
    d.stream.write(Buffer.alloc(300))
    d.stream.write(Buffer.alloc(400))
    d.stream.end()
    await settled()
    expect(d.exits).toEqual([{ exit: 'ended', bytes: 700 }])
    expect(d.stream.readableLength).toBe(0)
    // Nothing is left armed: no clock can fire on a connection that went on to other work.
    expect(d.timers.map((timer) => timer.live)).toEqual([false, false])
  })

  it('never pauses the stream, however much arrives under the byte limit', async () => {
    const d = discarding({ ...LIMITS, maxBytes: 10_000_000 })
    for (let i = 0; i < 64; i += 1) d.stream.write(Buffer.alloc(100_000))
    await settled()
    expect(d.stream.isPaused()).toBe(false)
    expect(d.stream.readableLength).toBe(0)
    expect(d.exits).toEqual([])
  })

  it('counts the silence again from every byte, and stops on the silence limit', async () => {
    const d = discarding()
    d.stream.write(Buffer.alloc(10))
    d.stream.write(Buffer.alloc(10))
    await settled()
    expect(d.idle().restarts).toBe(2)
    expect(d.total().restarts).toBe(0)
    expect(d.exits).toEqual([])
    d.idle().fire()
    expect(d.exits).toEqual([{ exit: 'idle', bytes: 20 }])
    expect(d.total().live).toBe(false)
  })

  it('stops on the time limit while bytes are still arriving', async () => {
    const d = discarding()
    d.stream.write(Buffer.alloc(10))
    await settled()
    d.total().fire()
    expect(d.exits).toEqual([{ exit: 'time', bytes: 10 }])
    d.stream.write(Buffer.alloc(10))
    d.idle().fire()
    await settled()
    // One exit, whatever happens afterwards.
    expect(d.exits).toHaveLength(1)
  })

  it('stops on the first chunk that takes it past the byte limit', async () => {
    const d = discarding()
    d.stream.write(Buffer.alloc(1000))
    await settled()
    expect(d.exits).toEqual([])
    d.stream.write(Buffer.alloc(1))
    await settled()
    expect(d.exits).toEqual([{ exit: 'bytes', bytes: 1001 }])
  })

  it('reports a writer that left, and leaves the stream alone', async () => {
    const d = discarding()
    d.stream.write(Buffer.alloc(5))
    await settled()
    d.stream.destroy()
    await settled()
    expect(d.exits).toEqual([{ exit: 'closed', bytes: 5 }])
  })

  it('answers at once for a body that already ended or a stream already gone', async () => {
    const ended = new PassThrough()
    ended.end()
    ended.resume()
    await settled()
    const gone = new PassThrough()
    gone.destroy()
    const exits: DiscardOutcome[] = []
    const clock = manualTimers()
    for (const stream of [ended, gone]) {
      discardRequestBody({
        stream,
        limits: LIMITS,
        startTimer: clock.start,
        onExit: (o) => exits.push(o),
      })
    }
    expect(exits).toEqual([
      { exit: 'ended', bytes: 0 },
      { exit: 'closed', bytes: 0 },
    ])
    expect(clock.timers).toHaveLength(0)
  })
})
