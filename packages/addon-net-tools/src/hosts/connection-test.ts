import type {
  NetConnectionReason,
  NetConnectionStep,
  NetConnectionTest,
  NetKnownHost,
  NetReachScanResult,
  NetSshHostKey,
} from '@dominevo/types'
import type { ReachPort } from '../reach-port.js'
import type { ResolvedSignIn } from './identity-vault.js'

/** What the test reads from the hub; nothing here writes or arms a trust confirm. */
export interface ConnectionTestDeps {
  readonly reach: ReachPort
  /** The key pinned for a saved host and port, or `null`. */
  readonly pinFor: (hostId: string, port: number) => Promise<NetKnownHost | null>
  readonly resolveSignIn: (identityId: string) => Promise<ResolvedSignIn>
}

export interface ConnectionTestInput {
  readonly address: string
  readonly port: number
  readonly reachNodeId: string
  readonly identityId: string | null
  readonly hostId?: string | undefined
}

/** The folder the sign-in step lists: the sign-in's own start folder. */
export const SIGN_IN_PROBE_PATH = '.'

type StepId = NetConnectionStep['step']

function ok(step: StepId, extra: Partial<NetConnectionStep> = {}): NetConnectionStep {
  return {
    step,
    outcome: 'ok',
    reason: null,
    detail: null,
    latencyMs: null,
    hostKey: null,
    ...extra,
  }
}

function stopped(
  step: StepId,
  outcome: 'failed' | 'skipped',
  reason: NetConnectionReason,
  detail: string | null,
  extra: Partial<NetConnectionStep> = {},
): NetConnectionStep {
  return {
    step,
    outcome,
    reason,
    detail,
    latencyMs: null,
    hostKey: null,
    ...extra,
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function reachStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<NetConnectionStep> {
  try {
    const [probe] = await deps.reach.probePorts(input.reachNodeId, input.address, [input.port])
    return probe !== undefined && probe.open
      ? ok('reach', { latencyMs: probe.latencyMs })
      : stopped('reach', 'failed', 'unreachable', `port ${String(input.port)} did not answer`)
  } catch (error) {
    return stopped(
      'reach',
      'failed',
      'failed',
      `the reach node did not answer: ${messageOf(error)}`,
    )
  }
}

interface KeyStepResult {
  readonly step: NetConnectionStep
  /** The pinned key a sign-in may be sent to; `null` when there is none to trust. */
  readonly trusted: NetSshHostKey | null
}

async function hostKeyStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<KeyStepResult> {
  let scan: NetReachScanResult
  try {
    scan = await deps.reach.scanSshHostKey(input.reachNodeId, input.address, input.port)
  } catch (error) {
    return {
      step: stopped('host-key', 'failed', 'failed', messageOf(error)),
      trusted: null,
    }
  }
  if (scan.kind !== 'presented')
    return {
      step: stopped('host-key', 'failed', scan.reason, scan.detail),
      trusted: null,
    }
  const presented = scan.hostKey
  let pinned: NetKnownHost | null
  try {
    pinned = input.hostId === undefined ? null : await deps.pinFor(input.hostId, input.port)
  } catch (error) {
    return {
      step: stopped('host-key', 'failed', 'failed', messageOf(error)),
      trusted: null,
    }
  }
  if (pinned === null)
    return {
      step: stopped('host-key', 'failed', 'host-key-unknown', null, {
        hostKey: presented,
      }),
      trusted: null,
    }
  if (pinned.hostKey.sha256 !== presented.sha256)
    return {
      step: stopped('host-key', 'failed', 'host-key-changed', null, {
        hostKey: presented,
      }),
      trusted: null,
    }
  return {
    step: ok('host-key', { hostKey: presented }),
    trusted: pinned.hostKey,
  }
}

async function signInStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
  trusted: NetSshHostKey,
): Promise<NetConnectionStep> {
  if (input.identityId === null)
    return stopped('sign-in', 'failed', 'no-sign-in', 'no sign-in is chosen')
  let resolved: ResolvedSignIn
  try {
    resolved = await deps.resolveSignIn(input.identityId)
  } catch (error) {
    return stopped('sign-in', 'failed', 'sign-in-unavailable', messageOf(error))
  }
  if (resolved.kind === 'missing')
    return stopped('sign-in', 'failed', 'no-sign-in', resolved.detail)
  if (resolved.kind === 'unavailable')
    return stopped('sign-in', 'failed', 'sign-in-unavailable', resolved.detail)
  try {
    const listed = await deps.reach.sftpList(
      input.reachNodeId,
      {
        address: input.address,
        port: input.port,
        pinnedSha256: trusted.sha256,
      },
      resolved.signIn,
      SIGN_IN_PROBE_PATH,
    )
    if (listed.kind === 'listed') return ok('sign-in')
    if (listed.reason === 'host-key-changed')
      return stopped('sign-in', 'failed', 'host-key-changed', null, {
        hostKey: listed.presented,
      })
    const reason: NetConnectionReason =
      listed.reason === 'sign-in-failed' || listed.reason === 'unreachable'
        ? listed.reason
        : 'failed'
    return stopped('sign-in', 'failed', reason, listed.detail)
  } catch (error) {
    return stopped('sign-in', 'failed', 'failed', messageOf(error))
  }
}

/**
 * Reach, then host key, then sign-in, each answered by name. A step runs only
 * if the one before it succeeded; the sign-in additionally needs a PINNED key
 * that matches, so a secret is never sent to a server nobody confirmed.
 */
export async function runConnectionTest(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<NetConnectionTest> {
  const reach = await reachStep(deps, input)
  if (reach.outcome !== 'ok')
    return {
      steps: [
        reach,
        stopped('host-key', 'skipped', 'earlier-step-failed', null),
        stopped('sign-in', 'skipped', 'earlier-step-failed', null),
      ],
    }
  const key = await hostKeyStep(deps, input)
  if (key.trusted === null)
    return {
      steps: [
        reach,
        key.step,
        stopped(
          'sign-in',
          'skipped',
          key.step.reason ?? 'earlier-step-failed',
          'no sign-in is sent to a host key that is not confirmed and matching',
        ),
      ],
    }
  return {
    steps: [reach, key.step, await signInStep(deps, input, key.trusted)],
  }
}
