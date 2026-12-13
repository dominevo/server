const RTP_FIXED_HEADER = 12

/**
 * The payload of one RTP packet (RFC 3550 section 5.1): the fixed header, then 4 bytes per CSRC
 * (`CC`), then a header extension when `X` is set (4 bytes plus `length` 32-bit words), and the
 * trailing padding the last byte counts when `P` is set. `null` for a packet that is too short
 * for what its own header claims, or whose payload is empty.
 */
export function rtpPayloadOf(packet: Uint8Array): Uint8Array | null {
  if (packet.length < RTP_FIXED_HEADER) return null
  const first = packet[0] ?? 0
  const padding = (first & 0x20) !== 0
  const extension = (first & 0x10) !== 0
  let offset = RTP_FIXED_HEADER + 4 * (first & 0x0f)
  if (extension) {
    if (packet.length < offset + 4) return null
    const words = ((packet[offset + 2] ?? 0) << 8) | (packet[offset + 3] ?? 0)
    offset += 4 + 4 * words
  }
  let end = packet.length
  if (padding) {
    const pad = packet[packet.length - 1] ?? 0
    if (pad === 0) return null
    end -= pad
  }
  if (offset >= end) return null
  return packet.subarray(offset, end)
}
