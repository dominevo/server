import { describe, expect, it, vi } from 'vitest'
import type { CertTrustRejection } from '../role/cert-trust'
import { CertRejectionMemory } from '../role/cert-trust'
import type { HttpProbeResult } from '../role/http-probe'
import { forgetHubCertificate, registerForgetCertificateIpc } from '../role/forget-hub-certificate'
import { prepareHub, type PrepareHubDeps } from '../role/hub-prepare'

const ISSUER = 'sha256/ISSUER'

const rejection = (issuer: string | null = ISSUER): CertTrustRejection => ({
  hostname: 'hub.lan',
  reason: 'no-pin',
  issuerFingerprint: issuer,
  leafSubjectName: 'hub',
  leafIssuerName: 'Dominevo Local CA',
  validStart: 0,
  validExpiry: 1,
  verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID',
})

interface Harness {
  readonly deps: PrepareHubDeps
  readonly pins: Map<string, string>
  readonly confirmTrust: ReturnType<typeof vi.fn>
  readonly probes: string[]
}

function harness(opts: {
  /** Probe answers in order; the last repeats. */
  readonly answers: readonly ('ok' | 'cert' | 'down')[]
  readonly accept?: boolean
  readonly held?: Record<string, string>
  readonly issuer?: string | null
}): Harness {
  const rejections = new CertRejectionMemory()
  const pins = new Map<string, string>(Object.entries(opts.held ?? {}))
  const probes: string[] = []
  const confirmTrust = vi.fn(async () => opts.accept === true)
  let call = 0
  const deps: PrepareHubDeps = {
    probe: async (url): Promise<HttpProbeResult> => {
      probes.push(url)
      const answer = opts.answers[Math.min(call, opts.answers.length - 1)]
      call += 1
      if (answer === 'ok') return { kind: 'status', status: 200 }
      if (answer === 'cert') {
        rejections.record(rejection(opts.issuer === undefined ? ISSUER : opts.issuer))
        return { kind: 'error', detail: 'net::ERR_CERT_AUTHORITY_INVALID' }
      }
      return { kind: 'error', detail: 'net::ERR_CONNECTION_REFUSED' }
    },
    rejections,
    pinFor: (hostname) => pins.get(hostname) ?? null,
    pinHost: (hostname, fingerprint) => {
      pins.set(hostname, fingerprint)
    },
    confirmTrust,
    dropConnections: async () => undefined,
    log: () => undefined,
  }
  return { deps, pins, confirmTrust, probes }
}

describe('prepareHub', () => {
  it('refuses something that is not an http(s) hub address', async () => {
    const h = harness({ answers: ['ok'] })
    expect(await prepareHub('ftp://hub', h.deps)).toEqual({
      status: 'invalid',
    })
    expect(await prepareHub('', h.deps)).toEqual({ status: 'invalid' })
    expect(h.probes).toEqual([])
  })

  it('is ready, with no dialog, when the certificate is already trusted', async () => {
    const h = harness({ answers: ['ok'] })
    expect(await prepareHub('hub.lan:4443', h.deps)).toEqual({
      status: 'ready',
      origin: 'https://hub.lan:4443',
    })
    expect(h.probes).toEqual(['https://hub.lan:4443/health'])
    expect(h.confirmTrust).not.toHaveBeenCalled()
  })

  it('names an unreachable hub, with the transport detail, and asks nothing', async () => {
    const h = harness({ answers: ['down'] })
    expect(await prepareHub('https://hub.lan:4443', h.deps)).toEqual({
      status: 'unreachable',
      origin: 'https://hub.lan:4443',
      detail: 'net::ERR_CONNECTION_REFUSED',
    })
    expect(h.confirmTrust).not.toHaveBeenCalled()
  })

  it('shows the shell dialog for an untrusted root and pins the HOSTNAME when accepted', async () => {
    const h = harness({ answers: ['cert', 'ok'], accept: true })
    expect(await prepareHub('https://hub.lan:4443', h.deps)).toEqual({
      status: 'ready',
      origin: 'https://hub.lan:4443',
    })
    expect(h.confirmTrust).toHaveBeenCalledTimes(1)
    expect(h.pins.get('hub.lan')).toBe(ISSUER)
    expect(h.probes).toHaveLength(2)
  })

  it('pins nothing and says declined when the operator refuses', async () => {
    const h = harness({ answers: ['cert'], accept: false })
    expect(await prepareHub('https://hub.lan:4443', h.deps)).toEqual({
      status: 'declined',
      origin: 'https://hub.lan:4443',
    })
    expect(h.pins.size).toBe(0)
  })

  it('cannot pin a refusal that presented no issuer: unreachable, no dialog', async () => {
    const h = harness({ answers: ['cert'], accept: true, issuer: null })
    const result = await prepareHub('https://hub.lan:4443', h.deps)
    expect(result.status).toBe('unreachable')
    expect(h.confirmTrust).not.toHaveBeenCalled()
    expect(h.pins.size).toBe(0)
  })

  it('passes the dialog whether a pin was already held, so a MISMATCH is shown as one', async () => {
    const h = harness({
      answers: ['cert'],
      accept: false,
      held: { 'hub.lan': 'sha256/OLD' },
    })
    await prepareHub('https://hub.lan:4443', h.deps)
    expect(h.confirmTrust).toHaveBeenCalledWith(
      expect.objectContaining({ hadPin: true, origin: 'https://hub.lan:4443' }),
    )
    // Declined: the held pin is untouched.
    expect(h.pins.get('hub.lan')).toBe('sha256/OLD')
  })

  it('does not report ready when the probe after an accepted pin still fails', async () => {
    const h = harness({ answers: ['cert', 'down'], accept: true })
    const result = await prepareHub('https://hub.lan:4443', h.deps)
    expect(result.status).toBe('unreachable')
  })

  it('never pins host A with a refusal that was recorded for host B', async () => {
    const h = harness({ answers: ['down'], accept: true })
    h.deps.rejections.record({
      ...rejection('sha256/OTHER-HOST-ROOT'),
      hostname: 'b.lan',
    })
    // The probe of A fails the way a cached refusal does, with no new record for A.
    const result = await prepareHub('https://a.lan:4443', {
      ...h.deps,
      probe: async () => ({ kind: 'error', detail: 'net::ERR_FAILED' }),
    })
    expect(result.status).toBe('unreachable')
    expect(h.confirmTrust).not.toHaveBeenCalled()
    expect(h.pins.size).toBe(0)
  })

  it('refuses to pin when the refusal on record names another host', async () => {
    const h = harness({ answers: ['cert'], accept: true })
    const wrongHost = {
      ...h.deps,
      probe: async (): Promise<HttpProbeResult> => {
        h.deps.rejections.record({
          ...rejection('sha256/B'),
          hostname: 'b.lan',
        })
        return { kind: 'error', detail: 'net::ERR_CERT_AUTHORITY_INVALID' }
      },
    }
    const result = await prepareHub('https://a.lan:4443', wrongHost)
    expect(result.status).toBe('unreachable')
    expect(h.confirmTrust).not.toHaveBeenCalled()
    expect(h.pins.size).toBe(0)
  })
})

describe('forgetting a pin (the way out of a certificate mismatch)', () => {
  it('a pinned host: refused as a mismatch, forgotten, then asked as on first contact', async () => {
    const h = harness({
      answers: ['cert'],
      accept: true,
      held: { 'hub.lan': 'sha256/OLD' },
    })
    expect(await prepareHub('https://hub.lan:4443', h.deps)).toEqual({
      status: 'pin-mismatch',
      origin: 'https://hub.lan:4443',
    })
    expect(h.pins.get('hub.lan')).toBe('sha256/OLD')

    const result = forgetHubCertificate('https://hub.lan:4443', {
      pinFor: h.deps.pinFor,
      unpinHost: (hostname) => h.pins.delete(hostname),
      log: () => undefined,
    })
    expect(result).toEqual({ status: 'forgotten' })
    // Forgetting trusts nothing: no pin is written until the operator accepts.
    expect(h.pins.has('hub.lan')).toBe(false)

    h.confirmTrust.mockClear()
    await prepareHub('https://hub.lan:4443', h.deps)
    expect(h.confirmTrust).toHaveBeenCalledWith(
      expect.objectContaining({
        hadPin: false,
        origin: 'https://hub.lan:4443',
      }),
    )
  })

  it('says not-pinned when nothing was held, and refuses anything that is not an origin', () => {
    const unpinHost = vi.fn()
    const deps = { pinFor: () => null, unpinHost, log: () => undefined }
    expect(forgetHubCertificate('https://hub.lan:4443', deps)).toEqual({
      status: 'not-pinned',
    })
    for (const bad of ['hub.lan', 'https://hub.lan/path', 'file:///x', 42, 'https://hub.lan?x=1']) {
      expect(forgetHubCertificate(bad, { ...deps, pinFor: () => 'sha256/X' }).status).toBe('failed')
    }
    expect(unpinHost).not.toHaveBeenCalled()
  })

  it('an untrusted caller is refused and the pin survives', () => {
    const handlers = new Map<string, (event: string, origin: unknown) => unknown>()
    const unpinHost = vi.fn()
    registerForgetCertificateIpc<string>({
      ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
      trusted: (event) => event === 'bundle',
      pinFor: () => 'sha256/X',
      unpinHost,
      log: () => undefined,
    })
    const handler = [...handlers.values()][0]
    expect(handler?.('https://evil.example/', 'https://hub.lan')).toEqual({
      status: 'failed',
      reason: 'refused',
    })
    expect(unpinHost).not.toHaveBeenCalled()
    expect(handler?.('bundle', 'https://hub.lan')).toEqual({
      status: 'forgotten',
    })
    expect(unpinHost).toHaveBeenCalledWith('hub.lan')
  })
})
