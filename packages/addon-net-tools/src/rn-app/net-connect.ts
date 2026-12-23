/**
 * net-connect — the pure rules of the first connection, three steps: the address (does the machine answer),
 * the sign-in, the confirmation ("is this the right machine?"). Nothing is saved before the person's tap on
 * the last step, and no secret is sent to a machine whose key is not confirmed: the sign-in is tried right
 * after the tap. A key that CHANGED is its own outcome, never a softer one.
 */
import {
  NEW_HOST_DRAFT,
  NEW_IDENTITY_DRAFT,
  NO_SIGN_IN,
  portOf,
  type HostDraft,
  type IdentityDraft,
} from './net-model.js'
import type { HostKey, NetConnectionTestRow, NetHostSystem } from './net-schemas.js'

export type ConnectStep = 'address' | 'access' | 'confirm'
export const CONNECT_STEPS: readonly ConnectStep[] = ['address', 'access', 'confirm']

export interface ConnectDraft {
  readonly address: string
  /** Optional: the address names the machine when this is empty. */
  readonly label: string
  readonly port: string
  readonly system: NetHostSystem
  readonly reachNodeId: string
  /** A sign-in typed here, or one already saved. */
  readonly signIn: 'new' | 'saved'
  readonly identityId: string
  readonly username: string
  readonly method: IdentityDraft['method']
  readonly password: string
  readonly privateKey: string
  readonly passphrase: string
}

export const NEW_CONNECT_DRAFT: ConnectDraft = {
  address: '',
  label: '',
  port: NEW_HOST_DRAFT.port,
  system: NEW_HOST_DRAFT.system,
  reachNodeId: NEW_HOST_DRAFT.reachNodeId,
  signIn: 'new',
  identityId: NO_SIGN_IN,
  username: '',
  method: 'password',
  password: '',
  privateKey: '',
  passphrase: '',
}

export function connectName(draft: ConnectDraft): string {
  const label = draft.label.trim()
  return label === '' ? draft.address.trim() : label
}

export function addressReady(draft: ConnectDraft): boolean {
  return draft.address.trim() !== '' && portOf(draft.port) !== null
}

export function accessReady(draft: ConnectDraft): boolean {
  if (draft.signIn === 'saved') return draft.identityId !== NO_SIGN_IN
  if (draft.username.trim() === '') return false
  return draft.method === 'password' ? draft.password !== '' : draft.privateKey.trim() !== ''
}

export type ReachOutcome =
  /** The port answered; `hostKey` is the key it presented (`null`: none to show, nothing to confirm). */
  | { readonly kind: 'answers'; readonly hostKey: HostKey | null }
  | { readonly kind: 'silent'; readonly detail: string | null }

function stepOf(test: NetConnectionTestRow, id: NetConnectionTestRow['steps'][number]['step']) {
  return test.steps.find((s) => s.step === id) ?? null
}

/** Step 1: what the test of a machine not yet saved says. */
export function reachOutcome(test: NetConnectionTestRow): ReachOutcome {
  const reach = stepOf(test, 'reach')
  if (reach === null || reach.outcome !== 'ok')
    return { kind: 'silent', detail: reach?.detail ?? null }
  return { kind: 'answers', hostKey: stepOf(test, 'host-key')?.hostKey ?? null }
}

/** The sign-in the flow saves: named after the machine; `id` set on a second try, so it is updated in place. */
export function connectIdentityDraft(draft: ConnectDraft, id: string | null): IdentityDraft {
  return {
    ...NEW_IDENTITY_DRAFT,
    id,
    label: connectName(draft),
    username: draft.username.trim(),
    method: draft.method,
    password: draft.password,
    privateKey: draft.privateKey,
    passphrase: draft.passphrase,
  }
}

/** The machine the flow creates: the terminal on, at the port asked, with that sign-in. */
export function connectHostDraft(draft: ConnectDraft, identityId: string): HostDraft {
  return {
    ...NEW_HOST_DRAFT,
    label: connectName(draft),
    address: draft.address.trim(),
    system: draft.system,
    reachNodeId: draft.reachNodeId,
    identityId,
    ssh: true,
    port: draft.port,
  }
}

/** Only the key the person READ may be confirmed: the one the saved machine presents has to be the same. */
export function sameHostKey(shown: HostKey, presented: HostKey | null): boolean {
  return (
    presented !== null && presented.keyType === shown.keyType && presented.sha256 === shown.sha256
  )
}

export type SignInOutcome =
  | { readonly kind: 'ready' }
  /** The machine refused the user name or the secret: back to step 2, same machine. */
  | { readonly kind: 'refused'; readonly detail: string | null }
  | { readonly kind: 'key-changed' }
  | { readonly kind: 'failed'; readonly reason: string | null; readonly detail: string | null }

/** After the confirmation: what the test of the saved machine says about the sign-in. */
export function signInOutcome(test: NetConnectionTestRow): SignInOutcome {
  const key = stepOf(test, 'host-key')
  if (key?.reason === 'host-key-changed') return { kind: 'key-changed' }
  const failed = test.steps.find((s) => s.outcome === 'failed') ?? null
  if (failed === null) return { kind: 'ready' }
  if (failed.step === 'sign-in' && failed.reason === 'sign-in-failed')
    return { kind: 'refused', detail: failed.detail }
  return { kind: 'failed', reason: failed.reason, detail: failed.detail }
}
