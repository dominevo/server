/**
 * update-job-model — a node's server update as one job, pure. The hub answers `applyServerUpdate` when
 * the new version is INSTALLED, not when it runs: the node then restarts, and the job is done only once
 * the node reports the target as its running version. Until then the job is running, with no percentage
 * (none exists).
 */
import type { ServerActionResult, ServerStatus } from './home-schemas.js'

/** The kit's `JobState`, restated so this file imports nothing from the host. */
export type UpdateJobState =
  | { readonly kind: 'queued' }
  | { readonly kind: 'running'; readonly progress: { readonly kind: 'unknown' } }
  | { readonly kind: 'succeeded' }
  | {
      readonly kind: 'failed'
      readonly error: { readonly name: string; readonly message?: string }
    }

export interface UpdateJob {
  readonly state: UpdateJobState
  /** The version the node must report for the job to be done; `null` until the hub names it. */
  readonly target: string | null
}

/** How long a node may take to come back on the target after it accepted the update. */
export const UPDATE_SETTLE_TIMEOUT_MS = 10 * 60_000

const RUNNING: UpdateJobState = { kind: 'running', progress: { kind: 'unknown' } }

export function startedJob(target: string | null): UpdateJob {
  return { state: RUNNING, target }
}

function failed(name: string, message: string, target: string | null): UpdateJob {
  return { state: { kind: 'failed', error: message === '' ? { name } : { name, message } }, target }
}

/** The call itself threw (the hub was unreachable, the session ended). */
export function jobAfterCallError(job: UpdateJob, message: string): UpdateJob {
  return failed('call-failed', message, job.target)
}

/** What the hub answered. Accepted means installed: the job keeps running until the node reports the target. */
export function jobAfterResult(job: UpdateJob, result: ServerActionResult): UpdateJob {
  const target = result.targetVersion ?? job.target
  if (result.outcome === 'already-current') return { state: { kind: 'succeeded' }, target }
  if (result.outcome === 'failed')
    return failed(result.reason ?? 'failed', result.error ?? result.message, target)
  if (!result.accepted)
    return failed(result.reason ?? result.outcome ?? 'refused', result.message, target)
  return { state: RUNNING, target }
}

/** A status read while the job runs: done when the node runs the target and nothing is still staged. */
export function jobAfterStatus(job: UpdateJob, status: ServerStatus): UpdateJob {
  if (job.state.kind !== 'running' || job.target === null) return job
  const onTarget = status.runningVersion === job.target && status.pendingVersion === null
  return onTarget ? { state: { kind: 'succeeded' }, target: job.target } : job
}

/** The node did not report the target in time. Its state is not known: it may still come back. */
export function jobAfterTimeout(job: UpdateJob): UpdateJob {
  return job.state.kind === 'running' ? failed('server-not-on-target', '', job.target) : job
}

export function isJobRunning(job: UpdateJob | null): boolean {
  return job !== null && job.state.kind === 'running'
}
