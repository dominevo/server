/**
 * What a body IS, decided from its first bytes and nothing else: a declared mime, a file name or
 * a `content-type` is a claim, the magic number is the fact. A body whose bytes say one thing and
 * whose declaration another is refused (`mime-mismatch`), never stored under either.
 */
import type { ArtifactMime } from '@dominevo/types'

/** Enough of the head to tell every supported format apart. */
export const SNIFF_BYTES = 16

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function startsWith(head: Uint8Array, at: number, bytes: readonly number[]): boolean {
  return bytes.every((byte, index) => head[at + index] === byte)
}

function ascii(head: Uint8Array, at: number, length: number): string {
  return Buffer.from(head.subarray(at, at + length)).toString('latin1')
}

/** The mime the first bytes say, or null when they are none of the supported formats. */
export function sniffMime(head: Uint8Array): ArtifactMime | null {
  if (startsWith(head, 0, PNG)) return 'image/png'
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'image/webp'
  const gif = ascii(head, 0, 6)
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4)
    return brand === 'M4A ' || brand === 'M4B ' ? 'audio/mp4' : 'video/mp4'
  }
  return null
}

function isMp4Family(mime: ArtifactMime): boolean {
  return mime === 'video/mp4' || mime === 'audio/mp4'
}

/**
 * The mime of a body whose head is `head` and whose producer said `declared` (or nothing).
 * A clip and an audio track share the `ftyp` box, so for those the declaration decides which.
 */
export function decideMime(
  head: Uint8Array,
  declared: ArtifactMime | undefined,
): { readonly ok: true; readonly mime: ArtifactMime } | { readonly ok: false; readonly reason: 'unsupported-format' | 'mime-mismatch' } {
  const seen = sniffMime(head)
  if (seen === null) return { ok: false, reason: 'unsupported-format' }
  if (declared === undefined || declared === seen) return { ok: true, mime: seen }
  if (isMp4Family(seen) && isMp4Family(declared)) return { ok: true, mime: declared }
  return { ok: false, reason: 'mime-mismatch' }
}

/** The pixel size a GIF's logical screen states, from its header (no decode). */
export function gifSize(head: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (head.length < 10) return null
  const width = (head[6] ?? 0) | ((head[7] ?? 0) << 8)
  const height = (head[8] ?? 0) | ((head[9] ?? 0) << 8)
  return width > 0 && height > 0 ? { width, height } : null
}
