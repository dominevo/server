/**
 * What the signature of an app build says, decided the same way wherever it is asked (planning#909).
 * Pure and without imports: the cryptography is handed in, so a phone and Node run this one decision
 * over their own Ed25519 and sha256. It reports; it never decides whether a build runs.
 */
import type { AppBuildSignature } from '../capabilities/app-source.cap.js'
import type { AppAuthor } from '../capabilities/apps.cap.js'
import { type AppBuildSigningInput, appBuildSigningText } from './app-build-signing.js'

export const APP_BUILD_SIGNATURE_STATES = [
  /** Signed with a key of this project, for a package of this project. */
  'signed-ours',
  /** Signed with the key the hub accepted for the package's author. */
  'signed-author',
  /** A package of this project signed with a development key, which only a beta shell hands in. */
  'signed-dev',
  'unsigned',
  /** A signature that is not good for these values under any key the checker may use. */
  'bad-signature',
  /** Signed with a key the hub saw and nobody accepted yet. */
  'key-changed',
  /** A digest or the author's accepted key is missing: nothing can be said yet, ask again. */
  'unknown',
] as const
export type AppBuildSignatureState = (typeof APP_BUILD_SIGNATURE_STATES)[number]

/** Why the state is what it is: one word per branch, for the log line next to the state. */
export type AppBuildSignatureReason =
  | 'verified'
  | 'no-signature'
  /** No signature on a package whose author already has an accepted key: an error, not a habit. */
  | 'no-signature-key-accepted'
  /** The signature is not `{ keyId, value }` with two non-empty strings. */
  | 'malformed-signature'
  /** `appBuildSigningText` refused the values: no signature can speak for them. */
  | 'values-refused'
  | 'digest-missing'
  /** The signature names a key the checker was not given. */
  | 'key-not-known'
  /** A signed build of an author for whom no accepted key is known here. */
  | 'no-accepted-key'
  /** The accepted key is not 32 bytes, or its fingerprint is not the one beside it. */
  | 'accepted-key-malformed'
  | 'does-not-verify'
  | 'key-not-accepted'

/** The two primitives, on text as it travels. Neither may throw. */
export interface AppBuildVerifier {
  /** sha256 of the 32 bytes `publicKey` is the base64 of, lowercase hex; `null` when it is not that. */
  fingerprintOf(publicKey: string): string | null
  /** Ed25519 of `signature` (base64 of 64 bytes) over the UTF-8 bytes of `text`. */
  verify(publicKey: string, text: string, signature: string): boolean
}

/** Key id to public key (base64 of 32 bytes). */
export type AppBuildKeyring = Readonly<Record<string, string>>

/**
 * Whose key a build is held against. The CALLER decides which one applies, from the package name:
 * a name on its own list is `ours` and nothing the hub says about an author is looked at.
 */
export type AppBuildTrust =
  | {
      readonly kind: 'ours'
      readonly keys: AppBuildKeyring
      /** Handed in only by a shell built for the beta channel; absent everywhere else. */
      readonly devKeys?: AppBuildKeyring | undefined
    }
  | {
      readonly kind: 'author'
      /** `author` of the app as `apps.listApps` gave it. */
      readonly author?: AppAuthor | null | undefined
    }

export interface AppBuildSignatureCheck {
  readonly build: AppBuildSigningInput
  readonly signature: AppBuildSignature | null | undefined
  readonly trust: AppBuildTrust
  readonly verifier: AppBuildVerifier
}

export interface AppBuildSignatureVerdict {
  readonly state: AppBuildSignatureState
  readonly reason: AppBuildSignatureReason
}

const say = (
  state: AppBuildSignatureState,
  reason: AppBuildSignatureReason,
): AppBuildSignatureVerdict => ({ state, reason })

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The signature comes from JSON nobody has to have checked. */
function wellFormed(signature: unknown): signature is AppBuildSignature {
  if (typeof signature !== 'object' || signature === null) return false
  return 'keyId' in signature && 'value' in signature
    ? isText(signature.keyId) && isText(signature.value)
    : false
}

/** An own key of the ring only: `constructor` and the like name no key. */
function keyOf(ring: AppBuildKeyring | undefined, keyId: string): string | undefined {
  if (ring === undefined || !Object.hasOwn(ring, keyId)) return undefined
  return ring[keyId]
}

function oursState(
  trust: Extract<AppBuildTrust, { kind: 'ours' }>,
  text: string,
  signature: AppBuildSignature,
  verifier: AppBuildVerifier,
): AppBuildSignatureVerdict {
  const released = keyOf(trust.keys, signature.keyId)
  const key = released ?? keyOf(trust.devKeys, signature.keyId)
  if (key === undefined) return say('bad-signature', 'key-not-known')
  if (!verifier.verify(key, text, signature.value)) return say('bad-signature', 'does-not-verify')
  return say(released === undefined ? 'signed-dev' : 'signed-ours', 'verified')
}

function authorState(
  author: AppAuthor | null | undefined,
  text: string,
  signature: AppBuildSignature,
  verifier: AppBuildVerifier,
): AppBuildSignatureVerdict {
  if (author === null || author === undefined) return say('unknown', 'no-accepted-key')
  if (verifier.fingerprintOf(author.acceptedKey) !== author.fingerprint) {
    return say('bad-signature', 'accepted-key-malformed')
  }
  if (signature.keyId === author.fingerprint) {
    return verifier.verify(author.acceptedKey, text, signature.value)
      ? say('signed-author', 'verified')
      : say('bad-signature', 'does-not-verify')
  }
  if (signature.keyId === author.pendingFingerprint) return say('key-changed', 'key-not-accepted')
  return say('bad-signature', 'key-not-known')
}

/**
 * The state of one build. In order: no signature is `unsigned` whatever else is wrong; values no
 * signature can speak for are `bad-signature`; a missing digest is `unknown`; then the key decides,
 * and with no accepted key of the author known it is `unknown` too.
 * Never throws.
 */
export function appBuildSignatureState(check: AppBuildSignatureCheck): AppBuildSignatureVerdict {
  const { build, signature, trust, verifier } = check
  if (signature === null || signature === undefined) {
    const expected = trust.kind === 'author' && trust.author !== null && trust.author !== undefined
    return say('unsigned', expected ? 'no-signature-key-accepted' : 'no-signature')
  }
  if (!wellFormed(signature)) return say('bad-signature', 'malformed-signature')
  const signed = appBuildSigningText(build)
  if (signed.status === 'refused') return say('bad-signature', 'values-refused')
  if (signed.status === 'unknown') return say('unknown', 'digest-missing')
  return trust.kind === 'ours'
    ? oursState(trust, signed.text, signature, verifier)
    : authorState(trust.author, signed.text, signature, verifier)
}
