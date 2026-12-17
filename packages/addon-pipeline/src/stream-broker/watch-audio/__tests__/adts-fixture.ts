/** One ADTS frame, 16 kHz (index 8), mono, `payload` bytes after the 7-byte header. */
export function adtsFrame(payload = 20, rateIndex = 8): Buffer {
  const length = 7 + payload
  const header = Buffer.from([
    0xff,
    0xf1,
    0x40 | (rateIndex << 2),
    (length >> 11) & 0x03,
    (length >> 3) & 0xff,
    ((length & 0x07) << 5) | 0x1f,
    0xfc,
  ])
  return Buffer.concat([header, Buffer.alloc(payload, 0x11)])
}
