import { afterEach, describe, expect, it } from 'vitest'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import { TlsTcpTransporter } from '../../moleculer/mesh-mtls/tls-tcp-transporter.js'
import {
  getProcessNodeStreamProver,
  setProcessNodeStreamMeshMaterial,
} from '../mesh-dial-identity.js'
import { verifyNodeStreamProofSignature } from '../node-stream-proof.js'

afterEach(() => setProcessNodeStreamMeshMaterial(null))

const claims = { sessionId: 's', role: 'opener', hubCertSha256: 'AA:BB', timestampMs: 1 } as const

describe('the process mesh identity for node-stream proofs', () => {
  it('signs a proof the leaf verifies, and clears', async () => {
    const ca = await generateMeshCa()
    const leaf = await issueMeshLeafForNode(ca, 'agent-a')
    expect(getProcessNodeStreamProver()).toBeNull()
    setProcessNodeStreamMeshMaterial({ certPem: leaf.certPem, keyPem: leaf.keyPem })
    const prove = getProcessNodeStreamProver()
    if (prove === null) throw new Error('no prover')
    const proof = await prove(claims)
    expect(verifyNodeStreamProofSignature(proof)).toBe(true)
    expect(JSON.stringify(proof)).not.toContain('PRIVATE KEY')
    setProcessNodeStreamMeshMaterial(null)
    expect(getProcessNodeStreamProver()).toBeNull()
  })

  it('a bad key leaves no prover rather than throwing', () => {
    setProcessNodeStreamMeshMaterial({ certPem: 'x', keyPem: 'not a key' })
    expect(getProcessNodeStreamProver()).toBeNull()
  })

  it('a transporter built with mesh material installs it (the node can then prove itself)', async () => {
    const ca = await generateMeshCa()
    const leaf = await issueMeshLeafForNode(ca, 'agent-a')
    expect(getProcessNodeStreamProver()).toBeNull()
    new TlsTcpTransporter({
      meshTls: { caCertPem: ca.certPem, certPem: leaf.certPem, keyPem: leaf.keyPem },
    })
    expect(getProcessNodeStreamProver()).not.toBeNull()
  })
})
