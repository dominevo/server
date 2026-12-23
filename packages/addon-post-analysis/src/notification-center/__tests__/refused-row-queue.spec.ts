/**
 * planning#1505 — the refused-row queue on its own: one timer, growing gaps, a cap, a rule that is
 * gone, and a shutdown that says what it held once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeLogRecorder } from './grouped-harness.js'
import type { NcEnqueueResult } from '../enqueue-result.js'
import type { NcOutboxEnqueueInput } from '../outbox.js'
import { NcRefusedRowQueue } from '../refused-row-queue.js'

function row(n: number): NcOutboxEnqueueInput {
  return {
    ruleId: 'r1',
    targetId: `t${n}`,
    deviceId: 104,
    recordKind: 'calendar-events',
    recordId: `rec-${n}`,
    dedupRef: `rec-${n}`,
    payload: {
      ruleName: 'r',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 104, className: 'person', zones: [], timestamp: 1 },
    },
  }
}

function refusedAll(inputs: readonly NcOutboxEnqueueInput[]): NcEnqueueResult {
  return {
    inserted: 0,
    rows: inputs.map((input) => ({ id: `id-${input.targetId}`, status: 'failed', error: 'down' })),
  }
}

function build(options: { cap?: number; wanted?: () => Promise<boolean> } = {}) {
  const recording = makeLogRecorder()
  const attempts: number[] = []
  const forgotten: string[] = []
  const state = { up: false }
  const queue = new NcRefusedRowQueue({
    enqueue: async (inputs) => {
      attempts.push(Date.now())
      return state.up
        ? {
            inserted: inputs.length,
            rows: inputs.map((i) => ({ id: `id-${i.targetId}`, status: 'queued' as const })),
          }
        : refusedAll(inputs)
    },
    wanted: options.wanted ?? (async () => true),
    forget: (ids) => forgotten.push(...ids),
    logger: recording.logger,
    ...(options.cap !== undefined ? { cap: options.cap } : {}),
  })
  return { queue, recording, attempts, forgotten, state }
}

describe('NcRefusedRowQueue (planning#1505)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('tries on growing gaps and gives up after about a minute with an error naming device and target', async () => {
    const h = build()
    const inputs = [row(1)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    await vi.advanceTimersByTimeAsync(70_000)
    expect(h.attempts).toHaveLength(6)
    const gaps = h.attempts.map((at, i) => at - (h.attempts[i - 1] ?? h.attempts[0] ?? 0))
    expect(gaps.slice(1)).toEqual([2_000, 5_000, 10_000, 20_000, 20_000])
    const gaveUp = h.recording.lines.filter((l) => l.msg.endsWith('— not enqueued'))
    expect(gaveUp).toHaveLength(1)
    expect(gaveUp[0]?.tags['deviceId']).toBe(104)
    expect(gaveUp[0]?.meta['targetId']).toBe('t1')
    expect(h.forgotten).toEqual(['id-t1'])
    expect(h.queue.size).toBe(0)
  })

  it('lands the row once the store is back and calls onLanded', async () => {
    const h = build()
    const inputs = [row(1)]
    const landed = vi.fn()
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row', onLanded: landed })
    await vi.advanceTimersByTimeAsync(1_200)
    h.state.up = true
    await vi.advanceTimersByTimeAsync(2_500)
    expect(landed).toHaveBeenCalledTimes(1)
    expect(h.queue.size).toBe(0)
  })

  it('is capped: the oldest refused row is dropped with an error', () => {
    const h = build({ cap: 2 })
    const inputs = [row(1), row(2), row(3)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    expect(h.queue.size).toBe(2)
    const dropped = h.recording.lines.filter((l) => l.level === 'error')
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.meta['targetId']).toBe('t1')
    h.queue.stop()
  })

  it('drops a row whose rule is gone instead of writing it', async () => {
    const h = build({ wanted: async () => false })
    const inputs = [row(1)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(h.attempts).toHaveLength(0)
    expect(h.queue.size).toBe(0)
  })

  it('gives a row up after its last gap when asking about its rule keeps failing', async () => {
    const h = build({
      wanted: async () => {
        throw new Error('rules unreadable')
      },
    })
    const inputs = [row(1)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    await vi.advanceTimersByTimeAsync(70_000)
    expect(h.attempts).toHaveLength(0)
    expect(h.recording.lines.filter((l) => l.msg.endsWith('— not enqueued'))).toHaveLength(1)
    expect(h.queue.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stop() says what is held once, writes nothing and arms nothing', async () => {
    const h = build()
    const inputs = [row(1), row(2)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    h.queue.stop()
    await vi.advanceTimersByTimeAsync(70_000)
    expect(h.attempts).toHaveLength(0)
    expect(
      h.recording.lines.filter((l) => l.msg.includes('stopped with refused rows')),
    ).toHaveLength(1)
    expect(h.recording.lines.filter((l) => l.msg.endsWith('— not enqueued'))).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds ONE timer however many rows are refused', () => {
    const h = build()
    const inputs = [row(1), row(2), row(3)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    h.queue.offer([row(4)], refusedAll([row(4)]), { what: 'notification row' })
    expect(vi.getTimerCount()).toBe(1)
    h.queue.stop()
  })

  it('its timer does not keep the process alive', () => {
    // Real timers: only an un-refed one is missing from the active resources.
    vi.useRealTimers()
    const refed = (): number =>
      process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length
    const h = build()
    const before = refed()
    const inputs = [row(1)]
    h.queue.offer(inputs, refusedAll(inputs), { what: 'notification row' })
    const after = refed()
    h.queue.stop()
    expect(after).toBe(before)
  })
})
