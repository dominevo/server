/**
 * The process's mesh identity, as far as a node-stream dial needs it
 * (planning#1168): the ability to SIGN a proof, never the key.
 *
 * `TlsTcpTransporter` installs the mesh leaf + private key it was given (the
 * same material it presents on the mesh) here. The key is parsed into a
 * `KeyObject` once and captured in a closure: nothing can read it back, it is
 * never logged, and it never leaves the process. A process that holds no mesh
 * material (a forked addon runner, an unpaired agent) has no prover; the dial
 * is refused by name rather than attempted unauthenticated. A forked addon runner
 * has no key either, but it has a parent that does: its prover asks the parent to
 * sign (`ForkedChildSigner`), so the key still never crosses a process boundary.
 */
import { createPrivateKey } from 'node:crypto'
import type { NodeStreamDialProof } from '@dominevo/types'
import { type NodeStreamProofClaims, signNodeStreamProof } from './node-stream-proof.js'

/** Signs the claims of one dial with this node's mesh key and attaches its leaf. */
export type NodeStreamProver = (claims: NodeStreamProofClaims) => Promise<NodeStreamDialProof>

export interface NodeStreamMeshMaterial {
  readonly certPem: string
  readonly keyPem: string
}

const SLOT = Symbol.for('dominevo.node-streams.mesh-prover')

function isProver(value: unknown): value is NodeStreamProver {
  return typeof value === 'function'
}

/** `null` clears it (a node that lost its mesh identity). Never throws: a bad key means no prover. */
export function setProcessNodeStreamMeshMaterial(material: NodeStreamMeshMaterial | null): void {
  if (material === null) {
    Reflect.deleteProperty(globalThis, SLOT)
    return
  }
  try {
    const privateKey = createPrivateKey(material.keyPem)
    const prover: NodeStreamProver = async (claims) =>
      signNodeStreamProof(claims, material.certPem, privateKey)
    Reflect.set(globalThis, SLOT, prover)
  } catch {
    Reflect.deleteProperty(globalThis, SLOT)
  }
}

export function getProcessNodeStreamProver(): NodeStreamProver | null {
  const value: unknown = Reflect.get(globalThis, SLOT)
  return isProver(value) ? value : null
}
