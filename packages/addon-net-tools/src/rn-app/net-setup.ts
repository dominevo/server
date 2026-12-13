/**
 * net-setup — the pure rules of the host page: the four steps a host needs before it works (Reach,
 * Fingerprint, Sign-in, Shares) and the one action each carries, the action a refusal offers, which hosts
 * use a sign-in, whether removing a host may also remove its sign-in, and when a refused terminal tries
 * again by itself. No screen code: a spec drives every rule.
 */
import type {
  NetConnectionStepRow,
  NetConnectionTestRow,
  NetHostRow,
  NetIdentityRow,
} from './net-schemas.js'
import { needsHostKey } from './net-model.js'

export type SetupStepId = 'reach' | 'fingerprint' | 'signIn' | 'shares'
/** `ok` done; `todo` the person has to do it; `failed` it was tried and refused; `unknown` not asked yet or blocked by an earlier step. */
export type SetupStepState = 'ok' | 'todo' | 'failed' | 'unknown'
export type SetupAction =
  | 'confirm-fingerprint'
  | 'check-fingerprint'
  | 'fix-sign-in'
  | 'add-share'
  | 'retry'

export interface SetupStep {
  readonly id: SetupStepId
  readonly state: SetupStepState
  /** The one action that moves this step on; `null` when none helps (done, or waiting on an earlier step). */
  readonly action: SetupAction | null
  /** The named reason a test step gave, for its sentence. */
  readonly reason: NetConnectionStepRow['reason']
}

export interface SetupInput {
  /** The last test of the host; `null` until it ran. */
  readonly test: NetConnectionTestRow | null
  /** A fingerprint is confirmed for the host at its port. */
  readonly pinned: boolean
  readonly hasSignIn: boolean
  readonly shareCount: number
  /** The Terminal (SSH) switch is on. */
  readonly terminalOn: boolean
  /** The host has an sftp share: it signs in over SSH too, so it needs a confirmed fingerprint. */
  readonly hasSftpShare: boolean
}

function stepOf(test: NetConnectionTestRow | null, id: NetConnectionStepRow['step']) {
  return test?.steps.find((s) => s.step === id) ?? null
}

/** The steps in order (three when SSH is not used: no fingerprint). A step is blocked (`unknown`, no action) while an earlier one has not passed. */
export function setupSteps(input: SetupInput): readonly SetupStep[] {
  const reachStep = stepOf(input.test, 'reach')
  const keyStep = stepOf(input.test, 'host-key')
  const signStep = stepOf(input.test, 'sign-in')

  const reach: SetupStep =
    reachStep === null
      ? { id: 'reach', state: 'unknown', action: null, reason: null }
      : reachStep.outcome === 'ok'
        ? { id: 'reach', state: 'ok', action: null, reason: null }
        : { id: 'reach', state: 'failed', action: 'retry', reason: reachStep.reason }

  const changed = keyStep?.reason === 'host-key-changed'
  const fingerprint: SetupStep = changed
    ? { id: 'fingerprint', state: 'failed', action: 'check-fingerprint', reason: keyStep.reason }
    : input.pinned
      ? { id: 'fingerprint', state: 'ok', action: null, reason: null }
      : reach.state === 'ok' && keyStep?.hostKey != null
        ? { id: 'fingerprint', state: 'todo', action: 'confirm-fingerprint', reason: null }
        : { id: 'fingerprint', state: 'unknown', action: null, reason: null }

  const signIn: SetupStep = !input.hasSignIn
    ? { id: 'signIn', state: 'todo', action: 'fix-sign-in', reason: 'no-sign-in' }
    : signStep?.outcome === 'ok'
      ? { id: 'signIn', state: 'ok', action: null, reason: null }
      : signStep?.outcome === 'failed'
        ? { id: 'signIn', state: 'failed', action: 'fix-sign-in', reason: signStep.reason }
        : { id: 'signIn', state: 'unknown', action: null, reason: null }

  const shares: SetupStep =
    // A host needs at least one connection: the terminal, or a share. Shares only count as a step when they are
    // missing (todo) or present (ok); with the Terminal on and none added the step does not exist.
    input.shareCount > 0
      ? { id: 'shares', state: 'ok', action: null, reason: null }
      : { id: 'shares', state: 'todo', action: 'add-share', reason: null }

  // The fingerprint is an SSH fact: a host with the Terminal off and no sftp share has none to confirm.
  const sshUsed = input.terminalOn || input.hasSftpShare
  const sharesRequired = input.shareCount > 0 || !input.terminalOn
  const all = sshUsed ? [reach, fingerprint, signIn, shares] : [reach, signIn, shares]
  return sharesRequired ? all : all.filter((step) => step.id !== 'shares')
}

/** Every step passed: the host page shows one "Ready" line instead of the checklist. */
export function isHostReady(steps: readonly SetupStep[]): boolean {
  return steps.every((s) => s.state === 'ok')
}

/**
 * Which tab-less screen a refusal leads to. A changed fingerprint is the hard stop and only goes to the check
 * screen; an unconfirmed one is confirmed in place; a node that is offline has no action and is only named.
 */
export function refusalAction(reason: string): SetupAction | null {
  if (reason === 'host-key-changed') return 'check-fingerprint'
  if (needsHostKey(reason)) return 'confirm-fingerprint'
  if (reason === 'no-sign-in' || reason === 'sign-in-failed' || reason === 'sign-in-unavailable')
    return 'fix-sign-in'
  if (reason === 'unknown-share') return 'add-share'
  return null
}

/** The hosts that use a sign-in, as the host's own sign-in or as one of its shares'. */
export function identityUsers(
  identityId: string,
  hosts: readonly NetHostRow[],
): readonly NetHostRow[] {
  return hosts.filter(
    (h) => h.identityId === identityId || h.shares.some((s) => s.identityId === identityId),
  )
}

/** "Also remove the sign-in" is offered only when this host is the sign-in's only user. */
export function removableWithHost(
  host: NetHostRow,
  hosts: readonly NetHostRow[],
  identities: readonly NetIdentityRow[],
): NetIdentityRow | null {
  if (host.identityId === null) return null
  const identity = identities.find((i) => i.id === host.identityId)
  if (identity === undefined) return null
  const others = identityUsers(
    identity.id,
    hosts.filter((h) => h.id !== host.id),
  )
  return others.length === 0 ? identity : null
}

/** What a terminal's reconnect depends on: the confirmed fingerprint and the sign-in (and its revision). */
export function terminalRetryToken(input: {
  readonly fingerprint: string | null
  readonly identityId: string | null
  readonly signInRevision: number
}): string {
  return `${input.fingerprint ?? '-'}|${input.identityId ?? '-'}|${String(input.signInRevision)}`
}

/** A refused terminal tries again by itself when what it was refused for changed (not for other refusals). */
export function shouldAutoReconnect(
  refusedReason: string | null,
  previousToken: string,
  token: string,
): boolean {
  if (refusedReason === null || previousToken === token) return false
  return (
    refusalAction(refusedReason) === 'confirm-fingerprint' ||
    refusalAction(refusedReason) === 'fix-sign-in'
  )
}
