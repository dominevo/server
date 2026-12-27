import type { GopVideoCodec } from '../stream-broker/gop-attach/picture-head.js'

const hex = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, '0')

/** The set's first bytes without the escape bytes (00 00 03 -> 00 00). */
function unescapedHead(nal: Uint8Array, length: number): readonly number[] | null {
  const out: number[] = []
  let zeros = 0
  for (const byte of nal) {
    if (out.length === length) break
    const escape = byte === 3 && zeros >= 2
    zeros = byte === 0 ? zeros + 1 : 0
    if (!escape) out.push(byte)
  }
  return out.length === length ? out : null
}

function reversedBits(value: number): number {
  let out = 0
  for (let bit = 0; bit < 32; bit += 1) out = (out << 1) | ((value >>> bit) & 1)
  return out >>> 0
}

/** `avc1.PPCCLL`: profile, constraints and level are the three bytes after the NAL header. */
function h264String(set: Uint8Array): string | null {
  const head = unescapedHead(set, 4)
  return head === null ? null : `avc1.${head.slice(1).map(hex).join('').toLowerCase()}`
}

/**
 * ISO/IEC 14496-15 annex E: profile, compatibility flags in reverse bit order, tier and level, then
 * the constraint bytes without the zeros at the end. `hvc1`: the sets are in the config only.
 */
function h265String(set: Uint8Array): string | null {
  const head = unescapedHead(set, 15)
  if (head === null) return null
  const [profileByte = 0, ...rest] = head.slice(3)
  const space = ['', 'A', 'B', 'C'][profileByte >> 6] ?? ''
  const flags = rest.slice(0, 4).reduce((value, byte) => value * 256 + byte, 0)
  const constraints = rest.slice(4, 10)
  const level = rest[10] ?? 0
  const kept = constraints.slice(0, constraints.findLastIndex((byte) => byte !== 0) + 1)
  return [
    'hvc1',
    `${space}${profileByte & 0x1f}`,
    reversedBits(flags).toString(16).toUpperCase(),
    `${(profileByte & 0x20) === 0 ? 'L' : 'H'}${level}`,
    ...kept.map(hex),
  ].join('.')
}

/** The exact string a decoder is asked about, from a sequence parameter set. */
export const codecStringOf = (codec: GopVideoCodec, sequenceSet: Uint8Array): string | null =>
  codec === 'h264' ? h264String(sequenceSet) : h265String(sequenceSet)
