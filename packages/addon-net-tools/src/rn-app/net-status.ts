/**
 * net-status — which kit status a host fact is shown as. A passed step is online, a step still to do is
 * degraded, a failed one is failed, and one not checked yet is unknown (never offline: no answer is not a
 * bad answer). A confirmed fingerprint is online, an unconfirmed one degraded.
 */
import type { StatusKind } from '@dominevo/viewer-kit'
import type { KeyState } from './net-model.js'
import type { SetupStepState } from './net-setup.js'

export function stepStatus(state: SetupStepState): StatusKind {
  switch (state) {
    case 'ok':
      return 'online'
    case 'todo':
      return 'degraded'
    case 'failed':
      return 'failed'
    default:
      return 'unknown'
  }
}

export function keyStatus(state: KeyState): StatusKind {
  return state === 'pinned' ? 'online' : 'degraded'
}
