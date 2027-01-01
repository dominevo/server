/**
 * Ed25519 keys for one test run: made when asked, used there, gone with the process. No key is
 * ever read from or written to a file.
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import type { AppBuildSignature, AppKeyHandover } from '../../capabilities/app-source.cap.js'
import { type AppBuildSigningInput, appBuildSigningText } from '../app-build-signing.js'
import { nodeAppBuildVerifier } from '../app-build-verifier-node.js'
import { appKeyHandoverText } from '../app-key-handover.js'

export interface RunKey {
  /** The 32 public bytes, base64. */
  readonly publicKey: string
  readonly fingerprint: string
  /** The signature over the UTF-8 bytes of `text`, base64. */
  readonly sign: (text: string) => string
}

export function runKey(): RunKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const { x } = publicKey.export({ format: 'jwk' })
  if (typeof x !== 'string') throw new Error('a generated key has public bytes')
  const raw = Buffer.from(x, 'base64url').toString('base64')
  const fingerprint = nodeAppBuildVerifier.fingerprintOf(raw)
  if (fingerprint === null) throw new Error('a generated key has a fingerprint')
  return {
    publicKey: raw,
    fingerprint,
    sign: (text) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64'),
  }
}

/** The signature an author makes over a build: the key id is the key's fingerprint. */
export function authorSignature(key: RunKey, build: AppBuildSigningInput): AppBuildSignature {
  const text = appBuildSigningText(build)
  if (text.status !== 'ok') throw new Error(`no text to sign: ${text.status}`)
  return { keyId: key.fingerprint, value: key.sign(text.text) }
}

/** The handover `from` signs to pass `packageName` on to `to`. */
export function handover(packageName: string, from: RunKey, to: RunKey): AppKeyHandover {
  const text = appKeyHandoverText({
    packageName,
    fromFingerprint: from.fingerprint,
    publicKey: to.publicKey,
  })
  if (text.status !== 'ok') throw new Error(`no handover text: ${text.status}`)
  return { from: from.fingerprint, publicKey: to.publicKey, signature: from.sign(text.text) }
}
