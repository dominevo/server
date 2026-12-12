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
  /** The key pinned for a saved host and port, or `null`. Reads the caller's own pins only. */
  readonly pinFor: (hostId: string, port: number) => Promise<NetKnownHost | null>
  /** The caller's own identity only: another user's id resolves as missing. */
  readonly resolveSignIn: (identityId: string) => Promise<ResolvedSignIn>
  readonly now?: () => number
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

/**
 * One connection to the port answers the first two steps: the host key scan is the
 * TCP connect, so there is no separate port probe. A scan that says `unreachable` is a
 * reach failure; any other answer proves the port answered.
 */
async function scanStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<ScanOutcome> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  try {
    const scan = await deps.reach.scanSshHostKey(input.reachNodeId, input.address, input.port)
    if (scan.kind === 'refused' && scan.reason === 'unreachable')
      return {
        reach: stopped('reach', 'failed', 'unreachable', scan.detail),
        scan: null,
      }
    return { reach: ok('reach', { latencyMs: now() - startedAt }), scan }
  } catch (error) {
    return {
      reach: stopped(
        'reach',
        'failed',
        'failed',
        `the reach node did not answer: ${messageOf(error)}`,
      ),
      scan: null,
    }
  }
}

interface ScanOutcome {
  readonly reach: NetConnectionStep
  readonly scan: NetReachScanResult | null
}

interface KeyStepResult {
  readonly step: NetConnectionStep
  /** The pinned key a sign-in may be sent to; `null` when there is none to trust. */
  readonly trusted: NetSshHostKey | null
}

async function hostKeyStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
  scan: NetReachScanResult,
): Promise<KeyStepResult> {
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
 * Reach, then host key, then sign-in, each answered by name (reach and host key come from one scan). A step runs only
 * if the one before it succeeded; the sign-in additionally needs a PINNED key
 * that matches, so a secret is never sent to a server nobody confirmed.
 */
export async function runConnectionTest(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<NetConnectionTest> {
  const { reach, scan } = await scanStep(deps, input)
  if (reach.outcome !== 'ok' || scan === null)
    return {
      steps: [
        reach,
        stopped('host-key', 'skipped', 'earlier-step-failed', null),
        stopped('sign-in', 'skipped', 'earlier-step-failed', null),
      ],
    }
  const key = await hostKeyStep(deps, input, scan)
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
