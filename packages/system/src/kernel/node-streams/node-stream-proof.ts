/**
 * Proof of possession for a node-stream dial (planning#1168). The dialling end
 * signs `(sessionId, role, hubCertSha256, timestampMs)` with its mesh private
 * key; the hub checks the signature against the node's recorded mesh leaf
 * BEFORE it consumes the ticket. Pure crypto, no registry: the lookup of the
 * leaf (known, not revoked, not expired, CN = node) lives where the registry is.
 *
 * ECDSA P-256 / SHA-256 like the mesh (`MESH_SIGNING_ALGORITHM`), signature in
 * IEEE P1363 form (r || s), base64.
 */
import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import type { NodeStreamDialProof, NodeStreamRole } from '@dominevo/types'

export interface NodeStreamProofClaims {
  readonly sessionId: string
  readonly role: NodeStreamRole
  readonly hubCertSha256: string
  readonly timestampMs: number
}

const PROOF_DOMAIN = 'dominevo-node-stream-proof-v1'

/** The exact bytes that are signed. The domain prefix keeps a mesh signature from being replayed elsewhere. */
export function nodeStreamProofPayload(claims: NodeStreamProofClaims): Buffer {
  return Buffer.from(
    [
      PROOF_DOMAIN,
      claims.sessionId,
      claims.role,
      claims.hubCertSha256,
      String(claims.timestampMs),
    ].join('\n'),
    'utf8',
  )
}

/** Sign `claims` with the node's mesh private key (PEM) and attach its leaf certificate. */
export function signNodeStreamProof(
  claims: NodeStreamProofClaims,
  leafPem: string,
  privateKey: KeyObject,
): NodeStreamDialProof {
  const signature = sign('sha256', nodeStreamProofPayload(claims), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return { ...claims, leafPem, signature: signature.toString('base64') }
}

/** Does `proof.signature` verify over the claims with the public key of `leafPem`? Never throws. */
export function verifyNodeStreamProofSignature(proof: NodeStreamDialProof): boolean {
  try {
    const publicKey = createPublicKey(proof.leafPem)
    return verify(
      'sha256',
      nodeStreamProofPayload(proof),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(proof.signature, 'base64'),
    )
  } catch {
    return false
  }
}
