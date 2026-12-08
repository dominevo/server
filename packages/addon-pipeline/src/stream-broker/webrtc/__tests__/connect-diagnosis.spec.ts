import { describe, expect, it } from 'vitest'
import type { WebrtcClientNetwork } from '@dominevo/types'
import {
  addressKind,
  classifyConnectCause,
  classifyNetworkPosition,
  type ConnectFacts,
  type DiagnosisCandidate,
} from '../connect-diagnosis.js'

const hub: DiagnosisCandidate[] = [{ type: 'host', address: '192.168.1.9:50000' }]
const net = (ipClass: WebrtcClientNetwork['ipClass']): WebrtcClientNetwork => ({
  ip: '203.0.113.7',
  ipClass,
  via: 'proxy',
  host: 'hub.example.com',
})
const host = (address: string): DiagnosisCandidate => ({ type: 'host', address })

describe('addressKind', () => {
  it('names private, cgnat, ula, mdns and public addresses', () => {
    expect(addressKind('192.168.1.4')).toBe('private')
    expect(addressKind('100.64.1.1')).toBe('cgnat')
    expect(addressKind('fd12::1')).toBe('ula')
    expect(addressKind('abc.local')).toBe('mdns')
    expect(addressKind('203.0.113.7')).toBe('public')
  })
})

describe('classifyNetworkPosition', () => {
  it('is remote when the request is remote and no candidate says otherwise', () => {
    expect(classifyNetworkPosition(net('remote'), [host('abc.local:5000')], hub).position).toBe(
      'remote',
    )
  })
  it('is lan when the request is lan and a candidate shares the hub subnet', () => {
    const r = classifyNetworkPosition(net('lan'), [host('192.168.1.40:6000')], hub)
    expect(r.position).toBe('lan')
    expect(r.evidence).toContain('candidate:same-subnet-as-hub')
  })
  it('is unknown when the request says remote but a candidate is on the hub subnet', () => {
    const r = classifyNetworkPosition(net('remote'), [host('192.168.1.40:6000')], hub)
    expect(r.position).toBe('unknown')
    expect(r.evidence).toContain('witnesses-disagree')
  })
  it('is unknown with no request facts and mDNS-only candidates', () => {
    expect(classifyNetworkPosition(null, [host('abc.local:5000')], hub).position).toBe('unknown')
  })
  it('is unknown when the request address could not be resolved', () => {
    expect(classifyNetworkPosition(net('unknown'), [], hub).position).toBe('unknown')
  })
})

const base: ConnectFacts = {
  clientNetwork: net('remote'),
  clientCandidates: [host('10.0.0.5:5000')],
  hubCandidates: hub,
  iceServerCount: 0,
  hasTurn: false,
  inboundStunRequests: 0,
  iceConnectionState: 'checking',
  dtlsConnected: false,
}

describe('classifyConnectCause', () => {
  it('no-client-candidates when the peer offered none', () => {
    expect(classifyConnectCause({ ...base, clientCandidates: [] }, 'remote')).toBe(
      'no-client-candidates',
    )
  })
  it('remote-no-turn for a remote peer, no TURN, no inbound STUN', () => {
    expect(classifyConnectCause(base, 'remote')).toBe('remote-no-turn')
  })
  it('lan-udp-blocked for a lan peer whose checks never arrive', () => {
    expect(classifyConnectCause(base, 'lan')).toBe('lan-udp-blocked')
  })
  it('udp-blocked when the position is unknown, or TURN was offered', () => {
    expect(classifyConnectCause(base, 'unknown')).toBe('udp-blocked')
    expect(classifyConnectCause({ ...base, hasTurn: true }, 'remote')).toBe('udp-blocked')
  })
  it('return-path-blocked when checks arrived but ICE never connected', () => {
    expect(classifyConnectCause({ ...base, inboundStunRequests: 4 }, 'remote')).toBe(
      'return-path-blocked',
    )
  })
  it('dtls-handshake-failed when ICE connected', () => {
    expect(
      classifyConnectCause(
        { ...base, inboundStunRequests: 4, iceConnectionState: 'connected' },
        'lan',
      ),
    ).toBe('dtls-handshake-failed')
  })
  it('unknown when the probe never ran', () => {
    expect(classifyConnectCause({ ...base, inboundStunRequests: null }, 'remote')).toBe('unknown')
  })
})
