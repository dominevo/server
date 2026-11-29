import { describe, expect, it } from 'vitest'
import { CertRejectionMemory, type CertTrustRejection } from '../role/cert-trust'

const REJECTION: CertTrustRejection = {
  hostname: '192.168.1.9',
  reason: 'no-pin',
  issuerFingerprint: 'sha256/AAAA',
  leafSubjectName: 'hub',
  leafIssuerName: 'hub root',
  validStart: 1,
  validExpiry: 2,
  verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
}

describe('CertRejectionMemory', () => {
  it('keeps a refusal across probes whose request never reaches the verify proc again', () => {
    const memory = new CertRejectionMemory()
    memory.record(REJECTION)
    // Chromium answers the next probe from its cached cert error: a bare ERR_FAILED, no verify call.
    expect(memory.probeFailure('net::ERR_FAILED')).toEqual({ kind: 'cert-rejected' })
    expect(memory.probeFailure('net::ERR_CERT_AUTHORITY_INVALID')).toEqual({
      kind: 'cert-rejected',
    })
    expect(memory.current()).toBe(REJECTION)
  })

  it.each([
    'net::ERR_CONNECTION_REFUSED',
    'net::ERR_NAME_NOT_RESOLVED',
    'net::ERR_CONNECTION_TIMED_OUT',
    'net::ERR_ADDRESS_UNREACHABLE',
    'timed out after 5000ms',
  ])('a held refusal does not mask a network error (%s) and survives it', (detail) => {
    const memory = new CertRejectionMemory()
    memory.record(REJECTION)
    expect(memory.probeFailure(detail)).toEqual({ kind: 'unreachable', detail })
    expect(memory.current()).toBe(REJECTION)
  })

  it('reports a genuinely unreachable hub when nothing was refused', () => {
    const memory = new CertRejectionMemory()
    expect(memory.probeFailure('net::ERR_FAILED')).toEqual({
      kind: 'unreachable',
      detail: 'net::ERR_FAILED',
    })
  })

  it('forgets the refusal once cleared (accepted or a probe succeeded)', () => {
    const memory = new CertRejectionMemory()
    memory.record(REJECTION)
    memory.clear()
    expect(memory.current()).toBeNull()
    expect(memory.probeFailure('net::ERR_FAILED').kind).toBe('unreachable')
  })
})
