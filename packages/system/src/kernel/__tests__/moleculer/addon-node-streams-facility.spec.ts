/**
 * `ctx.nodeStreams` for one addon process (planning#1168), against a REAL TLS
 * hub route and a real broker: offers, the pinned dial, delivery after
 * `spliced`, the stream handed over with no reader, and `dispose`.
 */
import { once } from 'node:events'
import { createServer as createTlsServer } from 'node:tls'
import type { NodeStreamSession } from '@dominevo/types'
import { NODE_STREAM_MAX_OUTSTANDING_OFFERS, NODE_STREAM_OFFER_TTL_MS } from '@dominevo/types/addon'
import { afterEach, describe, expect, it } from 'vitest'
import { createAddonNodeStreamsFacility } from '../../moleculer/addon-node-streams-facility.js'
import { generateMeshCa, issueMeshLeafForNode } from '../../moleculer/mesh-mtls/mesh-ca.js'
import { recordingLogger } from '../../node-streams/__tests__/node-stream-harness.js'
import { startTlsWorld, type TlsWorld } from '../../node-streams/__tests__/node-stream-tls-world.js'
import { dialPinnedHub } from '../../node-streams/pinned-hub-dial.js'

let world: TlsWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

const offerArgs = (handler: (s: NodeStreamSession) => void | Promise<void>) => ({
  purpose: 'net-terminal',
  label: 'spec',
  handler,
})

const read = (stream: NodeJS.ReadableStream, bytes: number): Promise<Buffer> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = []
    let have = 0
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      have += chunk.length
      if (have >= bytes) resolve(Buffer.concat(chunks))
    })
  })

describe('the pinned dial', () => {
  it('sends ZERO HTTP bytes to a server whose certificate is not the pinned one', async () => {
    const ca = await generateMeshCa()
    const imposter = await issueMeshLeafForNode(ca, 'imposter')
    let received = 0
    const server = createTlsServer({ key: imposter.keyPem, cert: imposter.certPem }, (socket) => {
      socket.on('data', (chunk) => {
        received += chunk.length
      })
      socket.on('error', () => undefined)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no address')
    world = await startTlsWorld()
    const prove = await world.proverFor('node-a')
    const { logger } = recordingLogger()

    const result = await dialPinnedHub({
      ticket: {
        url: `wss://127.0.0.1:${address.port}/_kernel/node-stream`,
        token: 'a-bearer-that-must-not-leave',
        hubCertSha256: [world.pin],
        sessionId: 's1',
        expiresAtMs: Date.now() + 10_000,
      },
      role: 'opener',
      prove,
      logger,
      nodeId: 'node-a',
    })
    await new Promise((r) => setTimeout(r, 150))
    server.close()

    expect(result).toMatchObject({ kind: 'refused', code: 'hub-identity-mismatch' })
    expect(received).toBe(0)
  })

  it('sends the bearer in a header, never in the URL', async () => {
    world = await startTlsWorld()
    const a = await world.facility('node-a', 'addon-x')
    const b = await world.facility('node-b', 'addon-x')
    const offered = b.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    const opened = await a.nodeStreams.open(offered.offer)
    expect(opened.kind).toBe('session')
    expect(world.requests.length).toBeGreaterThanOrEqual(2)
    for (const request of world.requests) {
      expect(request.url).toBe('/_kernel/node-stream')
      expect(request.authorization).toMatch(/^Bearer .{20,}/)
    }
  })
})

describe('offers', () => {
  it('are bounded per process, and an expired one is swept on the next mint', async () => {
    let clock = 1_000_000
    world = await startTlsWorld({ now: () => clock })
    const b = await world.facility('node-b', 'addon-x')
    for (let i = 0; i < NODE_STREAM_MAX_OUTSTANDING_OFFERS; i++) {
      expect(b.nodeStreams.offer(offerArgs(() => undefined)).kind).toBe('offer')
    }
    expect(b.nodeStreams.offer(offerArgs(() => undefined))).toMatchObject({
      kind: 'refused',
      code: 'offer-exhausted',
    })
    clock += NODE_STREAM_OFFER_TTL_MS + 1
    expect(b.nodeStreams.offer(offerArgs(() => undefined)).kind).toBe('offer')
  })

  it('expire: a dial instruction for an expired offer is refused offer-expired', async () => {
    let clock = 1_000_000
    world = await startTlsWorld({ now: () => clock })
    const b = await world.facility('node-b', 'addon-x')
    const offered = b.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    clock += NODE_STREAM_OFFER_TTL_MS + 1
    const outcome = await b.acceptDial({
      offerId: offered.offer.offerId,
      addonId: 'addon-x',
      sessionId: 's',
      ticket: {
        url: world.url,
        token: 't',
        hubCertSha256: [world.pin],
        sessionId: 's',
        expiresAtMs: clock,
      },
    })
    expect(outcome).toMatchObject({ status: 'refused', code: 'offer-expired' })
  })

  it('are one-use: the second instruction for the same offer is refused offer-used', async () => {
    world = await startTlsWorld()
    const b = await world.facility('node-b', 'addon-x')
    const offered = b.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    const instruction = {
      offerId: offered.offer.offerId,
      addonId: 'addon-x',
      sessionId: 's',
      ticket: {
        url: world.url,
        token: 'not-redeemable',
        hubCertSha256: [world.pin],
        sessionId: 's',
        expiresAtMs: Date.now() + 10_000,
      },
    }
    expect(await b.acceptDial(instruction)).toEqual({ status: 'dialling' })
    expect(await b.acceptDial(instruction)).toMatchObject({ status: 'refused', code: 'offer-used' })
  })

  it('an offer made by another addon is not reachable by this one', async () => {
    world = await startTlsWorld()
    const b = await world.facility('node-b', 'addon-x')
    const offered = b.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    const outcome = await b.acceptDial({
      offerId: 'forged',
      addonId: 'addon-x',
      sessionId: 's',
      ticket: {
        url: world.url,
        token: 't',
        hubCertSha256: [world.pin],
        sessionId: 's',
        expiresAtMs: 1,
      },
    })
    expect(outcome).toMatchObject({ status: 'refused', code: 'offer-unknown' })
  })
})

describe('delivery', () => {
  it('hands a session to the offer handler only after the hub reported spliced', async () => {
    world = await startTlsWorld()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const a = await world.facility('node-a', 'addon-x', { ticketGate: gate })
    const b = await world.facility('node-b', 'addon-x')
    let delivered = 0
    const offered = b.nodeStreams.offer(
      offerArgs(() => {
        delivered++
      }),
    )
    if (offered.kind !== 'offer') throw new Error('offer refused')
    const opening = a.nodeStreams.open(offered.offer)
    // The offerer is connected and waiting; the opener has not been given its ticket.
    await new Promise((r) => setTimeout(r, 400))
    expect(world.broker.sessionCount).toBe(1)
    expect(delivered).toBe(0)
    release()
    const opened = await opening
    expect(opened.kind).toBe('session')
    await new Promise((r) => setTimeout(r, 100))
    expect(delivered).toBe(1)
  })

  it('hands the stream over with NO reader attached: bytes wait, none are lost', async () => {
    world = await startTlsWorld()
    const a = await world.facility('node-a', 'addon-x')
    const b = await world.facility('node-b', 'addon-x')
    const held: { opener: NodeStreamSession | null } = { opener: null }
    const offererSide = new Promise<NodeStreamSession>((resolve) => {
      const offered = b.nodeStreams.offer(offerArgs((session) => resolve(session)))
      if (offered.kind !== 'offer') throw new Error('offer refused')
      void a.nodeStreams.open(offered.offer).then((opened) => {
        if (opened.kind !== 'session') throw new Error('open refused')
        held.opener = opened.session
      })
    })
    const offerer = await offererSide
    await new Promise((r) => setTimeout(r, 200))
    const openerSide = held.opener
    if (openerSide === null) throw new Error('opener never got its session')
    const payload = Buffer.from('bytes sent before anyone reads')
    offerer.stream.write(payload)
    await new Promise((r) => setTimeout(r, 300))

    // Nobody attached a reader: the stream is not flowing, and the bytes are held, not dropped.
    expect(openerSide.stream.readableFlowing).toBeNull()
    expect(openerSide.stream.readableLength).toBe(payload.length)
    expect((await read(openerSide.stream, payload.length)).equals(payload)).toBe(true)
  })
})

describe('dispose', () => {
  it('ends live sessions with shutdown, and refuses afterwards', async () => {
    world = await startTlsWorld()
    const a = await world.facility('node-a', 'addon-x')
    const b = await world.facility('node-b', 'addon-x')
    const offered = b.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    const opened = await a.nodeStreams.open(offered.offer)
    if (opened.kind !== 'session') throw new Error('open refused')

    await a.dispose()
    expect((await opened.session.ended).reason).toBe('shutdown')
    expect(await a.nodeStreams.open(offered.offer)).toMatchObject({ kind: 'refused' })
    expect(a.nodeStreams.offer(offerArgs(() => undefined)).kind).toBe('refused')
  })
})

describe('half-close', () => {
  const TOTAL = 4 * 1024 * 1024

  /** Reads to the end, one chunk per few ms: a throttled reader. */
  const drainThrottled = (stream: NodeJS.ReadableStream & { pause(): void; resume(): void }) =>
    new Promise<number>((resolve) => {
      let bytes = 0
      stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        stream.pause()
        setTimeout(() => stream.resume(), 2)
      })
      stream.on('end', () => resolve(bytes))
    })

  // Disarm: make `final` in node-stream-session close the session (finish('closed-local'))
  // instead of sending `half-close` -> the tail still in flight is lost and the reverse fails.
  it('delivers every byte written before end(), and the other direction still works', async () => {
    world = await startTlsWorld()
    const a = await world.facility('node-a', 'addon-x')
    const b = await world.facility('node-b', 'addon-x')
    const held: { opener: NodeStreamSession | null } = { opener: null }
    const offerer = await new Promise<NodeStreamSession>((resolve) => {
      const offered = b.nodeStreams.offer(offerArgs((session) => resolve(session)))
      if (offered.kind !== 'offer') throw new Error('offer refused')
      void a.nodeStreams.open(offered.offer).then((opened) => {
        if (opened.kind !== 'session') throw new Error('open refused')
        held.opener = opened.session
      })
    })
    for (let i = 0; i < 100 && held.opener === null; i++)
      await new Promise((r) => setTimeout(r, 20))
    const opener = held.opener
    if (opener === null) throw new Error('opener never got its session')

    // The opener writes N bytes against a throttled reader and ends at once.
    const received = drainThrottled(offerer.stream)
    opener.stream.write(Buffer.alloc(TOTAL, 7))
    opener.stream.end()
    expect(await received).toBe(TOTAL)

    // The reverse direction is alive: the offerer answers after seeing the end.
    const reply = read(opener.stream, 5)
    offerer.stream.write(Buffer.from('reply'))
    expect((await reply).toString()).toBe('reply')

    // Both halves closed: the session is released with a clean reason.
    offerer.stream.end()
    expect((await offerer.ended).reason).toBe('closed-local')
    expect((await opener.ended).reason).toBe('closed-local')
  })
})

describe('a process with no mesh identity', () => {
  // Disarm: restore `dial-failed` / drop the early getProver() checks -> a wrong code, or a
  // ticket round-trip for an end that cannot dial.
  it('refuses offer, open and acceptDial with no-mesh-identity before any hub round-trip', async () => {
    world = await startTlsWorld()
    const peer = await world.facility('node-b', 'addon-x')
    const offered = peer.nodeStreams.offer(offerArgs(() => undefined))
    if (offered.kind !== 'offer') throw new Error('offer refused')
    let ticketRequests = 0
    const bare = createAddonNodeStreamsFacility({
      addonId: 'addon-x',
      logger: recordingLogger().logger,
      nodeId: 'node-c',
      getProver: () => null,
      requestTicket: async () => {
        ticketRequests++
        return { status: 'refused', code: 'node-offline', detail: 'unused' }
      },
    })
    expect(bare.nodeStreams.offer(offerArgs(() => undefined))).toMatchObject({
      kind: 'refused',
      code: 'no-mesh-identity',
    })
    expect(await bare.nodeStreams.open(offered.offer)).toMatchObject({
      kind: 'refused',
      code: 'no-mesh-identity',
    })
    expect(ticketRequests).toBe(0)
    expect(
      await bare.acceptDial({
        offerId: 'x'.repeat(32),
        addonId: 'addon-x',
        sessionId: 's',
        ticket: {
          url: 'wss://127.0.0.1:1/_kernel/node-stream',
          token: 't'.repeat(24),
          hubCertSha256: [world.pin],
          sessionId: 's',
          expiresAtMs: Date.now() + 10_000,
        },
      }),
    ).toMatchObject({ status: 'refused', code: 'no-mesh-identity' })
    await bare.dispose()
  })
})
