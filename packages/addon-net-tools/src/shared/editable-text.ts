import { createHash } from 'node:crypto'

/**
 * The text of a file that can be edited, exactly as it is (a byte-order mark and the line endings stay in
 * it), or `null`: not valid UTF-8, or it holds a zero byte. Saving such a file as text would damage it.
 */
export function editableTextOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')
