/**
 * G.711 µ-law to 16-bit linear PCM (ITU-T G.711), table driven. The talk plane pushes µ-law to a
 * camera that accepts it and decodes here for one that does not (planning#1282 P3e-1).
 */
function decodeSample(code: number): number {
  const inverted = ~code & 0xff
  const sign = inverted & 0x80
  const exponent = (inverted >> 4) & 0x07
  const mantissa = inverted & 0x0f
  const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84
  return sign !== 0 ? -magnitude : magnitude
}

const TABLE: Int16Array = (() => {
  const table = new Int16Array(256)
  for (let code = 0; code < 256; code += 1) table[code] = decodeSample(code)
  return table
})()

/** µ-law bytes to little-endian signed 16-bit PCM, the same sample rate and channel count. */
export function decodeUlawToS16le(ulaw: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(ulaw.length * 2)
  for (let i = 0; i < ulaw.length; i += 1) {
    out.writeInt16LE(TABLE[ulaw[i] ?? 0] ?? 0, i * 2)
  }
  return out
}
