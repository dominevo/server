/**
 * The hub's check of a node-stream dial proof (planning#1168, the operator's
 * proof-of-possession amendment). Run by the broker BEFORE it consumes the
 * ticket, so a token that leaks is useless without the node's mesh key.
 *
 * The leaf the proof carries must be one the hub RECORDED for the ticket's node
 * (mesh_node_certificates, D856), not revoked, inside its validity, issued to
 * that node (CN), and the signature must verify with that leaf's public key. The
 * hub certificate fingerprint the dialler says it verified must be one the hub
 * serves now: a dialler that was talking to someone else signs the wrong value.
 */
import type { MeshCertificateRecord, ProofVerdict, VerifyProof } from '@dominevo/server/system'
import { describeMeshLeaf, verifyNodeStreamProofSignature } from '@dominevo/server/system'

export interface MeshLeafRegistryView {
  list(nodeId?: string): readonly MeshCertificateRecord[]
  isRevoked(serial: string): boolean
}

export interface NodeStreamProofVerifierDeps {
  readonly registry: () => MeshLeafRegistryView | null
  /** Leaf fingerprint(s) the HTTPS listener serves now. */
  readonly hubCertPins: () => readonly string[]
  readonly now?: () => number
}

function fail(reason: string): ProofVerdict {
  return { ok: false, reason }
}

export function createNodeStreamProofVerifier(deps: NodeStreamProofVerifierDeps): VerifyProof {
  const now = deps.now ?? Date.now
  return ({ nodeId, proof }) => {
    const registry = deps.registry()
    if (registry === null) return fail('mesh certificate registry unavailable')
    if (!deps.hubCertPins().includes(proof.hubCertSha256)) {
      return fail('the proof names a hub certificate the hub does not serve')
    }
    let leaf: ReturnType<typeof describeMeshLeaf>
    try {
      leaf = describeMeshLeaf(proof.leafPem)
    } catch {
      return fail('the proof carries no readable certificate')
    }
    const record = registry.list(nodeId).find((r) => r.fingerprint === leaf.fingerprint)
    if (record === undefined) return fail('the certificate is not recorded for this node')
    if (record.revokedAt !== null || registry.isRevoked(leaf.serial)) {
      return fail('the certificate is revoked')
    }
    if (leaf.cn !== nodeId) return fail('the certificate was issued to another node')
    const at = now()
    if (at < leaf.notBefore || at > leaf.notAfter)
      return fail('the certificate is outside its validity')
    if (!verifyNodeStreamProofSignature(proof)) return fail('the signature does not verify')
    return { ok: true }
  }
}
