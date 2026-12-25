import type { useT } from '../../i18n/index.js'

export type NetToolsT = ReturnType<typeof useT>['t']
type NetToolsKey = Parameters<NetToolsT>[0]

/** Every refusal a cap method or the byte path can name, and the sentence it is shown as. */
const REFUSAL_KEYS: Readonly<Record<string, NetToolsKey>> = {
  'host-key-unknown': 'refusal.hostKeyUnknown',
  'host-key-changed': 'refusal.hostKeyChanged',
  'unknown-host': 'refusal.unknownHost',
  'unknown-share': 'refusal.unknownShare',
  'no-sign-in': 'refusal.noSignIn',
  'sign-in-unavailable': 'refusal.signInUnavailable',
  'kind-not-supported': 'refusal.kindNotSupported',
  unreachable: 'refusal.unreachable',
  'sign-in-failed': 'refusal.signInFailed',
  'not-found': 'refusal.notFound',
  'not-a-file': 'refusal.notAFile',
  denied: 'refusal.denied',
  'outcome-unknown': 'refusal.outcomeUnknown',
  exists: 'refusal.exists',
  'read-only': 'refusal.readOnly',
  'no-byte-transport': 'refusal.noByteTransport',
  'node-offline': 'refusal.nodeOffline',
  'node-unreachable': 'refusal.nodeUnreachable',
  'no-node-streams': 'refusal.nodeStreams',
  'node-streams-unavailable': 'refusal.nodeStreams',
  'dial-failed': 'refusal.nodeStreamFailed',
  'ticket-unknown': 'refusal.nodeStreamFailed',
  'ticket-used': 'refusal.nodeStreamFailed',
  'ticket-expired': 'refusal.nodeStreamFailed',
  'wrong-role': 'refusal.nodeStreamFailed',
  'proof-invalid': 'refusal.nodeStreamFailed',
  'proof-expired': 'refusal.nodeStreamFailed',
  'peer-never-dialled': 'refusal.nodeStreamFailed',
  'already-pinned': 'refusal.alreadyPinned',
  'not-presented': 'refusal.notPresented',
  'earlier-step-failed': 'refusal.earlierStepFailed',
  'not-applicable': 'refusal.notApplicable',
}

/** The operator-facing sentence of a named refusal; an unnamed one keeps its name visible. */
export function refusalText(t: NetToolsT, reason: string): string {
  const key = REFUSAL_KEYS[reason]
  return key === undefined ? t('refusal.other', { reason }) : t(key)
}

/** Thrown inside a destructive `run` so the table can show why the row is still there. */
export class RefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RefusedError'
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
