/**
 * planning#1168 — a forked addon asks its parent to sign a node-stream dial proof. The parent
 * holds the key, builds the signed bytes itself from four typed fields, and is no signing oracle.
 */
import { createPublicKey, verify } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'
import {
  createForkedChildSigner,
  setProcessForkedChildSigner,
  signForForkedChild,
  type ForkedChildSigner,
} from '../forked-child-signer.js'
import {
  setProcessNodeStreamMeshMaterial,
  getProcessNodeStreamProver,
} from '../mesh-dial-identity.js'
import { nodeStreamProofPayload, verifyNodeStreamProofSignature } from '../node-stream-proof.js'

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0'))
  .join(':')
  .toUpperCase()

interface Logged {
  readonly level: string
  readonly message: string
  readonly meta: unknown
}

function recordingLogger(lines: Logged[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extra?: { meta?: unknown }): void => {
      lines.push({ level, message, meta: extra?.meta })
    }
  const log: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => log,
    withTags: () => log,
  }
  return log
}

let clock = 1_700_000_000_000

async function setup(options?: { maxSignsPerWindow?: number; withKey?: boolean }) {
  const ca = await generateMeshCa()
  const leaf = await issueMeshLeafForNode(ca, 'agent-a')
  if (options?.withKey !== false) {
    setProcessNodeStreamMeshMaterial({ certPem: leaf.certPem, keyPem: leaf.keyPem })
  }
  const lines: Logged[] = []
  const signer = createForkedChildSigner({
    getProver: getProcessNodeStreamProver,
    logger: recordingLogger(lines),
    nodeId: 'agent-a',
    now: () => clock,
    ...(options?.maxSignsPerWindow !== undefined
      ? { maxSignsPerWindow: options.maxSignsPerWindow }
      : {}),
  })
  return { signer, lines, leaf }
}

const request = (over: Record<string, unknown> = {}) => ({
  kind: 'node-stream-sign',
  sessionId: 'abc123',
  role: 'offerer',
  hubCertSha256: FINGERPRINT,
  timestampMs: clock,
  ...over,
})

afterEach(() => {
  setProcessNodeStreamMeshMaterial(null)
  setProcessForkedChildSigner(null)
})

describe('the parent signs a forked addon proof', () => {
  it('signs an offerer proof for a session delivered to that runner, once', async () => {
    const { signer, lines } = await setup()
    signer.noteDelivered('child-1', 'abc123')
    const reply = await signer.sign('child-1', request())
    expect(
      verifyNodeStreamProofSignature({
        sessionId: 'abc123',
        role: 'offerer',
        hubCertSha256: FINGERPRINT,
        timestampMs: clock,
        leafPem: reply.leafPem,
        signature: reply.signature,
      }),
    ).toBe(true)
    // Only the signature and the certificate come back: never key material.
    expect(Object.keys(reply).sort()).toEqual(['leafPem', 'signature'])
    expect(JSON.stringify(reply)).not.toContain('PRIVATE KEY')
    expect(lines.filter((l) => l.message.includes('signed'))).toHaveLength(1)
    await expect(signer.sign('child-1', request())).rejects.toMatchObject({
      code: 'ticket-unknown',
    })
  })

  // Disarm: drop the delivery check -> the undelivered session below is signed.
  it('refuses an offerer proof for a session never delivered to that runner', async () => {
    const { signer, lines } = await setup()
    await expect(signer.sign('child-1', request())).rejects.toMatchObject({
      code: 'ticket-unknown',
    })
    expect(lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('refuses a session that was delivered to ANOTHER runner', async () => {
    const { signer } = await setup()
    signer.noteDelivered('child-2', 'abc123')
    await expect(signer.sign('child-1', request())).rejects.toMatchObject({ code: 'wrong-role' })
    await expect(signer.sign('child-1', request({ role: 'opener' }))).rejects.toMatchObject({
      code: 'wrong-role',
    })
  })

  it('signs an opener proof without a delivery (its ticket is the reply of a cap call)', async () => {
    const { signer } = await setup()
    const reply = await signer.sign('child-1', request({ role: 'opener' }))
    expect(reply.signature.length).toBeGreaterThan(0)
  })

  // The oracle: nothing but the four typed fields reaches the signed bytes.
  describe('is not a signing oracle', () => {
    it.each([
      ['an extra field that could carry bytes', { payload: 'sign these bytes' }],
      ['a session id that smuggles payload lines', { sessionId: 'x\nopener\nAA:BB\n1' }],
      ['a session id that is not a plain token', { sessionId: 'a b' }],
      ['a fingerprint that is not a SHA-256', { hubCertSha256: 'whatever' }],
      ['a role that does not exist', { role: 'admin' }],
      ['a non-integer timestamp', { timestampMs: 1.5 }],
      ['a stale timestamp', { timestampMs: clock - 60_000 }],
      ['a timestamp from the future', { timestampMs: clock + 60_000 }],
    ])('refuses %s', async (_what, over) => {
      const { signer } = await setup()
      signer.noteDelivered('child-1', 'abc123')
      signer.noteDelivered('child-1', 'x\nopener\nAA:BB\n1')
      await expect(signer.sign('child-1', request(over))).rejects.toBeInstanceOf(Error)
    })

    it('what it signs is the domain-prefixed proof payload, not any other bytes', async () => {
      const { signer, leaf } = await setup()
      signer.noteDelivered('child-1', 'abc123')
      const reply = await signer.sign('child-1', request())
      const publicKey = createPublicKey(leaf.certPem)
      const check = (bytes: Buffer): boolean =>
        verify(
          'sha256',
          bytes,
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          Buffer.from(reply.signature, 'base64'),
        )
      const claims = {
        sessionId: 'abc123',
        role: 'offerer',
        hubCertSha256: FINGERPRINT,
        timestampMs: clock,
      } as const
      expect(check(nodeStreamProofPayload(claims))).toBe(true)
      expect(nodeStreamProofPayload(claims).toString('utf8')).toMatch(
        /^dominevo-node-stream-proof-v1\n/,
      )
      expect(check(Buffer.from('bytes an attacker chose'))).toBe(false)
      expect(check(Buffer.from(JSON.stringify(claims)))).toBe(false)
    })
  })

  // Disarm: remove the rate limit -> the 3rd request below is signed.
  it('rate-limits one runner and logs the refusal; another runner is unaffected', async () => {
    const { signer, lines } = await setup({ maxSignsPerWindow: 2 })
    await signer.sign('child-1', request({ role: 'opener' }))
    await signer.sign('child-1', request({ role: 'opener' }))
    await expect(signer.sign('child-1', request({ role: 'opener' }))).rejects.toMatchObject({
      code: 'proof-invalid',
    })
    expect(lines.filter((l) => l.level === 'warn')).toHaveLength(1)
    await expect(signer.sign('child-2', request({ role: 'opener' }))).resolves.toBeDefined()
    clock += 11_000
    await expect(
      signer.sign('child-1', request({ role: 'opener', timestampMs: clock })),
    ).resolves.toBeDefined()
  })

  it('names the missing identity when this node holds no mesh key', async () => {
    const { signer } = await setup({ withKey: false })
    await expect(signer.sign('child-1', request({ role: 'opener' }))).rejects.toMatchObject({
      code: 'no-mesh-identity',
    })
  })

  it('bounds how many deliveries it remembers, forgetting the oldest', async () => {
    const ca = await generateMeshCa()
    const leaf = await issueMeshLeafForNode(ca, 'agent-a')
    setProcessNodeStreamMeshMaterial({ certPem: leaf.certPem, keyPem: leaf.keyPem })
    const signer: ForkedChildSigner = createForkedChildSigner({
      getProver: getProcessNodeStreamProver,
      logger: recordingLogger([]),
      nodeId: 'agent-a',
      now: () => clock,
      maxDeliveries: 2,
    })
    signer.noteDelivered('child-1', 'one')
    signer.noteDelivered('child-1', 'two')
    signer.noteDelivered('child-1', 'three')
    await expect(signer.sign('child-1', request({ sessionId: 'one' }))).rejects.toMatchObject({
      code: 'ticket-unknown',
    })
    await expect(signer.sign('child-1', request({ sessionId: 'three' }))).resolves.toBeDefined()
  })
})

describe('over the real UDS parent link', () => {
  it('a forked runner gets a proof signed by its parent, and only for what the parent delivered', async () => {
    const { signer } = await setup()
    setProcessForkedChildSigner(signer)
    const nodeId = `signer-${process.pid}-${Math.random().toString(36).slice(2)}`
    const registry = new LocalChildRegistry({
      server: createLocalTransport().createServer(nodeId),
      nodeStreamSigner: signForForkedChild,
    })
    await registry.start()
    const child = new LocalChildClient({
      nodeId,
      childId: 'runner-1',
      caps: [],
      dispatch: async () => null,
    })
    await child.start()
    try {
      const claims = {
        sessionId: 'abc123',
        role: 'offerer',
        hubCertSha256: FINGERPRINT,
        timestampMs: clock,
      } as const
      // The refusal crosses the link with its CODE, not as a plain string.
      await expect(child.signNodeStreamProof(claims)).rejects.toMatchObject({
        name: 'NodeStreamSignRefusedError',
        code: 'ticket-unknown',
        message: expect.stringMatching(/no dial instruction/),
      })
      // The identity is the CONNECTION's runner: a delivery to "runner-1" is what unlocks it.
      signer.noteDelivered('runner-1', 'abc123')
      const signed = await child.signNodeStreamProof(claims)
      expect(verifyNodeStreamProofSignature({ ...claims, ...signed })).toBe(true)
      // A session id carrying payload lines is refused by the parent, whatever the child typed.
      await expect(
        child.signNodeStreamProof({ ...claims, role: 'opener', sessionId: 'x\nopener\nAA\n1' }),
      ).rejects.toMatchObject({ code: 'proof-invalid' })
      // Another runner's session is named as such.
      signer.noteDelivered('someone-else', 'theirs')
      await expect(
        child.signNodeStreamProof({ ...claims, sessionId: 'theirs' }),
      ).rejects.toMatchObject({ code: 'wrong-role' })
    } finally {
      await child.close()
      await registry.close()
    }
  })
})

describe('a parent with no signer', () => {
  it('answers a forked runner with no-mesh-identity, by code', async () => {
    const nodeId = `nosigner-${process.pid}-${Math.random().toString(36).slice(2)}`
    const registry = new LocalChildRegistry({
      server: createLocalTransport().createServer(nodeId),
      nodeStreamSigner: signForForkedChild,
    })
    await registry.start()
    const child = new LocalChildClient({
      nodeId,
      childId: 'runner-1',
      caps: [],
      dispatch: async () => null,
    })
    await child.start()
    try {
      await expect(
        child.signNodeStreamProof({
          sessionId: 'abc123',
          role: 'opener',
          hubCertSha256: FINGERPRINT,
          timestampMs: clock,
        }),
      ).rejects.toMatchObject({ code: 'no-mesh-identity' })
    } finally {
      await child.close()
      await registry.close()
    }
  })
})
