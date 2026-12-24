/**
 * planning#1168 — a failed proof keeps its reason. A parent's typed refusal (rate limit, unknown
 * ticket, wrong runner) is reported by ITS code; `no-mesh-identity` stays for "no key, no parent",
 * and a prover that merely broke is a failed dial, never a guess about identity.
 */
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import { dialPinnedHub } from '../pinned-hub-dial.js'
import { NodeStreamSignRefusedError } from '../forked-child-signer.js'
import { recordingLogger } from './node-stream-harness.js'
import { startTlsWorld, type TlsWorld } from './node-stream-tls-world.js'

let world: TlsWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

async function dialWith(prove: () => Promise<never>) {
  world = await startTlsWorld()
  return dialPinnedHub({
    ticket: {
      url: world.url,
      token: 't',
      hubCertSha256: [world.pin],
      sessionId: 'abc123',
      expiresAtMs: Date.now() + 10_000,
    },
    role: 'offerer',
    prove,
    logger: recordingLogger().logger,
    nodeId: 'agent-a',
  })
}

describe('a proof that could not be signed', () => {
  it.each([
    'proof-invalid',
    'ticket-unknown',
    'wrong-role',
    'no-mesh-identity',
  ] as const)('reports the parent refusal %s by its own code', async (code) => {
    const result = await dialWith(() =>
      Promise.reject(new NodeStreamSignRefusedError(code, 'the parent said no')),
    )
    expect(result).toMatchObject({ kind: 'refused', code })
  })

  it('reports a prover that merely broke as a failed dial, not a missing identity', async () => {
    const result = await dialWith(() => Promise.reject(new Error('parent link closed')))
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
  })
})

describe('a hub that is not there', () => {
  it('reports a refused connection as the hub not answering', async () => {
    world = await startTlsWorld()
    const { url, pin } = world
    await world.close()
    world = null
    const result = await dialPinnedHub({
      ticket: {
        url,
        token: 't',
        hubCertSha256: [pin],
        sessionId: 'abc123',
        expiresAtMs: Date.now() + 10_000,
      },
      role: 'offerer',
      prove: () => Promise.reject(new Error('no proof is asked for without a hub')),
      logger: recordingLogger().logger,
      nodeId: 'agent-a',
    })
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
    if (result.kind === 'refused') expect(result.detail).toContain('the hub did not answer')
  })

  it('ends the dial when the hub goes away while the proof is being signed', async () => {
    const leaf = await issueMeshLeafForNode(await generateMeshCa(), 'hub')
    const server = createTlsServer({ key: leaf.keyPem, cert: leaf.certPem }, (peer) => {
      peer.destroy()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no TCP address')
    const result = await dialPinnedHub({
      ticket: {
        url: `wss://127.0.0.1:${address.port}/_kernel/node-stream`,
        token: 't',
        hubCertSha256: [new X509Certificate(leaf.certPem).fingerprint256],
        sessionId: 'abc123',
        expiresAtMs: Date.now() + 10_000,
      },
      role: 'offerer',
      // Never signed: only the lost socket can end this dial.
      prove: () => new Promise<never>(() => undefined),
      logger: recordingLogger().logger,
      nodeId: 'agent-a',
    })
    server.close()
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
  })
})
