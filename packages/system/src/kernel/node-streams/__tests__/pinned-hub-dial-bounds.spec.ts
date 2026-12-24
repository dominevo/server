/**
 * planning#1456 — a dial always ends, and sends nothing it has not proved. One bound covers the
 * TLS handshake, the proof and the hub's answer; a throw while the upgrade is written ends the
 * dial too; and no HTTP byte leaves before the proof is there.
 */
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import type { Socket } from 'node:net'
import { createServer, type Server, type TLSSocket } from 'node:tls'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import type { NodeStreamProver } from '../mesh-dial-identity.js'
import { dialPinnedHub, type PinnedHubDialResult } from '../pinned-hub-dial.js'
import { recordingLogger } from './node-stream-harness.js'

const BOUND_MS = 300

/** A TLS peer with the pinned leaf that reads whatever arrives and never answers. */
interface SilentHub {
  readonly url: string
  readonly pin: string
  readonly receivedBytes: () => number
  readonly peerClosed: Promise<void>
  close(): void
}

let hub: SilentHub | null = null
afterEach(() => {
  hub?.close()
  hub = null
})

async function startSilentHub(): Promise<SilentHub> {
  const leaf = await issueMeshLeafForNode(await generateMeshCa(), 'hub')
  const peers: TLSSocket[] = []
  let received = 0
  let onClosed: () => void = () => undefined
  const peerClosed = new Promise<void>((resolve) => {
    onClosed = resolve
  })
  const server: Server = createServer({ key: leaf.keyPem, cert: leaf.certPem }, (peer) => {
    peers.push(peer)
    peer.on('data', (chunk) => {
      received += chunk.length
    })
    peer.on('error', () => undefined)
  })
  // The raw connection: a dial given up right after the handshake never surfaces as a TLS peer.
  server.on('connection', (raw: Socket) => raw.on('close', () => onClosed()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return {
    url: `wss://127.0.0.1:${address.port}/_kernel/node-stream`,
    pin: new X509Certificate(leaf.certPem).fingerprint256,
    receivedBytes: () => received,
    peerClosed,
    close: () => {
      for (const peer of peers) peer.destroy()
      server.close()
    },
  }
}

function dial(
  target: SilentHub,
  prove: NodeStreamProver,
  token = 't',
): Promise<PinnedHubDialResult> {
  return dialPinnedHub({
    ticket: {
      url: target.url,
      token,
      hubCertSha256: [target.pin],
      sessionId: 'abc123',
      expiresAtMs: Date.now() + 10_000,
    },
    role: 'opener',
    prove,
    logger: recordingLogger().logger,
    nodeId: 'agent-a',
    timeoutMs: BOUND_MS,
  })
}

const signed: NodeStreamProver = async (claims) => ({ ...claims, signature: 's', leafPem: 'l' })

describe('a dial always ends', () => {
  it('is refused when the proof never settles', async () => {
    hub = await startSilentHub()
    const result = await dial(hub, () => new Promise<never>(() => undefined))
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
    expect(hub.receivedBytes()).toBe(0)
  })

  it('is refused when the hub takes the upgrade and never answers', async () => {
    hub = await startSilentHub()
    const result = await dial(hub, signed)
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
    // It was the answer that was missing, not the request.
    expect(hub.receivedBytes()).toBeGreaterThan(0)
  })

  it('is refused when the ticket cannot be written as a header', async () => {
    hub = await startSilentHub()
    const result = await dial(hub, signed, 'a-token\nwith-a-newline')
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
    // Refused for the header itself, not by the bound running out.
    if (result.kind === 'refused') {
      expect(result.detail).toContain('authorization')
      expect(result.detail).not.toContain('a-token')
    }
    await hub.peerClosed
    expect(hub.receivedBytes()).toBe(0)
  })
})

describe('nothing leaves before the proof', () => {
  it('sends zero HTTP bytes while the proof is pending and after it is rejected', async () => {
    const target = await startSilentHub()
    hub = target
    let whilePending = -1
    const result = await dial(target, async () => {
      await sleep(BOUND_MS / 3)
      whilePending = target.receivedBytes()
      throw new Error('the parent link closed')
    })
    expect(result).toMatchObject({ kind: 'refused', code: 'dial-failed' })
    expect(whilePending).toBe(0)
    await target.peerClosed
    expect(target.receivedBytes()).toBe(0)
  })
})
