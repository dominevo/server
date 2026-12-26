import { createPrivateKey } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import type { IScopedLogger, NodeStreamDialProof, NodeStreamRole } from '@dominevo/types'
import {
  createNodeStreamBroker,
  describeMeshLeaf,
  generateMeshCa,
  issueMeshLeafForNode,
  signNodeStreamProof,
  type MeshCertificateRecord,
  type NodeStreamBroker,
} from '@dominevo/server/system'
import { createNodeStreamProofVerifier } from '../node-stream-proof-verifier.js'
import {
  NODE_STREAM_HELLO_HEADER,
  NODE_STREAM_MAX_FAILURES,
  createFailureLimiter,
  NODE_STREAM_ROUTE,
  createNodeStreamUpgradeHandler,
} from '../node-stream-upgrade.js'

const HUB_PIN = 'HUB:PIN'
const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

interface Leaf {
  readonly pem: string
  readonly key: ReturnType<typeof createPrivateKey>
  readonly record: MeshCertificateRecord
}

async function leafFor(
  ca: Awaited<ReturnType<typeof generateMeshCa>>,
  nodeId: string,
  revoked = false,
): Promise<Leaf> {
  const issued = await issueMeshLeafForNode(ca, nodeId)
  const d = describeMeshLeaf(issued.certPem)
  return {
    pem: issued.certPem,
    key: createPrivateKey(issued.keyPem),
    record: {
      nodeId,
      serial: d.serial,
      fingerprint: d.fingerprint,
      notBefore: d.notBefore,
      notAfter: d.notAfter,
      issuedAt: d.notBefore,
      issuedVia: 'enroll',
      revokedAt: revoked ? Date.now() : null,
      revokedReason: revoked ? 'test' : null,
    },
  }
}

interface World {
  readonly server: Server
  readonly broker: NodeStreamBroker
  readonly port: number
  readonly a: Leaf
  readonly b: Leaf
  readonly sockets: WebSocket[]
  /** Paths the node-stream handler claimed. */
  readonly takenPaths: string[]
  readonly records: MeshCertificateRecord[]
}

let world: World | null = null
afterEach(async () => {
  if (world === null) return
  world.broker.shutdown()
  for (const ws of world.sockets) ws.terminate()
  world.server.closeAllConnections()
  await new Promise<void>((resolve) => world?.server.close(() => resolve()))
  world = null
})

async function start(
  extraRecords: readonly MeshCertificateRecord[] = [],
  revokedA = false,
): Promise<World> {
  const ca = await generateMeshCa()
  const a = await leafFor(ca, 'agent-a', revokedA)
  const b = await leafFor(ca, 'agent-b')
  const records: MeshCertificateRecord[] = [a.record, b.record, ...extraRecords]
  const broker = createNodeStreamBroker({
    logger: quiet,
    verifyProof: createNodeStreamProofVerifier({
      registry: () => ({
        list: (nodeId) => records.filter((r) => nodeId === undefined || r.nodeId === nodeId),
        isRevoked: (serial) => records.some((r) => r.serial === serial && r.revokedAt !== null),
      }),
      hubCertPins: () => [HUB_PIN],
    }),
  })
  const handler = createNodeStreamUpgradeHandler({ broker, logger: quiet })
  const takenPaths: string[] = []
  const server = createServer()
  server.on('upgrade', (req, socket, head) => {
    if (handler(req, socket, head)) takenPaths.push(req.url ?? '')
    else socket.destroy()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no address')
  world = { server, broker, port: address.port, a, b, sockets: [], takenPaths, records }
  return world
}

function proofOf(
  leaf: Leaf,
  sessionId: string,
  role: NodeStreamRole,
  over: Partial<{ hubCertSha256: string }> = {},
): NodeStreamDialProof {
  return signNodeStreamProof(
    { sessionId, role, hubCertSha256: over.hubCertSha256 ?? HUB_PIN, timestampMs: Date.now() },
    leaf.pem,
    leaf.key,
  )
}

function dial(
  w: World,
  token: string | null,
  role: NodeStreamRole,
  proof: NodeStreamDialProof,
  headers: Record<string, string> = {},
): WebSocket {
  const hello = Buffer.from(JSON.stringify({ role, proof })).toString('base64url')
  const ws = new WebSocket(`ws://127.0.0.1:${w.port}${NODE_STREAM_ROUTE}`, {
    headers: {
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      [NODE_STREAM_HELLO_HEADER]: hello,
      ...headers,
    },
  })
  w.sockets.push(ws)
  return ws
}

function status(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => {
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0))
    ws.on('open', () => resolve(101))
    ws.on('error', () => undefined)
  })
}

function mint(w: World): { sessionId: string; opener: string; offerer: string } {
  const m = w.broker.mint({
    purpose: 'test',
    addonId: 'x',
    openerNodeId: 'agent-a',
    offererNodeId: 'agent-b',
  })
  if (m.kind !== 'minted') throw new Error(m.code)
  return { sessionId: m.sessionId, opener: m.opener.token, offerer: m.offerer.token }
}

describe('/_kernel/node-stream', () => {
  it('splices two ends that present a real mesh-signed proof, over loopback', async () => {
    const w = await start()
    const s = mint(w)
    const opener = dial(w, s.opener, 'opener', proofOf(w.a, s.sessionId, 'opener'))
    const offerer = dial(w, s.offerer, 'offerer', proofOf(w.b, s.sessionId, 'offerer'))
    const received = new Promise<Buffer>((resolve) =>
      offerer.on('message', (data, isBinary) => {
        if (isBinary && Buffer.isBuffer(data)) resolve(data)
      }),
    )
    await Promise.all([once(opener, 'open'), once(offerer, 'open')])
    await new Promise((r) => setTimeout(r, 50))
    opener.send(Buffer.from('hello'))
    expect((await received).toString()).toBe('hello')
  })

  // Disarm: skip the Origin check -> 101.
  it('refuses any request with an Origin header, valid ticket or not, without consuming it', async () => {
    const w = await start()
    const s = mint(w)
    const refused = dial(w, s.opener, 'opener', proofOf(w.a, s.sessionId, 'opener'), {
      origin: 'https://evil.example',
    })
    expect(await status(refused)).toBe(403)
    const ok = dial(w, s.opener, 'opener', proofOf(w.a, s.sessionId, 'opener'))
    expect(await status(ok)).toBe(101)
  })

  it('answers 401 without a bearer, 404 for an unknown ticket, 410 for a used one', async () => {
    const w = await start()
    const s = mint(w)
    const proof = proofOf(w.a, s.sessionId, 'opener')
    expect(await status(dial(w, null, 'opener', proof))).toBe(401)
    expect(await status(dial(w, 'nope', 'opener', proof))).toBe(404)
    const first = dial(w, s.opener, 'opener', proof)
    expect(await status(first)).toBe(101)
    expect(await status(dial(w, s.opener, 'opener', proof))).toBe(410)
  })

  // Disarm: record the wrong thing / remove the limiter -> the 11th is not 429.
  it('answers 429 after too many failed attempts from one address, even with a valid ticket', async () => {
    const w = await start()
    const s = mint(w)
    const proof = proofOf(w.a, s.sessionId, 'opener')
    for (let i = 0; i < NODE_STREAM_MAX_FAILURES; i += 1) {
      expect(await status(dial(w, `guess-${i}`, 'opener', proof))).toBe(404)
    }
    expect(await status(dial(w, s.opener, 'opener', proof))).toBe(429)
  })

  it('counts the failures of each client behind a tunnel apart', async () => {
    const w = await start()
    const s = mint(w)
    const proof = proofOf(w.a, s.sessionId, 'opener')
    const guesser = { 'x-forwarded-for': '203.0.113.1' }
    for (let i = 0; i < NODE_STREAM_MAX_FAILURES; i += 1) {
      expect(await status(dial(w, `guess-${i}`, 'opener', proof, guesser))).toBe(404)
    }
    expect(await status(dial(w, s.opener, 'opener', proof, guesser))).toBe(429)
    const agent = { 'x-forwarded-for': '198.51.100.1' }
    expect(await status(dial(w, s.opener, 'opener', proof, agent))).toBe(101)
  })

  describe('proof of possession', () => {
    // Disarm: skip the registry lookup -> a leaf the hub never recorded is accepted.
    it('refuses a leaf the hub never recorded for this node, and the ticket survives', async () => {
      const w = await start()
      const s = mint(w)
      const stranger = await leafFor(await generateMeshCa(), 'agent-a')
      expect(
        await status(dial(w, s.opener, 'opener', proofOf(stranger, s.sessionId, 'opener'))),
      ).toBe(401)
      expect(await status(dial(w, s.opener, 'opener', proofOf(w.a, s.sessionId, 'opener')))).toBe(
        101,
      )
    })

    // Disarm: drop the revocation check -> accepted.
    it('refuses a revoked leaf', async () => {
      const w = await start([], true)
      const s = mint(w)
      expect(await status(dial(w, s.opener, 'opener', proofOf(w.a, s.sessionId, 'opener')))).toBe(
        401,
      )
    })

    // Disarm: skip the signature check -> accepted.
    it('refuses a proof signed with another key than the recorded leaf', async () => {
      const w = await start()
      const s = mint(w)
      const forged = signNodeStreamProof(
        { sessionId: s.sessionId, role: 'opener', hubCertSha256: HUB_PIN, timestampMs: Date.now() },
        w.a.pem,
        w.b.key,
      )
      expect(await status(dial(w, s.opener, 'opener', forged))).toBe(401)
    })

    // Disarm: skip the CN check -> node b's leaf redeems node a's ticket.
    it('refuses a leaf issued to another node even when a record files it under this node', async () => {
      const w = await start()
      w.records.push({ ...w.b.record, nodeId: 'agent-a' })
      const s = mint(w)
      expect(await status(dial(w, s.opener, 'opener', proofOf(w.b, s.sessionId, 'opener')))).toBe(
        401,
      )
    })

    // Disarm: skip the pin comparison -> accepted.
    it('refuses a proof that names a hub certificate the hub does not serve', async () => {
      const w = await start()
      const s = mint(w)
      const proof = proofOf(w.a, s.sessionId, 'opener', { hubCertSha256: 'OTHER' })
      expect(await status(dial(w, s.opener, 'opener', proof))).toBe(401)
    })
  })

  // Disarm: match every path -> /trpc is taken by the node-stream route.
  it('leaves every other upgrade path to its own handler', async () => {
    const w = await start()
    for (const path of ['/trpc', '/addon/x/ws', '/_kernel/other', '/']) {
      const ws = new WebSocket(`ws://127.0.0.1:${w.port}${path}`)
      w.sockets.push(ws)
      await new Promise<void>((resolve) => {
        ws.on('error', () => undefined)
        ws.on('close', () => resolve())
      })
    }
    expect(w.takenPaths).toEqual([])
  })
})

describe('the failure limiter', () => {
  // Disarm: restore `failures.clear()` at the bound -> the blocked address is forgotten.
  it('evicts the quietest address at the bound and keeps the rest, never clearing the table', () => {
    const limiter = createFailureLimiter(() => 1_000, 3)
    limiter.record('quiet')
    for (let i = 0; i < NODE_STREAM_MAX_FAILURES; i++) limiter.record('abuser')
    limiter.record('other')
    expect(limiter.blocked('abuser')).toBe(true)
    limiter.record('fresh') // the table is full: the oldest, 'quiet', goes
    expect(limiter.blocked('abuser')).toBe(true)
    for (let i = 0; i < NODE_STREAM_MAX_FAILURES - 1; i++) limiter.record('quiet')
    expect(limiter.blocked('quiet')).toBe(false) // it started again from zero: 9, not 10
  })
})
