/**
 * Which key a hub takes for the author of a package, from one build of it (planning#909). Pure and
 * without imports of its own: the cryptography is handed in. It decides nothing about whether a
 * build runs, and it never accepts a key that signed nothing.
 */
import type { AppBuildSignature, AppKeyHandover } from '../capabilities/app-source.cap.js'
import type { AppBuildVerifier } from './app-build-signature-state.js'
import { type AppBuildSigningInput, appBuildSigningText } from './app-build-signing.js'
import { APP_KEY_HANDOVERS_MAX, appKeyHandoverText, isAppPublicKey } from './app-key-handover.js'

/** A key with its fingerprint, as a hub remembers it. */
export interface AppKnownKey {
  readonly publicKey: string
  readonly fingerprint: string
}

export type AppKeyHandoverBreak =
  | 'no-handovers'
  /** More than `APP_KEY_HANDOVERS_MAX`: the list is not walked at all. */
  | 'too-many-handovers'
  | 'no-step-from-the-known-key'
  | 'malformed-step'
  /** A step that does not start at the key the step before it ended on. */
  | 'step-out-of-order'
  | 'step-does-not-verify'
  | 'does-not-reach-the-key'

export type AppKeyHandoverWalk =
  | { readonly status: 'reached'; readonly steps: number }
  | { readonly status: 'broken'; readonly reason: AppKeyHandoverBreak }

export interface AppKeyHandoverWalkInput {
  readonly packageName: string
  /** The key the walk starts from: the one already accepted. */
  readonly from: AppKnownKey
  /** The fingerprint of the key the walk must end on. */
  readonly to: string
  readonly handovers: readonly AppKeyHandover[] | null | undefined
  readonly verifier: AppBuildVerifier
}

const broken = (reason: AppKeyHandoverBreak): AppKeyHandoverWalk => ({ status: 'broken', reason })

const isStep = (step: unknown): step is AppKeyHandover =>
  typeof step === 'object' &&
  step !== null &&
  'from' in step &&
  'publicKey' in step &&
  'signature' in step &&
  typeof step.from === 'string' &&
  typeof step.publicKey === 'string' &&
  typeof step.signature === 'string'

/**
 * Follow the handovers from the known key to the wanted one. Every step is verified with the key
 * the step before it ended on; the first one that fails stops the walk. Never throws.
 */
export function walkAppKeyHandovers(input: AppKeyHandoverWalkInput): AppKeyHandoverWalk {
  const { packageName, from, to, handovers, verifier } = input
  if (!Array.isArray(handovers) || handovers.length === 0) return broken('no-handovers')
  if (handovers.length > APP_KEY_HANDOVERS_MAX) return broken('too-many-handovers')
  const steps: readonly unknown[] = handovers
  const start = steps.findIndex((step) => isStep(step) && step.from === from.fingerprint)
  if (start === -1) return broken('no-step-from-the-known-key')
  let current = from
  for (const [index, step] of steps.slice(start).entries()) {
    if (!isStep(step)) return broken('malformed-step')
    if (step.from !== current.fingerprint) return broken('step-out-of-order')
    const text = appKeyHandoverText({
      packageName,
      fromFingerprint: step.from,
      publicKey: step.publicKey,
    })
    const fingerprint = verifier.fingerprintOf(step.publicKey)
    if (text.status !== 'ok' || fingerprint === null) return broken('malformed-step')
    if (!verifier.verify(current.publicKey, text.text, step.signature)) {
      return broken('step-does-not-verify')
    }
    current = { publicKey: step.publicKey, fingerprint }
    if (fingerprint === to) return { status: 'reached', steps: index + 1 }
  }
  return broken('does-not-reach-the-key')
}

/** One build of a package, with what its manifest says about who signed it. */
export interface AppAuthorKeyQuestion {
  readonly build: AppBuildSigningInput
  readonly signature: AppBuildSignature | null | undefined
  readonly publicKey: string | null | undefined
  readonly handovers: readonly AppKeyHandover[] | null | undefined
  /** The key the hub accepted for the package before, or `null`. */
  readonly known: AppKnownKey | null
  readonly verifier: AppBuildVerifier
}

/** Why a build says nothing about its author's key. */
export type AppAuthorKeySilence =
  | 'no-signature'
  /** Signed, and the manifest names no key: a build signed with a key of this project. */
  | 'no-public-key'
  | 'malformed-signature'
  | 'malformed-public-key'
  | 'key-id-is-not-the-fingerprint'
  | 'values-refused'
  | 'digest-missing'
  | 'does-not-verify'

export type AppAuthorKeyDecision =
  /** Nothing changes: the build proves no key. */
  | { readonly kind: 'silent'; readonly reason: AppAuthorKeySilence }
  /** Signed with the key already accepted. */
  | { readonly kind: 'known' }
  /** A proven key to remember without a question. */
  | {
      readonly kind: 'remember'
      readonly how: 'first-install' | 'handover'
      readonly key: AppKnownKey
      /** Handovers walked; 0 for a first install. */
      readonly steps: number
    }
  /** A proven key that is not the accepted one and that no unbroken walk reaches. */
  | { readonly kind: 'pending'; readonly key: AppKnownKey; readonly reason: AppKeyHandoverBreak }

const silent = (reason: AppAuthorKeySilence): AppAuthorKeyDecision => ({ kind: 'silent', reason })

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/**
 * A key is only ever taken from a build whose signature verifies under it. With no key known the
 * first proven one is remembered; a different proven one is remembered only at the end of an
 * unbroken handover walk, and waits for an administrator otherwise. Never throws.
 */
export function decideAppAuthorKey(question: AppAuthorKeyQuestion): AppAuthorKeyDecision {
  const { build, signature, publicKey, handovers, known, verifier } = question
  if (signature === null || signature === undefined) return silent('no-signature')
  if (!isText(signature.keyId) || !isText(signature.value)) return silent('malformed-signature')
  if (publicKey === null || publicKey === undefined) return silent('no-public-key')
  const fingerprint = isAppPublicKey(publicKey) ? verifier.fingerprintOf(publicKey) : null
  if (fingerprint === null) return silent('malformed-public-key')
  if (signature.keyId !== fingerprint) return silent('key-id-is-not-the-fingerprint')
  const signed = appBuildSigningText(build)
  if (signed.status === 'refused') return silent('values-refused')
  if (signed.status === 'unknown') return silent('digest-missing')
  if (!verifier.verify(publicKey, signed.text, signature.value)) return silent('does-not-verify')
  const key: AppKnownKey = { publicKey, fingerprint }
  if (known === null) return { kind: 'remember', how: 'first-install', key, steps: 0 }
  if (known.fingerprint === fingerprint) return { kind: 'known' }
  const walk = walkAppKeyHandovers({
    packageName: build.packageName,
    from: known,
    to: fingerprint,
    handovers,
    verifier,
  })
  return walk.status === 'reached'
    ? { kind: 'remember', how: 'handover', key, steps: walk.steps }
    : { kind: 'pending', key, reason: walk.reason }
}
