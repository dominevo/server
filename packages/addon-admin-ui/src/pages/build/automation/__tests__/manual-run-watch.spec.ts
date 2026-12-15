import { describe, expect, it } from 'vitest'
import { RUN_APPEAR_TIMEOUT_MS, watchManualRun } from '../manual-run-watch'

const trace = (startedAt: number, kind: string) => ({
  startedAt,
  trigger: { kind, outcome: 'pass' as const, reason: 'x', vars: {} },
})

describe('watchManualRun', () => {
  const requestedAt = 100_000

  it('waits while no manual trace is newer than the request', () => {
    expect(
      watchManualRun({ traces: [trace(50_000, 'manual')], requestedAt, now: requestedAt + 1_000 }),
    ).toBe('waiting')
  })

  it('a newer manual trace answers the click', () => {
    expect(
      watchManualRun({ traces: [trace(100_500, 'manual')], requestedAt, now: requestedAt + 1_000 }),
    ).toBe('seen')
  })

  it('a newer trace of another trigger does not answer it', () => {
    expect(
      watchManualRun({ traces: [trace(100_500, 'event')], requestedAt, now: requestedAt + 1_000 }),
    ).toBe('waiting')
  })

  it('says missing once the wait is over and nothing appeared', () => {
    expect(
      watchManualRun({ traces: [], requestedAt, now: requestedAt + RUN_APPEAR_TIMEOUT_MS }),
    ).toBe('missing')
    expect(
      watchManualRun({ traces: undefined, requestedAt, now: requestedAt + RUN_APPEAR_TIMEOUT_MS }),
    ).toBe('missing')
  })
})
