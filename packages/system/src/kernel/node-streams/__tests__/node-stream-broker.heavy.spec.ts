/**
 * Node stream broker + splice on REAL loopback `ws` sockets (planning#1168).
 * Every gate here was disarmed once and watched fail; the disarm is named in
 * the comment above its test.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeStreamRole } from '@dominevo/types'
import { NODE_STREAM_MAX_FRAME_BYTES } from '@dominevo/types/addon'
import { once } from 'node:events'
import type { WebSocket } from 'ws'
import { decodeControlFrame } from '../node-stream-control.js'
import type { NodeStreamBrokerOptions } from '../node-stream-broker.js'
import {
  type Harness,
  okProof,
  proofFor,
  recordingLogger,
  startHarness,
} from './node-stream-harness.js'

const REQ = { purpose: 'test', addonId: 'a', openerNodeId: 'hub', offererNodeId: 'agent-1' }
const FAST = { stallMs: 5_000, idleMs: 60_000, pingIntervalMs: 60_000, pongTimeoutMs: 60_000 }

let harness: Harness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

async function start(options: Partial<NodeStreamBrokerOptions> = {}): Promise<Harness> {
  harness = await startHarness({ spliceTimings: FAST, ...options })
  return harness
}

function mintSession(h: Harness): { sessionId: string; opener: string; offerer: string } {
  const minted = h.broker.mint(REQ)
  if (minted.kind !== 'minted') throw new Error(`mint refused: ${minted.code}`)
  return { sessionId: minted.sessionId, opener: minted.opener.token, offerer: minted.offerer.token }
}

interface Pair {
  readonly s: ReturnType<typeof mintSession>
  readonly opener: WebSocket
  readonly offerer: WebSocket
}

/** Both ends dialled and spliced: each client has seen the `spliced` control frame. */
async function splicedPair(
  h: Harness,
  offererOptions?: ConstructorParameters<typeof WebSocket>[2],
): Promise<Pair> {
  const s = mintSession(h)
  const opener = h.dial(s.opener, 'opener', s.sessionId)
  const offerer = h.dial(s.offerer, 'offerer', s.sessionId, offererOptions)
  await Promise.all([waitControl(opener, 'spliced'), waitControl(offerer, 'spliced')])
  return { s, opener, offerer }
}

function waitControl(ws: WebSocket, type: string): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.on('message', (data, isBinary) => {
      if (isBinary) return
      const frame = decodeControlFrame(data.toString())
      if (frame.kind === 'frame' && frame.frame.type === type) resolve()
    })
    ws.on('error', reject)
  })
}

function nextBinary(ws: WebSocket): Promise<Buffer> {
  return new Promise((resolve) => {
    const onMessage = (data: unknown, isBinary: boolean): void => {
      if (!isBinary || !Buffer.isBuffer(data)) return
      ws.off('message', onMessage)
      resolve(data)
    }
    ws.on('message', onMessage)
  })
}

async function waitFor(cond: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('tickets', () => {
  // Disarm: drop the `ticket.used` check -> the replay is admitted (no 410).
  it('is one-use: a replay answers 410', async () => {
    const h = await start()
    const s = mintSession(h)
    const first = h.dial(s.opener, 'opener', s.sessionId)
    await waitFor(() => h.arrived.has(`${s.sessionId}:opener`))
    expect(await h.dialRefused(s.opener, 'opener', s.sessionId)).toBe(410)
    first.terminate()
  })

  // Disarm: drop the expiry check -> redeemed after the TTL.
  it('expires', async () => {
    let t = 1_000_000
    const h = await start({ now: () => t })
    const s = mintSession(h)
    t += 15_001
    const result = await h.broker.redeem({
      token: s.opener,
      role: 'opener',
      proof: proofFor(s.sessionId, 'opener', t),
    })
    expect(result).toEqual({ kind: 'refused', code: 'ticket-expired', status: 410 })
  })

  // Disarm: drop the role comparison -> the opener token admits an offerer.
  it('refuses a ticket presented for the other role, without consuming it', async () => {
    const h = await start()
    const s = mintSession(h)
    expect(await h.dialRefused(s.opener, 'offerer', s.sessionId)).toBe(403)
    const ok = await h.broker.redeem({
      token: s.opener,
      role: 'opener',
      proof: proofFor(s.sessionId, 'opener'),
    })
    expect(ok.kind).toBe('redeemed')
  })

  it('refuses an unknown token with 404', async () => {
    const h = await start()
    const s = mintSession(h)
    expect(await h.dialRefused('nope', 'opener', s.sessionId)).toBe(404)
  })

  it('never writes a token to the log', async () => {
    const h = await start()
    const s = mintSession(h)
    await h.dialRefused(s.opener, 'offerer', s.sessionId)
    h.dial(s.opener, 'opener', s.sessionId)
    await waitFor(() => h.arrived.has(`${s.sessionId}:opener`))
    const text = JSON.stringify(h.lines)
    expect(text).not.toContain(s.opener)
    expect(text).not.toContain(s.offerer)
  })

  it('tags every line with the node id', async () => {
    const h = await start()
    await splicedPair(h)
    const spliced = h.lines.find((l) => l.message === 'node stream spliced')
    expect(spliced?.extras?.tags).toEqual({ nodeId: 'hub' })
    expect(h.lines.every((l) => l.extras?.tags?.nodeId !== undefined || l.level === 'debug')).toBe(
      true,
    )
  })
})

describe('proof of possession', () => {
  // Disarm: consume the ticket BEFORE verifyProof -> the retry answers 410.
  it('a failed proof does not consume the ticket, and is logged', async () => {
    let verdictOk = false
    const h = await start({
      verifyProof: () => (verdictOk ? { ok: true } : { ok: false, reason: 'bad signature' }),
    })
    const s = mintSession(h)
    const req = {
      token: s.opener,
      role: 'opener' as NodeStreamRole,
      proof: proofFor(s.sessionId, 'opener'),
    }
    expect(await h.broker.redeem(req)).toEqual({
      kind: 'refused',
      code: 'proof-invalid',
      status: 401,
    })
    const refusal = h.lines.find((l) => l.message === 'node stream ticket refused')
    expect(refusal?.extras?.meta).toMatchObject({ code: 'proof-invalid', why: 'bad signature' })
    verdictOk = true
    expect((await h.broker.redeem(req)).kind).toBe('redeemed')
  })

  // Disarm: remove the skew check -> a stale signature is accepted.
  it('refuses a proof older than the clock skew, without consuming', async () => {
    const h = await start()
    const s = mintSession(h)
    const stale = proofFor(s.sessionId, 'opener', Date.now() - 31_000)
    expect(await h.broker.redeem({ token: s.opener, role: 'opener', proof: stale })).toEqual({
      kind: 'refused',
      code: 'proof-expired',
      status: 401,
    })
    expect(
      (
        await h.broker.redeem({
          token: s.opener,
          role: 'opener',
          proof: proofFor(s.sessionId, 'opener'),
        })
      ).kind,
    ).toBe('redeemed')
  })

  // Disarm: drop the session/role binding -> a proof minted for another session passes.
  it('refuses a proof that names another session', async () => {
    const h = await start()
    const s = mintSession(h)
    const result = await h.broker.redeem({
      token: s.opener,
      role: 'opener',
      proof: proofFor('someone-else', 'opener'),
    })
    expect(result).toEqual({ kind: 'refused', code: 'proof-invalid', status: 401 })
  })

  it('hands verifyProof the node the ticket was minted for', async () => {
    const seen: string[] = []
    const h = await start({
      verifyProof: (input) => {
        seen.push(`${input.nodeId}:${input.role}`)
        return { ok: true }
      },
    })
    const s = mintSession(h)
    await h.broker.redeem({
      token: s.offerer,
      role: 'offerer',
      proof: proofFor(s.sessionId, 'offerer'),
    })
    expect(seen).toEqual(['agent-1:offerer'])
  })
})

describe('bounds', () => {
  // Disarm: raise the per-node comparison -> the 3rd mint is admitted.
  it('refuses past the per-node bound, naming it', async () => {
    const h = await start({
      limits: {
        ticketTtlMs: 15_000,
        maxSessions: 10,
        maxSessionsPerNode: 2,
        proofMaxSkewMs: 30_000,
      },
    })
    mintSession(h)
    mintSession(h)
    expect(h.broker.mint(REQ)).toMatchObject({ kind: 'refused', code: 'node-sessions-exhausted' })
  })

  // Disarm: drop the total comparison -> admitted.
  it('refuses past the total bound', async () => {
    const h = await start({
      limits: {
        ticketTtlMs: 15_000,
        maxSessions: 2,
        maxSessionsPerNode: 10,
        proofMaxSkewMs: 30_000,
      },
    })
    h.broker.mint({ ...REQ, offererNodeId: 'a1' })
    h.broker.mint({ ...REQ, openerNodeId: 'x', offererNodeId: 'a2' })
    expect(h.broker.mint({ ...REQ, openerNodeId: 'y', offererNodeId: 'a3' })).toMatchObject({
      kind: 'refused',
      code: 'sessions-exhausted',
    })
  })

  // Disarm: make cancel a no-op -> the slot stays taken and the ticket still redeems.
  it('cancel frees the slot of an un-dialled session and kills its tickets', async () => {
    const h = await start()
    const minted = mintSession(h)
    expect(h.broker.sessionCount).toBe(1)
    h.broker.cancel(minted.sessionId, 'error')
    expect(h.broker.sessionCount).toBe(0)
    const redeemed = await h.broker.redeem({
      token: minted.opener,
      role: 'opener',
      proof: proofFor(minted.sessionId, 'opener'),
    })
    expect(redeemed).toMatchObject({ kind: 'refused', status: 404 })
  })

  it('refuses a session whose ends are one node', async () => {
    const h = await start()
    expect(h.broker.mint({ ...REQ, offererNodeId: 'hub' })).toMatchObject({ code: 'same-node' })
  })
})

describe('rendezvous', () => {
  // Disarm: remove `socket.pause()` in arrive -> isPaused is false.
  it('holds the first end paused until the peer arrives, then loses no byte', async () => {
    const h = await start()
    const s = mintSession(h)
    const opener = h.dial(s.opener, 'opener', s.sessionId)
    await waitFor(() => h.arrived.has(`${s.sessionId}:opener`))
    expect(h.arrived.get(`${s.sessionId}:opener`)?.isPaused).toBe(true)
    if (opener.readyState !== opener.OPEN) await once(opener, 'open')
    opener.send(Buffer.from('early'))
    await new Promise((r) => setTimeout(r, 100))
    const offerer = h.dial(s.offerer, 'offerer', s.sessionId)
    expect((await nextBinary(offerer)).toString()).toBe('early')
  })

  // Disarm: remove the 'error' listener on the waiting end in arrive -> emit throws.
  it('a socket error on the waiting end drops the session and is logged, never thrown', async () => {
    const h = await start()
    const s = mintSession(h)
    h.dial(s.opener, 'opener', s.sessionId)
    await waitFor(() => h.arrived.has(`${s.sessionId}:opener`))
    const serverSide = h.arrived.get(`${s.sessionId}:opener`)
    if (serverSide === undefined) throw new Error('the waiting end never arrived')
    expect(() => serverSide.emit('error', new Error('frame too large'))).not.toThrow()
    await waitFor(() => h.broker.sessionCount === 0)
    const line = h.lines.find((l) => l.message === 'node stream waiting end failed')
    expect(line?.extras?.tags).toEqual({ nodeId: 'hub' })
  })

  // Disarm: drop the expiry timer in mint -> the lone end is never closed.
  it('ends a lone end with peer-never-dialled', async () => {
    const h = await start({
      limits: { ticketTtlMs: 150, maxSessions: 10, maxSessionsPerNode: 10, proofMaxSkewMs: 30_000 },
    })
    const s = mintSession(h)
    const opener = h.dial(s.opener, 'opener', s.sessionId)
    const [code, reason] = await once(opener, 'close')
    expect(code).toBe(1008)
    expect(String(reason)).toBe('peer-never-dialled')
    await waitFor(() => h.broker.sessionCount === 0)
  })

  it('passes bytes both ways, byte-exact, and counts them', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    const up = Buffer.alloc(50_000, 7)
    const down = Buffer.alloc(70_000, 9)
    const gotUp = nextBinary(offerer)
    const gotDown = nextBinary(opener)
    opener.send(up)
    offerer.send(down)
    expect((await gotUp).equals(up)).toBe(true)
    expect((await gotDown).equals(down)).toBe(true)
    opener.close(1000)
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)).toMatchObject({ bytesOut: 50_000, bytesIn: 70_000 })
  })

  // Disarm: drop the `finish` on the peer's close -> the other end stays open.
  it('closes the other end with the reason when one side goes', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    const frames: string[] = []
    offerer.on('message', (d, bin) => bin || frames.push(d.toString()))
    opener.close(1000)
    const [code] = await once(offerer, 'close')
    expect(code).toBe(1000)
    expect(frames.join()).toContain('"reason":"closed-remote"')
    await waitFor(() => h.ends.has(s.sessionId))
  })

  it('logs a session that spliced and carried nothing', async () => {
    const h = await start()
    const { opener } = await splicedPair(h)
    opener.close(1000)
    await waitFor(() =>
      h.lines.some((l) => l.message === 'node stream spliced and carried zero bytes'),
    )
  })

  it("ends a node's sessions node-offline", async () => {
    const h = await start()
    const { s, offerer } = await splicedPair(h)
    h.broker.endSessionsOfNode('agent-1', 'node-offline')
    const [code] = await once(offerer, 'close')
    expect(code).toBe(1011)
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('node-offline')
  })
})

describe('splice gates', () => {
  async function flood(sender: WebSocket, messages: number): Promise<void> {
    const chunk = Buffer.alloc(64 * 1024, 1)
    for (let i = 0; i < messages; i++) sender.send(chunk)
  }

  // Disarm: remove `pauseFor` -> the hub-side buffer grows with the flood.
  it('backpressure: a reader that does not read keeps the hub bounded', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    offerer.pause() // the slow end: its socket is not read
    let max = 0
    const toOfferer = h.arrived.get(`${s.sessionId}:offerer`)
    const sample = setInterval(() => {
      max = Math.max(max, toOfferer?.bufferedAmount ?? 0)
    }, 5)
    await flood(opener, 400) // 25 MiB
    await new Promise((r) => setTimeout(r, 1_500))
    clearInterval(sample)
    expect(h.arrived.get(`${s.sessionId}:opener`)?.isPaused).toBe(true)
    expect(max).toBeLessThan(2 * 1024 * 1024)
  })

  it('backpressure releases and nothing is lost once the reader reads', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    let received = 0
    offerer.on('message', (d, bin) => {
      if (bin && Buffer.isBuffer(d)) received += d.length
    })
    offerer.pause()
    await flood(opener, 200)
    await new Promise((r) => setTimeout(r, 300))
    offerer.resume()
    await waitFor(() => received === 200 * 64 * 1024, 15_000)
    opener.close(1000)
    await waitFor(() => h.ends.has(s.sessionId))
  }, 30_000) // the 15 s drain bound exceeds vitest's default 5 s

  // Disarm: remove the stall timer in `pauseFor` -> never ends.
  it('cuts a stalled session', async () => {
    const h = await start({ spliceTimings: { ...FAST, stallMs: 300 } })
    const { s, opener, offerer } = await splicedPair(h)
    offerer.pause()
    await flood(opener, 400)
    await waitFor(() => h.ends.has(s.sessionId), 10_000)
    expect(h.ends.get(s.sessionId)?.reason).toBe('stalled')
  })

  // Disarm: remove armIdle -> never ends.
  it('ends an idle session', async () => {
    const h = await start({ spliceTimings: { ...FAST, idleMs: 250 } })
    const { s } = await splicedPair(h)
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('idle-timeout')
  })

  // Disarm: raise NODE_STREAM_WS_SERVER_OPTIONS.maxPayload -> the frame is carried.
  it('ends a session whose frame is over the bound, closing 1009', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    opener.send(Buffer.alloc(NODE_STREAM_MAX_FRAME_BYTES + 1))
    const [code] = await once(offerer, 'close')
    expect(code).toBe(1009)
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('frame-too-large')
  })

  // Disarm: drop the `up.paused || down.paused` hold in armPongDeadline -> peer-lost while the
  // slow consumer is only paused.
  it('keeps a session whose slow consumer is paused for backpressure past the pong deadline', async () => {
    const h = await start({
      spliceTimings: { ...FAST, pingIntervalMs: 100, pongTimeoutMs: 150, stallMs: 10_000 },
    })
    const { s, opener, offerer } = await splicedPair(h)
    let received = 0
    offerer.on('message', (d, bin) => {
      if (bin && Buffer.isBuffer(d)) received += d.length
    })
    offerer.pause()
    for (let i = 0; i < 200; i++) opener.send(Buffer.alloc(64 * 1024, 1))
    await new Promise((r) => setTimeout(r, 900)) // six pong deadlines
    expect(h.ends.has(s.sessionId)).toBe(false)
    offerer.resume()
    await waitFor(() => received === 200 * 64 * 1024, 15_000)
    expect(h.ends.has(s.sessionId)).toBe(false)
  }, 30_000) // 900 ms hold + the 15 s drain bound exceed vitest's default 5 s

  // Disarm: drop the progress check in armPongDeadline -> peer-lost while a live but slow
  // consumer is still draining (its pong is queued behind the bytes it has not read yet).
  it('keeps a session whose slow consumer is draining past the pong deadline', async () => {
    const h = await start({
      spliceTimings: { ...FAST, pingIntervalMs: 100, pongTimeoutMs: 150, stallMs: 10_000 },
    })
    const { s, opener, offerer } = await splicedPair(h)
    let received = 0
    // A live consumer that reads one message per 5 ms: every pong deadline passes while it
    // is still working through bytes sent before the ping.
    offerer.on('message', (d, bin) => {
      if (!bin || !Buffer.isBuffer(d)) return
      received += d.length
      offerer.pause()
      setTimeout(() => offerer.resume(), 5)
    })
    for (let i = 0; i < 200; i++) opener.send(Buffer.alloc(64 * 1024, 1))
    await waitFor(() => received === 200 * 64 * 1024 || h.ends.has(s.sessionId), 15_000)
    expect(h.ends.get(s.sessionId)?.reason).toBeUndefined()
    expect(received).toBe(200 * 64 * 1024)
  }, 30_000)

  // Disarm: remove the pong deadline -> never ends.
  it('ends a session whose peer stops answering pings', async () => {
    const h = await start({
      spliceTimings: { ...FAST, pingIntervalMs: 100, pongTimeoutMs: 150 },
    })
    const { s } = await splicedPair(h, { autoPong: false })
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('peer-lost')
  })

  it('keeps a session whose peers answer pings', async () => {
    const h = await start({
      spliceTimings: { ...FAST, pingIntervalMs: 80, pongTimeoutMs: 150 },
    })
    const { s } = await splicedPair(h)
    await new Promise((r) => setTimeout(r, 600))
    expect(h.ends.has(s.sessionId)).toBe(false)
  })

  // Disarm: forward half-close with finish() instead -> the session ends at the first one.
  it('forwards a half-close behind the bytes and ends only when both ends have half-closed', async () => {
    const h = await start()
    const { s, opener, offerer } = await splicedPair(h)
    const seen: string[] = []
    offerer.on('message', (d, bin) => seen.push(bin ? `bin:${String(d)}` : String(d)))
    opener.send(Buffer.from('tail'))
    opener.send(JSON.stringify({ type: 'half-close' }))
    await waitFor(() => seen.length === 2)
    expect(seen).toEqual(['bin:tail', '{"type":"half-close"}'])
    expect(h.ends.has(s.sessionId)).toBe(false)
    offerer.send(Buffer.from('still works'))
    offerer.send(JSON.stringify({ type: 'half-close' }))
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('closed-local')
  })

  it('treats payload after a half-close as a violation', async () => {
    const h = await start()
    const { s, opener } = await splicedPair(h)
    opener.send(JSON.stringify({ type: 'half-close' }))
    opener.send(Buffer.from('late'))
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('error')
  })

  // Disarm: drop the size check -> the padded half-close below parses and is forwarded.
  it('refuses an oversized text control frame before parsing it', async () => {
    const h = await start()
    const { s, opener } = await splicedPair(h)
    opener.send(`{"type":"half-close"}${' '.repeat(2048)}`)
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('error')
  })

  it('treats a text frame from an endpoint as a violation', async () => {
    const h = await start()
    const { s, opener } = await splicedPair(h)
    opener.send('hello')
    await waitFor(() => h.ends.has(s.sessionId))
    expect(h.ends.get(s.sessionId)?.reason).toBe('error')
  })
})

describe('recording logger', () => {
  it('keeps the unused import honest', () => {
    expect(recordingLogger().lines).toEqual([])
    expect(
      okProof({ nodeId: 'n', sessionId: 's', role: 'opener', proof: proofFor('s', 'opener') }),
    ).toEqual({ ok: true })
  })
})
