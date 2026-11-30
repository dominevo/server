import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { installCertificateTrust, VERIFY_ACCEPT, VERIFY_REJECT } from '../role/cert-trust'

interface VerifyRequest {
  hostname: string
  verificationResult: string
  certificate: {
    issuerCert?: { fingerprint: string }
    subjectName: string
    issuerName: string
    validStart: number
    validExpiry: number
  }
}
type VerifyProc = (request: VerifyRequest, callback: (code: number) => void) => void

function sessionWithProc(): { session: Session; proc: () => VerifyProc } {
  let installed: VerifyProc | null = null
  const session = {
    setCertificateVerifyProc: (proc: VerifyProc) => {
      installed = proc
    },
  } as unknown as Session
  return {
    session,
    proc: () => {
      if (installed === null) throw new Error('no verify proc installed')
      return installed
    },
  }
}

const request = (hostname: string, issuer: string): VerifyRequest => ({
  hostname,
  verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
  certificate: {
    issuerCert: { fingerprint: issuer },
    subjectName: 's',
    issuerName: 'i',
    validStart: 0,
    validExpiry: 1,
  },
})

describe('installCertificateTrust — pins are per hostname', () => {
  it('asks for the pin of the host being verified, not of one active hub', () => {
    const pins: Record<string, string> = { 'a.lan': 'sha256/A', 'b.lan': 'sha256/B' }
    const { session, proc } = sessionWithProc()
    installCertificateTrust(session, {
      pinnedFingerprint: (hostname) => pins[hostname] ?? null,
      onDecision: vi.fn(),
      onRejected: vi.fn(),
    })
    const verdict = (hostname: string, issuer: string): number => {
      let code = Number.NaN
      proc()(request(hostname, issuer), (c) => {
        code = c
      })
      return code
    }
    expect(verdict('a.lan', 'sha256/A')).toBe(VERIFY_ACCEPT)
    expect(verdict('b.lan', 'sha256/B')).toBe(VERIFY_ACCEPT)
    // a.lan's pin never vouches for another host, and another host's pin never for a.lan.
    expect(verdict('b.lan', 'sha256/A')).toBe(VERIFY_REJECT)
    expect(verdict('a.lan', 'sha256/B')).toBe(VERIFY_REJECT)
    expect(verdict('c.lan', 'sha256/A')).toBe(VERIFY_REJECT)
  })
})
