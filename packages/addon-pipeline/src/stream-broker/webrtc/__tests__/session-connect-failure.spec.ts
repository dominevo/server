/**
 * A session that ends at the DTLS deadline says WHY — one structured line with
 * the position, the evidence and a cause from the closed vocabulary — and
 * keeps that typed cause for the broker to hand to the client.
 */
import { describe, expect, it, vi } from 'vitest'
import type { WebrtcClientNetwork, WebrtcConnectFailure } from '@dominevo/types'
import { AdaptiveSession } from '../session.js'

interface DtlsHarness {
  connectFailure: WebrtcConnectFailure | null
  awaitDtlsOrClose(path: 'client-offer'): Promise<boolean>
  onClientOfferIceState(state: string): void
}

function build(clientNetwork: WebrtcClientNetwork) {
  const warn = vi.fn()
  const close = vi.fn(async () => {})
  // Documented test-harness boundary: a bare prototype instance carrying only the fields the DTLS path reads.
  const session = Object.create(AdaptiveSession.prototype) as DtlsHarness
  Object.assign(session, {
    sessionId: 'sess-9',
    deviceId: 42,
    closed: false,
    debug: false,
    forceRelayOnly: false,
    connectFailure: null,
    everConnected: false,
    logNominatedPair: vi.fn(),
    startStatsCollection: vi.fn(),
    onConnected: null,
    clientNetwork,
    clientCandidates: [{ type: 'host', address: '10.0.0.5:5000' }],
    localIceCandidates: [
      {
        candidate: 'candidate:1 1 udp 2130706431 192.168.1.9 50000 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    ],
    iceConfig: { iceServers: [] },
    inboundStun: {
      summary: () => ({ requests: 0, sources: [], firstFrom: null, firstAfterMs: null }),
    },
    videoSender: { dtlsTransport: { state: 'new' } },
    pc: { connectionState: 'failed', iceConnectionState: 'failed' },
    logger: { info: vi.fn(), warn, debug: vi.fn(), error: vi.fn() },
    close,
  })
  return { session, warn }
}

describe('AdaptiveSession ICE failed', () => {
  const remote: WebrtcClientNetwork = {
    ip: '203.0.113.7',
    ipClass: 'remote',
    via: 'proxy',
    host: null,
  }

  it('reports a connect failure when ICE fails before ever connecting', () => {
    const { session } = build(remote)
    session.onClientOfferIceState('failed')
    expect(session.connectFailure?.cause).toBe('remote-no-turn')
  })

  it('reports nothing when ICE fails on a session that connected and played', () => {
    const { session, warn } = build(remote)
    session.onClientOfferIceState('connected')
    session.onClientOfferIceState('failed')
    expect(session.connectFailure).toBeNull()
    expect(warn.mock.calls.some(([msg]) => msg === 'session could not connect')).toBe(false)
  })
})

describe('AdaptiveSession connect failure', () => {
  it('logs one tagged line and keeps a typed cause for a remote peer with no TURN', async () => {
    const { session, warn } = build({
      ip: '203.0.113.7',
      ipClass: 'remote',
      via: 'proxy',
      host: 'hub.example.com',
    })
    expect(await session.awaitDtlsOrClose('client-offer')).toBe(false)
    expect(session.connectFailure).toEqual({ cause: 'remote-no-turn', position: 'remote' })
    const line = warn.mock.calls.find(([msg]) => msg === 'session could not connect')
    expect(line).toBeDefined()
    expect(line?.[1]).toMatchObject({
      tags: { deviceId: 42 },
      meta: {
        cause: 'remote-no-turn',
        position: 'remote',
        iceServers: { count: 0, hasTurn: false },
      },
    })
  })

  it('names a lan peer whose checks never arrive', async () => {
    const { session } = build({
      ip: '192.168.1.40',
      ipClass: 'lan',
      via: 'direct',
      host: '192.168.1.9',
    })
    await session.awaitDtlsOrClose('client-offer')
    expect(session.connectFailure).toEqual({ cause: 'lan-udp-blocked', position: 'lan' })
  })
})
