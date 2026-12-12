/**
 * planning#1168 — a node stream carries 50 MiB each way, byte-exact, against a THROTTLED
 * reader, with bounded buffering. The real hub route (`createNodeStreamUpgradeHandler`) over TLS,
 * the real broker and proof verifier, two real facilities dialling it pinned: nothing between
 * the sockets is a fake. Backpressure is what keeps the producer from outrunning the reader.
 */
import { createHash, createPrivateKey, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:https'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  IScopedLogger,
  NodeStreamOffer,
  NodeStreamOpenReply,
  NodeStreamSession,
  NodeStreamTicket,
} from '@dominevo/types'
import {
  createAddonNodeStreamsFacility,
  createNodeStreamBroker,
  describeMeshLeaf,
  generateMeshCa,
  issueMeshLeafForNode,
  signNodeStreamProof,
  type AddonNodeStreamsFacility,
  type MeshCertificateRecord,
  type NodeStreamBroker,
} from '@dominevo/server/system'
import { createNodeStreamProofVerifier } from '../../api/node-streams/node-stream-proof-verifier.js'
import {
  NODE_STREAM_ROUTE,
  createNodeStreamUpgradeHandler,
} from '../../api/node-streams/node-stream-upgrade.js'

const MIB = 1024 * 1024
const TOTAL = 50 * MIB
const CHUNK = 64 * 1024
/** Each side's stream (read and write queue) may hold a few frames, never the transfer. */
const STREAM_BUFFER_BOUND = 2 * MIB

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

/** Deterministic bytes: the same seed gives the same stream on both ends. */
function* payload(seed: number): Generator<Buffer> {
  let state = seed >>> 0 || 1
  for (let sent = 0; sent < TOTAL; sent += CHUNK) {
    const chunk = Buffer.allocUnsafe(CHUNK)
    for (let i = 0; i < CHUNK; i += 4) {
      state ^= state << 13
      state >>>= 0
      state ^= state >>> 17
      state ^= state << 5
      state >>>= 0
      chunk.writeUInt32LE(state, i)
    }
    yield chunk
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface Watch {
  maxBuffered: number
}

async function pump(stream: Duplex, seed: number, watch: Watch): Promise<string> {
  const hash = createHash('sha256')
  for (const chunk of payload(seed)) {
    hash.update(chunk)
    if (!stream.write(chunk)) {
      watch.maxBuffered = Math.max(watch.maxBuffered, stream.writableLength)
      await once(stream, 'drain')
    }
  }
  return hash.digest('hex')
}

/**
 * The throttled reader: pauses a couple of ms after every chunk, and stops at `TOTAL` bytes
 * WITHOUT ending the stream (an end tears the whole session down, so the test ends both sides
 * only once both have everything).
 */
function drainSlowly(stream: Duplex, watch: Watch): Promise<{ hash: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    let bytes = 0
    stream.on('error', reject)
    stream.on('data', (chunk: Buffer) => {
      hash.update(chunk)
      bytes += chunk.length
      watch.maxBuffered = Math.max(watch.maxBuffered, stream.readableLength)
      if (bytes >= TOTAL) {
        stream.pause()
        resolve({ hash: hash.digest('hex'), bytes })
        return
      }
      stream.pause()
      setTimeout(() => stream.resume(), 2)
    })
  })
}

interface World {
  readonly close: () => Promise<void>
  readonly a: AddonNodeStreamsFacility
  readonly b: AddonNodeStreamsFacility
}

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

async function start(ids: { readonly a: string; readonly b: string }): Promise<World> {
  const ca = await generateMeshCa()
  const hub = await issueMeshLeafForNode(ca, 'hub')
  const pin = new X509Certificate(hub.certPem).fingerprint256
  const records: MeshCertificateRecord[] = []
  const identity = async (nodeId: string) => {
    const issued = await issueMeshLeafForNode(ca, nodeId)
    const d = describeMeshLeaf(issued.certPem)
    records.push({
      nodeId,
      serial: d.serial,
      fingerprint: d.fingerprint,
      notBefore: d.notBefore,
      notAfter: d.notAfter,
      issuedAt: d.notBefore,
      // The hub records its own leaf at boot (system-config), every other node at enrolment.
      issuedVia: nodeId === 'hub' ? 'boot' : 'enroll',
      revokedAt: null,
      revokedReason: null,
    })
    const key = createPrivateKey(issued.keyPem)
    return async (claims: Parameters<typeof signNodeStreamProof>[0]) =>
      signNodeStreamProof(claims, issued.certPem, key)
  }
  const broker: NodeStreamBroker = createNodeStreamBroker({
    logger: quiet,
    verifyProof: createNodeStreamProofVerifier({
      registry: () => ({
        list: (nodeId) => records.filter((r) => nodeId === undefined || r.nodeId === nodeId),
        isRevoked: (serial) => records.some((r) => r.serial === serial && r.revokedAt !== null),
      }),
      hubCertPins: () => [pin],
    }),
  })
  const handler = createNodeStreamUpgradeHandler({ broker, logger: quiet })
  const server: Server = createServer({ key: hub.keyPem, cert: hub.certPem })
  server.on('upgrade', (req, socket, head) => {
    if (!handler(req, socket, head)) socket.destroy()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  const url = `wss://127.0.0.1:${address.port}${NODE_STREAM_ROUTE}`

  const facilities = new Map<string, AddonNodeStreamsFacility>()
  const ticketOf = (
    minted: { token: string; expiresAtMs: number },
    sessionId: string,
  ): NodeStreamTicket => ({
    url,
    token: minted.token,
    hubCertSha256: [pin],
    sessionId,
    expiresAtMs: minted.expiresAtMs,
  })
  const make = async (nodeId: string): Promise<AddonNodeStreamsFacility> => {
    const prover = await identity(nodeId)
    const requestTicket = async (offer: NodeStreamOffer): Promise<NodeStreamOpenReply> => {
      const minted = broker.mint({
        purpose: offer.purpose,
        addonId: offer.addonId,
        openerNodeId: nodeId,
        offererNodeId: offer.nodeId,
      })
      if (minted.kind === 'refused') {
        return { status: 'refused', code: minted.code, detail: minted.detail }
      }
      const peer = facilities.get(offer.nodeId)
      if (peer === undefined) {
        return { status: 'refused', code: 'node-offline', detail: 'no such node' }
      }
      const outcome = await peer.acceptDial({
        offerId: offer.offerId,
        addonId: offer.addonId,
        sessionId: minted.sessionId,
        ticket: ticketOf(minted.offerer, minted.sessionId),
      })
      if (outcome.status === 'refused') {
        broker.cancel(minted.sessionId, 'error')
        return { status: 'refused', code: outcome.code, detail: outcome.detail }
      }
      return { status: 'ok', ticket: ticketOf(minted.opener, minted.sessionId) }
    }
    const facility = createAddonNodeStreamsFacility({
      addonId: 'bulk-addon',
      logger: quiet,
      nodeId,
      requestTicket,
      getProver: () => prover,
    })
    facilities.set(nodeId, facility)
    return facility
  }
  const a = await make(ids.a)
  const b = await make(ids.b)
  return {
    a,
    b,
    close: async () => {
      await a.dispose()
      await b.dispose()
      broker.shutdown()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

interface Side {
  readonly sent: string
  readonly got: { hash: string; bytes: number }
}

const transfer = async (session: NodeStreamSession, seed: number, watch: Watch): Promise<Side> => {
  const [sent, got] = await Promise.all([
    pump(session.stream, seed, watch),
    drainSlowly(session.stream, watch),
  ])
  return { sent, got }
}

describe('node stream bulk transfer', () => {
  it('moves 50 MiB each way against a throttled reader, byte-exact, with bounded buffering', async () => {
    world = await start({ a: 'agent-a', b: 'hub-b' })
    const watch: Watch = { maxBuffered: 0 }

    const held: { opener: NodeStreamSession | null } = { opener: null }
    const offererArrived = new Promise<NodeStreamSession>((resolve) => {
      const offered = world?.b.nodeStreams.offer({
        purpose: 'bulk',
        label: 'spec',
        handler: (session) => {
          resolve(session)
        },
      })
      if (offered === undefined || offered.kind !== 'offer') throw new Error('offer refused')
      void world?.a.nodeStreams.open(offered.offer).then((opened) => {
        if (opened.kind !== 'session') throw new Error('open refused')
        held.opener = opened.session
      })
    })
    const offerer = await offererArrived
    for (let i = 0; i < 100 && held.opener === null; i++) await sleep(20)
    const opener = held.opener
    if (opener === null) throw new Error('the opener never got its session')

    const [fromOfferer, fromOpener] = await Promise.all([
      transfer(offerer, 1, watch),
      transfer(opener, 2, watch),
    ])
    // Both sides hold everything; only now is it safe to tear the session down.
    offerer.end()
    opener.end()

    // Byte-exact in both directions.
    expect(fromOfferer.got.bytes).toBe(TOTAL)
    expect(fromOpener.got.bytes).toBe(TOTAL)
    expect(fromOfferer.got.hash).toBe(fromOpener.sent)
    expect(fromOpener.got.hash).toBe(fromOfferer.sent)
    // Bounded: no stream ever held more than a few frames, and the process never held the transfer.
    expect(watch.maxBuffered).toBeLessThanOrEqual(STREAM_BUFFER_BOUND)
  }, 120_000)
})

describe('the hub as an end of a node stream', () => {
  // The verifier finds the hub's own leaf recorded under node id `hub`, exactly as
  // system-config records it at boot; no row is inserted for the stream.
  it('an in-process hub addon is admitted as offerer and as opener, bytes both ways', async () => {
    for (const ids of [
      { a: 'agent-a', b: 'hub' },
      { a: 'hub', b: 'agent-a' },
    ]) {
      world = await start(ids)
      const offered = world.b.nodeStreams.offer({
        purpose: 'bulk',
        label: 'spec',
        handler: (session) => {
          session.stream.on('data', (chunk: Buffer) => session.stream.write(chunk))
        },
      })
      if (offered.kind !== 'offer') throw new Error(`offer refused for ${ids.b}`)
      const opened = await world.a.nodeStreams.open(offered.offer)
      if (opened.kind !== 'session') throw new Error(`open refused for ${ids.a}: ${opened.code}`)
      const echoed = new Promise<string>((resolve) => {
        opened.session.stream.once('data', (chunk: Buffer) => resolve(chunk.toString()))
      })
      opened.session.stream.write(Buffer.from('through the hub'))
      expect(await echoed).toBe('through the hub')
      opened.session.end()
      await world.close()
      world = null
    }
  })
})
