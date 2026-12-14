/**
 * addon-job-model — one addon package update as a job, pure. The hub answers `addons.updatePackage`
 * when the new version is installed and the addon restarted, so the job runs until that answer and has
 * no percentage (none exists). A refused update arrives as an answer with `success: false`.
 */
import type { AddonActionResult } from './system-schemas.js'

/** The kit's `JobState`, restated so this file imports nothing from the host. */
export type AddonJobState =
  | {
      readonly kind: 'running'
      readonly progress: { readonly kind: 'unknown' }
    }
  | { readonly kind: 'succeeded' }
  | {
      readonly kind: 'failed'
      readonly error: { readonly name: string; readonly message?: string }
    }

export interface AddonJob {
  readonly packageName: string
  readonly version: string
  readonly state: AddonJobState
}

export function startedAddonJob(packageName: string, version: string): AddonJob {
  return {
    packageName,
    version,
    state: { kind: 'running', progress: { kind: 'unknown' } },
  }
}

function failed(job: AddonJob, name: string, message: string | null): AddonJob {
  const error = message === null || message === '' ? { name } : { name, message }
  return { ...job, state: { kind: 'failed', error } }
}

export function addonJobAfterResult(job: AddonJob, result: AddonActionResult): AddonJob {
  return result.success
    ? { ...job, state: { kind: 'succeeded' } }
    : failed(job, 'update-refused', result.error)
}

/** The call itself threw: the hub was unreachable, or it restarted under the request. */
export function addonJobAfterCallError(job: AddonJob, message: string): AddonJob {
  return failed(job, 'call-failed', message)
}

export function isAddonJobRunning(job: AddonJob | null): boolean {
  return job !== null && job.state.kind === 'running'
}
