import type { AutomationRunTrace } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { activationsOf, eventLabelOf } from '../trigger-history-model'

function trace(
  runId: string,
  outcome: AutomationRunTrace['outcome'],
  vars: AutomationRunTrace['trigger']['vars'],
  lastAt: number,
  failure?: string,
): AutomationRunTrace {
  return {
    runId,
    outcome,
    startedAt: lastAt - 100,
    endedAt: lastAt,
    lastAt,
    trigger: { kind: 'device-fired', outcome: 'pass', reason: 'fired', vars },
    conditions: [],
    steps:
      failure === undefined
        ? []
        : [{ path: 'actions.0', kind: 'cap', outcome: 'error', message: failure }],
    repeat: 1,
  }
}

describe('activationsOf', () => {
  const traces = [
    trace('a', 'ran', { deviceId: 7, eventType: 'PRESS_SHORT', sourceId: 'channel 2' }, 1000),
    trace('b', 'skipped-cooldown', { deviceId: 7, eventType: 'PRESS_SHORT' }, 2000),
    trace('c', 'failed', { deviceId: 7, eventType: 'PRESS_LONG' }, 3000, 'target offline'),
    trace('d', 'ran', { deviceId: 9, eventType: 'PRESS_SHORT' }, 4000),
  ]

  it('lists the runs that fired, newest first, skips never', () => {
    expect(activationsOf(traces, 7).map((a) => a.runId)).toEqual(['c', 'a'])
  })

  it('keeps only the runs of the row source device', () => {
    expect(activationsOf(traces, 9).map((a) => a.runId)).toEqual(['d'])
  })

  it('names the event and the failure message', () => {
    const [failed, ok] = activationsOf(traces, 7)
    expect(ok).toMatchObject({ outcome: 'ok', event: 'PRESS_SHORT · channel 2', message: null })
    expect(failed).toMatchObject({ outcome: 'failed', message: 'target offline' })
  })

  it('bounds the list', () => {
    expect(activationsOf(traces, 7, 1)).toHaveLength(1)
  })

  it('has no event label without an event type', () => {
    expect(eventLabelOf(trace('x', 'ran', { deviceId: 7 }, 1))).toBeNull()
  })
})
