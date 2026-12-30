/** A device's change is delivered when its rows are written, not at the outbox's next tick (D1334). */
import { describe, expect, it } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { type EvaluationCycleHost, scheduleEvaluation } from '../evaluation-cycle.js'
import type { NcIncomingEvent, NcIntakeReport } from '../event-intake.js'

const event = (kind: NcIncomingEvent['kind']): NcIncomingEvent => ({
  kind,
  origin: 'sensor',
  subject: {
    kind,
    recordId: 'sensor-1',
    deviceId: 5,
    timestamp: 1_000,
    classNames: [],
    zones: [],
  },
  log: () => ({ tags: { deviceId: 5 }, meta: {} }),
})

const report = (kind: NcIncomingEvent['kind'], enqueued: number): NcIntakeReport => ({
  recordId: 'sensor-1',
  kind,
  delivery: 'immediate',
  origin: 'sensor',
  candidates: 1,
  outcomes: [
    { ruleId: 'r', ruleName: 'Bell', matched: true, cooldown: 'clear', enqueued, targetIds: ['t'] },
  ],
})

function host(
  enqueued: number,
  deliverNow: () => Promise<void>,
): EvaluationCycleHost & { readonly warns: () => readonly string[] } {
  const rec = makeLogRecorder()
  return {
    evalChain: Promise.resolve(),
    evaluationActive: true,
    evaluateAndEnqueue: async (incoming) => report(incoming.kind, enqueued),
    deliverNow,
    logger: rec.logger,
    warns: () => rec.entries.filter((e) => e.level === 'warn').map((e) => e.message),
  }
}

describe('delivery right after a device event', () => {
  it.each([
    ['device-event', 1, 1],
    ['device-event', 0, 0],
    ['object-event', 1, 0],
  ] as const)('%s with %i rows queued: %i immediate deliveries', async (kind, queued, times) => {
    let calls = 0
    const h = host(queued, async () => void (calls += 1))
    scheduleEvaluation(h, event(kind))
    await h.evalChain
    expect(calls).toBe(times)
  })

  it('the next evaluation does not wait for the send', async () => {
    const h = host(1, () => new Promise(() => undefined))
    scheduleEvaluation(h, event('device-event'))
    await expect(
      Promise.race([
        h.evalChain.then(() => 'free'),
        new Promise((resolve) => setTimeout(() => resolve('held'), 200)),
      ]),
    ).resolves.toBe('free')
  })

  it('a failed immediate delivery is said, and breaks nothing', async () => {
    const h = host(1, async () => Promise.reject(new Error('store down')))
    scheduleEvaluation(h, event('device-event'))
    await h.evalChain
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.warns()).toEqual([expect.stringContaining('immediate delivery of a device event')])
  })
})
