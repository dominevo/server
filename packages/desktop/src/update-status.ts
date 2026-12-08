/**
 * The updater's state, as the bundled viewer sees it (`DesktopUpdateStatus`).
 * Pure: `auto-updater.ts` supplies the inputs.
 *
 * `ready` is reported only when an install would be ACCEPTED: on macOS an update
 * electron-updater has downloaded is not installable until the native updater has
 * staged it (`native-staging-watch.ts`), and a manual quit before that installs
 * nothing. Until then the status stays `downloading`.
 */
import type { DesktopInstallUpdateResult, DesktopUpdateStatus } from '@dominevo/viewer-bridge'
import type { InstallOutcome } from './install-update'

export interface UpdateStatusInput {
  readonly available: boolean
  readonly downloaded: boolean
  readonly checking: boolean
  readonly version: string | null
  readonly error: string | null
  /** 0..100 while a download runs. */
  readonly percent: number
  /** `true`/`false` on macOS (native staging); `null` where there is no such step. */
  readonly staged: boolean | null
}

export function toDesktopUpdateStatus(input: UpdateStatusInput): DesktopUpdateStatus {
  if (input.error !== null) return { state: 'error', reason: input.error }
  if (input.downloaded) {
    if (input.staged === false) return { state: 'downloading', percent: 100 }
    return { state: 'ready', version: input.version ?? 'unknown' }
  }
  if (input.available) {
    return { state: 'downloading', percent: Math.max(0, Math.min(100, Math.round(input.percent))) }
  }
  if (input.checking) return { state: 'checking' }
  return { state: 'idle' }
}

/** `null` outcome = nothing was downloaded. */
export function toInstallResult(outcome: InstallOutcome | null): DesktopInstallUpdateResult {
  if (outcome === null) return { status: 'no-update' }
  if (outcome.kind === 'installing') return { status: 'installing' }
  if (outcome.kind === 'refused-not-staged') return { status: 'refused-not-staged' }
  return { status: 'failed', message: outcome.message }
}
