import { describe, expect, it } from 'vitest'
import {
  parseServerActionResult,
  parseServerStatus,
  type ServerActionResult,
  type ServerStatus,
} from '../home/home-schemas.js'
import {
  isJobRunning,
  jobAfterCallError,
  jobAfterResult,
  jobAfterStatus,
  jobAfterTimeout,
  startedJob,
} from '../home/update-job-model.js'
import { RAW_STATUS } from './fixtures.js'

function result(raw: Record<string, unknown>): ServerActionResult {
  const parsed = parseServerActionResult({ accepted: true, restarting: true, message: '', ...raw })
  if (parsed === null) throw new Error('the fixture did not parse')
  return parsed
}
function status(raw: Record<string, unknown>): ServerStatus {
  const parsed = parseServerStatus({ ...RAW_STATUS, ...raw })
  if (parsed === null) throw new Error('the fixture did not parse')
  return parsed
}

describe('a server update followed as a job', () => {
  const started = startedJob('1.5.0')
  it('runs with unknown progress from the moment it is started', () => {
    expect(started.state).toEqual({ kind: 'running', progress: { kind: 'unknown' } })
    expect(isJobRunning(started)).toBe(true)
    expect(isJobRunning(null)).toBe(false)
  })
  it('an accepted answer keeps it running: the node has not restarted yet', () => {
    expect(jobAfterResult(started, result({ targetVersion: '1.5.0' })).state.kind).toBe('running')
  })
  it('takes the target the hub named over the one the screen guessed', () => {
    expect(jobAfterResult(started, result({ targetVersion: '1.5.1' })).target).toBe('1.5.1')
  })
  it('a refusal fails with the reason the hub gave', () => {
    const refused = jobAfterResult(
      started,
      result({ accepted: false, restarting: false, message: 'busy', reason: 'update-in-progress' }),
    )
    expect(refused.state).toEqual({
      kind: 'failed',
      error: { name: 'update-in-progress', message: 'busy' },
    })
  })
  it('an already-current answer succeeds at once', () => {
    expect(jobAfterResult(started, result({ outcome: 'already-current' })).state.kind).toBe(
      'succeeded',
    )
  })
  it('a call that threw fails with its message', () => {
    expect(jobAfterCallError(started, 'timeout').state).toEqual({
      kind: 'failed',
      error: { name: 'call-failed', message: 'timeout' },
    })
  })
  it('succeeds only when the node RUNS the target with nothing staged', () => {
    expect(jobAfterStatus(started, status({})).state.kind).toBe('running')
    expect(jobAfterStatus(started, status({ pendingVersion: '1.5.0' })).state.kind).toBe('running')
    expect(
      jobAfterStatus(started, status({ runningVersion: '1.5.0', pendingVersion: null })).state.kind,
    ).toBe('succeeded')
  })
  it('a status never revives a job that already ended', () => {
    const failed = jobAfterCallError(started, 'x')
    expect(jobAfterStatus(failed, status({ runningVersion: '1.5.0' }))).toBe(failed)
  })
  it('a node that never reaches the target fails by name when the wait ends', () => {
    expect(jobAfterTimeout(started).state).toEqual({
      kind: 'failed',
      error: { name: 'server-not-on-target' },
    })
    const done = jobAfterStatus(started, status({ runningVersion: '1.5.0' }))
    expect(jobAfterTimeout(done)).toBe(done)
  })
})
