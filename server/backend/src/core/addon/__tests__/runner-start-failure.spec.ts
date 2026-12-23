/** Which runner states fail a restart, and which stay a warning. */
import { describe, expect, it } from 'vitest'
import { type ListedRunner, runnerStartFailure } from '../runner-convergence.js'

function row(state: string | null, refusal: string | null = null): ListedRunner {
  return { name: 'r', addonIds: ['a'], pid: 7, state, restartCount: 5, refusal }
}

describe('runnerStartFailure', () => {
  it('the breaker tripping and a refusal are failures', () => {
    expect(runnerStartFailure(row('failed'), false)?.kind).toBe('failed')
    const refused = runnerStartFailure(row('refused', 'needs a licence'), false)
    expect(refused).toMatchObject({ kind: 'failed', reason: 'needs a licence' })
  })

  it('a slow healthy start stays a warning, even with capabilities still missing', () => {
    expect(runnerStartFailure(row('starting'), true)).toBeNull()
    expect(runnerStartFailure(row('running'), true)).toBeNull()
  })

  it('a runner in crash backoff is not terminal and not restarted', () => {
    expect(runnerStartFailure(row('crashed'), true)?.kind).toBe('crashing')
    expect(runnerStartFailure(row('crashed'), false)).toBeNull()
  })

  it('stopped is an intentional stop or a shutdown, never a failed start', () => {
    expect(runnerStartFailure(row('stopped'), true)).toBeNull()
  })

  it('an unknown row or state is never a failure', () => {
    expect(runnerStartFailure(undefined, true)).toBeNull()
    expect(runnerStartFailure(row(null), true)).toBeNull()
  })
})
