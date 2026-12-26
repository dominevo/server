/**
 * Hand-made parameter sets for the specs: every field is written here, bit by bit, with its own
 * tiny encoder, so an expectation never comes from the code under test.
 */
export type BitField = string

export const u = (bits: number, value: number): BitField => value.toString(2).padStart(bits, '0')

export function ue(value: number): BitField {
  const code = (value + 1).toString(2)
  return '0'.repeat(code.length - 1) + code
}

export const se = (value: number): BitField => ue(value > 0 ? 2 * value - 1 : -2 * value)

/** Payload bits closed by the stop bit, aligned to a byte, then escaped (00 00 0x -> 00 00 03 0x). */
export function nalOf(fields: readonly BitField[]): Uint8Array {
  const open = `${fields.join('')}1`
  const bits = open.padEnd(Math.ceil(open.length / 8) * 8, '0')
  const out: number[] = []
  for (let at = 0; at < bits.length; at += 8) {
    const byte = Number.parseInt(bits.slice(at, at + 8), 2)
    if (byte <= 3 && out.at(-1) === 0 && out.at(-2) === 0) out.push(3)
    out.push(byte)
  }
  return Uint8Array.from(out)
}

export const hex = (bytes: Uint8Array): string =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')

export const fromHex = (text: string): Uint8Array =>
  Uint8Array.from(
    (text.replace(/\s+/g, '').match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)),
  )
