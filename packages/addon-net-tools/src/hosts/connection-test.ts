import type {
  NetConnectionReason,
  NetConnectionStep,
  NetConnectionTest,
  NetKnownHost,
  NetReachScanResult,
  NetShareProtocol,
  NetSmbEncryption,
  NetSmbMinDialect,
  NetSmbSigning,
  NetSshHostKey,
} from '@dominevo/types'
import type { ReachPort } from '../reach-port.js'
import { unservedProtocolRefusal } from '../reach/share-backend.js'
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
  readonly port?: number | undefined
  readonly reachNodeId: string
  readonly identityId: string | null
  readonly hostId?: string | undefined
  /** Absent means SSH. Only `sftp` has a backend and a connection shape today. */
  readonly protocol?: NetShareProtocol | undefined
  /** SMB: the share to tree-connect; absent signs in without one. */
  readonly shareName?: string | undefined
  readonly smbSigning?: NetSmbSigning | undefined
  readonly smbEncryption?: NetSmbEncryption | undefined
  readonly smbMinDialect?: NetSmbMinDialect | undefined
}

const SSH_PORT = 22
const SMB_PORT = 445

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
    const scan = await deps.reach.scanSshHostKey(
      input.reachNodeId,
      input.address,
      input.port ?? SSH_PORT,
    )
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
    pinned =
      input.hostId === undefined ? null : await deps.pinFor(input.hostId, input.port ?? SSH_PORT)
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
    // The backend's own probe, run from the reach node: it signs in with the pinned key and hangs up.
    const listed = await deps.reach.shareProbe(input.reachNodeId, {
      protocol: 'sftp',
      connection: {
        target: {
          address: input.address,
          port: input.port ?? SSH_PORT,
          pinnedSha256: trusted.sha256,
        },
        signIn: resolved.signIn,
      },
    })
    if (listed.kind === 'reachable') return ok('sign-in')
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

/** Reach by a plain TCP connect from the node: SMB has no SSH key to scan. */
async function tcpReachStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
  port: number,
): Promise<NetConnectionStep> {
  try {
    const probe = await deps.reach.tcpProbe(input.reachNodeId, input.address, port)
    if (probe.kind === 'open') return ok('reach', { latencyMs: probe.latencyMs })
    return stopped(
      'reach',
      'failed',
      probe.reason === 'unreachable' ? 'unreachable' : 'failed',
      probe.detail,
    )
  } catch (error) {
    return stopped(
      'reach',
      'failed',
      'failed',
      `the reach node did not answer: ${messageOf(error)}`,
    )
  }
}

/** The SMB sign-in: the backend's own probe, run from the reach node (a tree connect when a share is named). */
async function smbSignInStep(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
  port: number,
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
    const probed = await deps.reach.shareProbe(input.reachNodeId, {
      protocol: 'smb',
      connection: {
        target: { address: input.address, port, share: input.shareName ?? null },
        signIn: resolved.signIn,
        signing: input.smbSigning ?? 'required',
        encryption: input.smbEncryption ?? 'if-offered',
        minDialect: input.smbMinDialect ?? 'SMB2',
      },
    })
    if (probed.kind === 'reachable') return ok('sign-in')
    if (probed.reason === 'host-key-changed')
      return stopped('sign-in', 'failed', 'failed', 'an SMB server presents no host key')
    const reason: NetConnectionReason =
      probed.reason === 'sign-in-failed' || probed.reason === 'unreachable'
        ? probed.reason
        : 'failed'
    return stopped('sign-in', 'failed', reason, probed.detail)
  } catch (error) {
    return stopped('sign-in', 'failed', 'failed', messageOf(error))
  }
}

/** Reach (TCP), host key (not applicable: SMB has none), sign-in. */
async function smbConnectionTest(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<NetConnectionTest> {
  const port = input.port ?? SMB_PORT
  const reach = await tcpReachStep(deps, input, port)
  if (reach.outcome !== 'ok')
    return {
      steps: [
        reach,
        stopped('host-key', 'skipped', 'earlier-step-failed', null),
        stopped('sign-in', 'skipped', 'earlier-step-failed', null),
      ],
    }
  return {
    steps: [
      reach,
      stopped('host-key', 'skipped', 'not-applicable', 'SMB has no host key to confirm'),
      await smbSignInStep(deps, input, port),
    ],
  }
}

/**
 * Reach, then host key, then sign-in (SSH, or `sftp`; another protocol is refused by name), each answered by name (reach and host key come from one scan). A step runs only
 * if the one before it succeeded; the sign-in additionally needs a PINNED key
 * that matches, so a secret is never sent to a server nobody confirmed.
 */
export async function runConnectionTest(
  deps: ConnectionTestDeps,
  input: ConnectionTestInput,
): Promise<NetConnectionTest> {
  if (input.protocol === 'smb') return smbConnectionTest(deps, input)
  if (input.protocol !== undefined && input.protocol !== 'sftp') {
    // No backend serves it yet: refused by name before any connection is made.
    const refusal = unservedProtocolRefusal(input.protocol)
    return {
      steps: [
        stopped('reach', 'failed', 'failed', refusal.detail),
        stopped('host-key', 'skipped', 'earlier-step-failed', null),
        stopped('sign-in', 'skipped', 'earlier-step-failed', null),
      ],
    }
  }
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
