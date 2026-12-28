import { createHash } from 'node:crypto'
import type { FingerprintLine } from './werift-structures.js'

/** The hashes a description may use, the strongest first (RFC 8122). */
const HASHES: ReadonlyMap<string, string> = new Map([
  ['sha-512', 'sha512'],
  ['sha-384', 'sha384'],
  ['sha-256', 'sha256'],
  ['sha-1', 'sha1'],
])

/**
 * Whether a certificate is the one of a description. A description may have several lines, for several
 * hashes or several certificates: only the lines of its strongest hash count, and one of them must
 * match. Upper and lower case are the same.
 */
export function isCertificateOf(certificate: Buffer, lines: readonly FingerprintLine[]): boolean {
  const named = lines.map(({ algorithm, value }) => ({
    algorithm: algorithm.trim().toLowerCase(),
    hex: value.replaceAll(':', '').trim().toLowerCase(),
  }))
  for (const [name, hash] of HASHES) {
    const values = named.filter((line) => line.algorithm === name)
    if (values.length === 0) continue
    const own = createHash(hash).update(certificate).digest('hex')
    return values.some((line) => line.hex === own)
  }
  return false
}
