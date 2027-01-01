/**
 * The text an author signs, with the key that is leaving, to hand a package over to a new key
 * (planning#909). Pure and without imports, like the signing text of a build: the author's command
 * and the hub build the same bytes.
 */
import { type AppBuildSigningRefusal, signedLineProblem } from './app-build-signing.js'

/** The first line: what is signed, and the version of this format. */
export const APP_KEY_HANDOVER_HEADER = 'dominevo-app-key/1'

/** A package names at most this many handovers; a longer list is not walked at all. */
export const APP_KEY_HANDOVERS_MAX = 16

export interface AppKeyHandoverInput {
  readonly packageName: string
  /** The fingerprint of the key that signs the handover: the one that is leaving. */
  readonly fromFingerprint: string
  /** The key that takes over: its 32 bytes in base64, as the build manifest spells it. */
  readonly publicKey: string
}

export type AppKeyHandoverRefusal = AppBuildSigningRefusal | 'not-a-public-key'

export type AppKeyHandoverText =
  | { readonly status: 'ok'; readonly text: string }
  | {
      readonly status: 'refused'
      readonly field: keyof AppKeyHandoverInput
      readonly reason: AppKeyHandoverRefusal
    }

const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * 32 bytes in base64 with its padding, in the one spelling those bytes have: the last digit of the
 * 43 carries four bits only, so a digit with the other two set would be a second name for one key.
 */
const PUBLIC_KEY_BASE64 = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/

/** `true` for the base64 of exactly 32 bytes, spelled the one way they can be. */
export const isAppPublicKey = (value: unknown): value is string =>
  typeof value === 'string' && PUBLIC_KEY_BASE64.test(value)

/** `true` for a key fingerprint: 64 lowercase hex digits. */
export const isAppKeyFingerprint = (value: unknown): value is string =>
  typeof value === 'string' && SHA256_HEX.test(value)

function fingerprintProblem(value: unknown): AppKeyHandoverRefusal | null {
  if (typeof value !== 'string') return 'not-a-string'
  return SHA256_HEX.test(value) ? null : 'not-a-sha256'
}

function publicKeyProblem(value: unknown): AppKeyHandoverRefusal | null {
  if (typeof value !== 'string') return 'not-a-string'
  return PUBLIC_KEY_BASE64.test(value) ? null : 'not-a-public-key'
}

/** Four lines joined with `\n`, none after the last; what is signed is their UTF-8 bytes. Never throws. */
export function appKeyHandoverText(input: AppKeyHandoverInput): AppKeyHandoverText {
  const { packageName, fromFingerprint, publicKey } = input
  const problems: Readonly<Record<keyof AppKeyHandoverInput, AppKeyHandoverRefusal | null>> = {
    packageName: signedLineProblem(packageName),
    fromFingerprint: fingerprintProblem(fromFingerprint),
    publicKey: publicKeyProblem(publicKey),
  }
  const fields = ['packageName', 'fromFingerprint', 'publicKey'] as const
  for (const field of fields) {
    const reason = problems[field]
    if (reason !== null) return { status: 'refused', field, reason }
  }
  const lines = [APP_KEY_HANDOVER_HEADER, packageName, fromFingerprint, publicKey]
  return { status: 'ok', text: lines.join('\n') }
}

/** The first 16 digits of a fingerprint in groups of four: what a screen shows a person. */
export function shownKeyFingerprint(fingerprint: string): string {
  return (fingerprint.slice(0, 16).match(/.{1,4}/g) ?? []).join(' ')
}
