import { describe, expect, it } from 'vitest'
import {
  NODE_STREAM_MAX_SESSIONS,
  NODE_STREAM_MAX_SESSIONS_PER_NODE,
  NODE_STREAM_OFFER_TTL_MS,
  NODE_STREAM_PROOF_MAX_SKEW_MS,
  NODE_STREAM_TICKET_TTL_MS,
  NodeStreamDialProofSchema,
  NodeStreamOfferSchema,
  NodeStreamRedeemRequestSchema,
  NodeStreamTicketSchema,
} from '../interfaces/addon-node-streams.js'

const ticket = {
  url: 'wss://hub.example.com:4443/node-streams',
  token: 't'.repeat(43),
  hubCertSha256: ['AA:BB'],
  sessionId: 's1',
  expiresAtMs: 1,
}
const proof = {
  sessionId: 's1',
  role: 'opener',
  hubCertSha256: 'AA:BB',
  timestampMs: 1,
  leafPem: '-----BEGIN CERTIFICATE-----',
  signature: 'c2ln',
}

describe('node stream schemas', () => {
  it('a ticket must pin at least one hub certificate', () => {
    expect(NodeStreamTicketSchema.safeParse(ticket).success).toBe(true)
    expect(NodeStreamTicketSchema.safeParse({ ...ticket, hubCertSha256: [] }).success).toBe(false)
    const { hubCertSha256: _omitted, ...without } = ticket
    expect(NodeStreamTicketSchema.safeParse(without).success).toBe(false)
  })

  it('an offer names its node', () => {
    const offer = { offerId: 'o', nodeId: 'agent-1', addonId: 'a', purpose: 'p', expiresAtMs: 1 }
    expect(NodeStreamOfferSchema.safeParse(offer).success).toBe(true)
    expect(NodeStreamOfferSchema.safeParse({ ...offer, nodeId: '' }).success).toBe(false)
  })

  it('a redeem request carries the proof of possession', () => {
    const req = { token: 'x', role: 'opener', proof }
    expect(NodeStreamRedeemRequestSchema.safeParse(req).success).toBe(true)
    expect(NodeStreamRedeemRequestSchema.safeParse({ token: 'x', role: 'opener' }).success).toBe(
      false,
    )
    expect(NodeStreamDialProofSchema.safeParse({ ...proof, signature: '' }).success).toBe(false)
    expect(NodeStreamDialProofSchema.safeParse({ ...proof, role: 'hub' }).success).toBe(false)
  })

  it('the constants are sane', () => {
    expect(NODE_STREAM_TICKET_TTL_MS).toBeLessThan(NODE_STREAM_OFFER_TTL_MS)
    expect(NODE_STREAM_MAX_SESSIONS_PER_NODE).toBeLessThanOrEqual(NODE_STREAM_MAX_SESSIONS)
    expect(NODE_STREAM_PROOF_MAX_SKEW_MS).toBe(30_000)
  })
})
