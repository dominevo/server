/**
 * planning#1168 — a failed proof keeps its reason. A parent's typed refusal (rate limit, unknown
 * ticket, wrong runner) is reported by ITS code; `no-mesh-identity` stays for "no key, no parent",
 * and a prover that merely broke is a failed dial, never a guess about identity.
 */
import { afterEach, describe, expect, it } from 'vitest'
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
