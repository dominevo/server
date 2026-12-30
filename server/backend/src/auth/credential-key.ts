/**
 * The key of a credential, as the hub writes it for an addon (`CALLER_CREDENTIAL_HEADER`).
 *
 * An addon that keeps something for ONE login of a person compares this key. It is made from the id of
 * the row behind the credential, never from the token, with a secret of this process: it says nothing
 * to who reads it, and it changes with a restart of the hub.
 *
 * - A renewed session keeps its row, so the key stays. A ticket carries the principal it was minted
 *   for, so a socket or a data channel has the key of the page that asked for it.
 * - A device credential is replaced by a new row when it is renewed: the device it is bound to stands
 *   for it.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { Principal } from './credential-verifier.js'

const SECRET = randomBytes(32)

export type KeyedCredential = Pick<Principal, 'subjectId' | 'credentialId' | 'deviceBinding'>

/**
 * The `credentialId` of a token without a row of its own. All such tokens of a person have the same, so
 * it names the person and not one login.
 */
export const rowlessCredentialId = (kind: 'session' | 'oauth', userId: string): string =>
  `${kind}:${userId}`

/** `null`: nothing tells this credential from another of the same person. */
export function credentialKeyOf({
  subjectId,
  credentialId,
  deviceBinding,
}: KeyedCredential): string | null {
  const rowless =
    credentialId === rowlessCredentialId('session', subjectId) ||
    credentialId === rowlessCredentialId('oauth', subjectId)
  if (rowless && deviceBinding === undefined) return null
  const credential =
    deviceBinding === undefined ? ['row', credentialId] : ['device', String(deviceBinding)]
  return createHmac('sha256', SECRET)
    .update(JSON.stringify([subjectId, ...credential]))
    .digest('base64url')
}
