import { generateKeyPairSync, createPrivateKey } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  nodeStreamProofPayload,
  signNodeStreamProof,
  verifyNodeStreamProofSignature,
  type NodeStreamProofClaims,
} from '../node-stream-proof.js'

const CLAIMS: NodeStreamProofClaims = {
  sessionId: 's1',
  role: 'opener',
  hubCertSha256: 'AA:BB',
  timestampMs: 1_000,
}

/** A self-signed P-256 leaf, produced the way `node:crypto` can without a CA helper. */
function leaf(): { pem: string; key: ReturnType<typeof createPrivateKey> } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { pem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), key: privateKey }
}

describe('node stream proof', () => {
  it('verifies a proof signed by the key of the leaf it carries', () => {
    const { pem, key } = leaf()
    expect(verifyNodeStreamProofSignature(signNodeStreamProof(CLAIMS, pem, key))).toBe(true)
  })

  // Disarm: verify against the wrong key / skip a claim in the payload -> still true.
  it.each([
    ['sessionId', { sessionId: 's2' }],
    ['role', { role: 'offerer' as const }],
    ['hubCertSha256', { hubCertSha256: 'CC' }],
    ['timestampMs', { timestampMs: 1_001 }],
  ])('rejects a proof whose %s was changed after signing', (_name, change) => {
    const { pem, key } = leaf()
    const proof = signNodeStreamProof(CLAIMS, pem, key)
    expect(verifyNodeStreamProofSignature({ ...proof, ...change })).toBe(false)
  })

  it('rejects a signature made by another key', () => {
    const a = leaf()
    const b = leaf()
    expect(verifyNodeStreamProofSignature(signNodeStreamProof(CLAIMS, a.pem, b.key))).toBe(false)
  })

  it('never throws on a garbage leaf or signature', () => {
    const { pem, key } = leaf()
    const proof = signNodeStreamProof(CLAIMS, pem, key)
    expect(verifyNodeStreamProofSignature({ ...proof, leafPem: 'not a pem' })).toBe(false)
    expect(verifyNodeStreamProofSignature({ ...proof, signature: '%%%' })).toBe(false)
  })

  it('binds the payload to a domain, so it is not a bare concatenation', () => {
    expect(nodeStreamProofPayload(CLAIMS).toString()).toMatch(/^dominevo-node-stream-proof-v1\n/)
  })
})
