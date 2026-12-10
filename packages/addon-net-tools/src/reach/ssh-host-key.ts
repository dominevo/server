import { createHash } from 'node:crypto'
import type { NetSshHostKey } from '@dominevo/types'

/**
 * The fingerprint of a raw SSH public-key blob, spelled as OpenSSH prints it
 * (`SHA256:` + unpadded base64). The key type is the blob's first string.
 */
export function describeHostKey(blob: Buffer): NetSshHostKey {
  const digest = createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')
  const typeLength = blob.length >= 4 ? blob.readUInt32BE(0) : 0
  const keyType =
    typeLength > 0 && typeLength <= blob.length - 4
      ? blob.subarray(4, 4 + typeLength).toString('ascii')
      : 'unknown'
  return { keyType, sha256: `SHA256:${digest}` }
}
