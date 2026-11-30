import { X509Certificate } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureTlsCert, type HostFacts } from '../cert-manager.js'
import {
  applyCertificateToListener,
  rotateLocalCa,
  storeUploadedCertificate,
} from '../tls-actions.js'
import { readTlsAccessStatus, splitPemCertificates } from '../tls-status.js'

const FIXED_HOST: HostFacts = {
  hostname: 'spec-host.lan',
  networkInterfaces: {
    eth0: [{ address: '192.168.10.9', internal: false }],
    lo: [{ address: '127.0.0.1', internal: true }],
  },
}

function cnOf(pem: string): string {
  const match = /CN=(.+)/.exec(new X509Certificate(pem).subject)
  return match?.[1]?.trim() ?? ''
}

describe('rotating the local root (operator action)', () => {
  let dataDir: string

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotate-ca-'))
    await ensureTlsCert(dataDir, {
      hostFacts: FIXED_HOST,
      hubName: 'Old Name',
    })
  })

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('mints a root named for the hub and serves a leaf that chains to it', async () => {
    const tls = path.join(dataDir, 'tls')
    const oldCa = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
    const rotation = await rotateLocalCa(dataDir, {
      hostFacts: FIXED_HOST,
      hubName: 'Casa',
    })

    const newCa = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
    expect(newCa).not.toBe(oldCa)
    expect(cnOf(newCa)).toBe('Dominevo Local CA — Casa')
    expect(rotation.caFingerprintSha256).toBe(new X509Certificate(newCa).fingerprint256)
    expect(rotation.previousCaFingerprintSha256).toBe(new X509Certificate(oldCa).fingerprint256)

    const [leafPem] = splitPemCertificates(fs.readFileSync(path.join(tls, 'dominevo.crt'), 'utf-8'))
    if (leafPem === undefined) throw new Error('no leaf')
    const leaf = new X509Certificate(leafPem)
    expect(leaf.verify(new X509Certificate(newCa).publicKey)).toBe(true)
    expect(leaf.verify(new X509Certificate(oldCa).publicKey)).toBe(false)
    expect(applyCertificateToListener(dataDir).kind).not.toBe('failed')
    expect(readTlsAccessStatus(dataDir, null).caFingerprintSha256).toBe(
      rotation.caFingerprintSha256,
    )
  })

  it('keeps the old root and its key aside, never deleted', async () => {
    const tls = path.join(dataDir, 'tls')
    const oldCa = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
    const oldKey = fs.readFileSync(path.join(tls, 'dominevo-ca.key'), 'utf-8')
    await rotateLocalCa(dataDir, { hostFacts: FIXED_HOST })

    const names = fs.readdirSync(tls)
    const keptCrt = names.find((n) => n.startsWith('dominevo-ca.crt.pre-rotate-'))
    const keptKey = names.find((n) => n.startsWith('dominevo-ca.key.pre-rotate-'))
    if (keptCrt === undefined || keptKey === undefined) throw new Error('old root not kept')
    expect(fs.readFileSync(path.join(tls, keptCrt), 'utf-8')).toBe(oldCa)
    expect(fs.readFileSync(path.join(tls, keptKey), 'utf-8')).toBe(oldKey)
    expect(fs.statSync(path.join(tls, keptKey)).mode & 0o077).toBe(0)
    // The "replaced - re-trust it" notice the Certificates card shows.
    expect(readTlsAccessStatus(dataDir, null).caReplacedAt).not.toBeNull()
  })

  it('two rotations in the same second keep BOTH previous roots', async () => {
    const tls = path.join(dataDir, 'tls')
    const original = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-11-30T10:00:00Z'),
    })
    try {
      await rotateLocalCa(dataDir, { hostFacts: FIXED_HOST })
      const second = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
      await rotateLocalCa(dataDir, { hostFacts: FIXED_HOST })
      const kept = fs
        .readdirSync(tls)
        .filter((n) => n.startsWith('dominevo-ca.crt.pre-rotate-'))
        .map((n) => fs.readFileSync(path.join(tls, n), 'utf-8'))
      expect(kept).toHaveLength(2)
      expect(kept).toContain(original)
      expect(kept).toContain(second)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is refused while an uploaded certificate is served, and nothing changes', async () => {
    const foreign = fs.mkdtempSync(path.join(os.tmpdir(), 'rotate-ca-foreign-'))
    try {
      const other = await ensureTlsCert(foreign, { hostFacts: FIXED_HOST })
      const chain = fs.readFileSync(other.certPath, 'utf-8')
      const [leafPem] = splitPemCertificates(chain)
      if (leafPem === undefined) throw new Error('no leaf')
      await storeUploadedCertificate(dataDir, {
        certPem: leafPem,
        keyPem: fs.readFileSync(other.keyPath, 'utf-8'),
        caPem: fs.readFileSync(other.caCertPath, 'utf-8'),
      })
      const tls = path.join(dataDir, 'tls')
      const before = fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')
      await expect(rotateLocalCa(dataDir, { hostFacts: FIXED_HOST })).rejects.toThrow(/uploaded/)
      expect(fs.readFileSync(path.join(tls, 'dominevo-ca.crt'), 'utf-8')).toBe(before)
      expect(fs.readdirSync(tls).some((n) => n.includes('pre-rotate'))).toBe(false)
    } finally {
      fs.rmSync(foreign, { recursive: true, force: true })
    }
  })
})
