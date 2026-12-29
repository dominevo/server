/**
 * Opus packets as an Ogg stream (RFC 3533, RFC 7845), the one way ffmpeg takes them from a pipe. One
 * packet per page, so that each leaves at once.
 */
const PAGE_HEADER_BYTES = 27
const SEGMENT_MAX = 255
const FIRST_PAGE = 2
const SERIAL = 1
const OPUS_RATE = 48_000

const CRC_TABLE = Array.from({ length: 256 }, (_, byte) => {
  let rest = byte << 24
  for (let bit = 0; bit < 8; bit += 1) rest = rest < 0 ? (rest << 1) ^ 0x04c11db7 : rest << 1
  return rest >>> 0
})

function checksum(bytes: Uint8Array): number {
  let crc = 0
  for (const byte of bytes) {
    crc = ((crc << 8) ^ (CRC_TABLE[(crc >>> 24) ^ byte] ?? 0)) >>> 0
  }
  return crc
}

/** Frames of 48 kHz samples by the configuration in the first byte of a packet (RFC 6716, 3.1). */
const SILK_MS = [10, 20, 40, 60] as const
const HYBRID_MS = [10, 20] as const
const CELT_MS = [2.5, 5, 10, 20] as const

/** How long a packet plays, by its own words: a file may say something else at its edges. */
export function opusPacketMs(packet: Uint8Array): number | null {
  const [toc, count] = packet
  if (toc === undefined) return null
  const config = toc >> 3
  const frame =
    config < 12 ? SILK_MS[config & 3] : config < 16 ? HYBRID_MS[config & 1] : CELT_MS[config & 3]
  const code = toc & 3
  const frames = code === 0 ? 1 : code < 3 ? 2 : count === undefined ? 0 : count & 0x3f
  const ms = (frame ?? 0) * frames
  return ms > 0 && ms <= 120 ? ms : null
}

/** One stream, from its first page on. */
export class OggOpusWriter {
  private pages = 0
  private samples = 0

  /** @param channels one or two: more need a mapping that is not written here. */
  constructor(private readonly channels: number) {}

  /** The pages for this packet, with the two of the start before the first one. */
  take(packet: Uint8Array): Buffer {
    const start = this.pages === 0 ? [this.page(this.head(), 0), this.page(tags(), 0)] : []
    this.samples += ((opusPacketMs(packet) ?? 0) * OPUS_RATE) / 1000
    return Buffer.concat([...start, this.page(packet, this.samples)])
  }

  private head(): Buffer {
    const head = Buffer.alloc(19)
    head.write('OpusHead', 'latin1')
    head[8] = 1
    head[9] = this.channels
    // Nothing is to be skipped: the moment of every packet is known, and all of it is kept.
    head.writeUInt16LE(0, 10)
    head.writeUInt32LE(OPUS_RATE, 12)
    return head
  }

  private page(packet: Uint8Array, samples: number): Buffer {
    const whole = Math.floor(packet.byteLength / SEGMENT_MAX)
    const segments = [...Array<number>(whole).fill(SEGMENT_MAX), packet.byteLength % SEGMENT_MAX]
    const header = Buffer.alloc(PAGE_HEADER_BYTES)
    header.write('OggS', 'latin1')
    header[5] = this.pages === 0 ? FIRST_PAGE : 0
    header.writeBigInt64LE(BigInt(Math.round(samples)), 6)
    header.writeUInt32LE(SERIAL, 14)
    header.writeUInt32LE(this.pages, 18)
    header[26] = segments.length
    this.pages += 1
    const page = Buffer.concat([header, Buffer.from(segments), packet])
    page.writeUInt32LE(checksum(page), 22)
    return page
  }
}

const tags = (): Buffer => {
  const bytes = Buffer.alloc(16)
  bytes.write('OpusTags', 'latin1')
  return bytes
}
