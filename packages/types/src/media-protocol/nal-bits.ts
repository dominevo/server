/** Bits of a parameter set: escaping, Exp-Golomb reading, and replacing a stretch of bits. */

/** A parameter set is some tens of bytes; more than this is not one. */
export const PARAMETER_SET_MAX_BYTES = 4096

/** The NAL without its escape bytes (00 00 03 -> 00 00). */
export function unescapeNal(nal: Uint8Array): Uint8Array {
  const out: number[] = []
  let zeros = 0
  for (const byte of nal) {
    if (byte === 3 && zeros >= 2) {
      zeros = 0
      continue
    }
    out.push(byte)
    zeros = byte === 0 ? zeros + 1 : 0
  }
  return Uint8Array.from(out)
}

function escapeNal(raw: Uint8Array): Uint8Array {
  const out: number[] = []
  let zeros = 0
  for (const byte of raw) {
    if (byte <= 3 && zeros >= 2) {
      out.push(3)
      zeros = 0
    }
    out.push(byte)
    zeros = byte === 0 ? zeros + 1 : 0
  }
  return Uint8Array.from(out)
}

/** Bits before the stop bit, or `null` when there is none. */
export function payloadBits(raw: Uint8Array): number | null {
  const last = raw.findLastIndex((byte) => byte !== 0)
  const byte = raw[last]
  if (byte === undefined) return null
  return last * 8 + 7 - Math.log2(byte & -byte)
}

/**
 * Reads forward. Past the end every read is 0 and `overrun` stays true: a parser reads on and asks
 * once at the end, instead of checking every field.
 */
export class BitReader {
  private at = 0
  private past = false

  constructor(
    private readonly bytes: Uint8Array,
    private readonly length: number,
  ) {}

  get position(): number {
    return this.at
  }

  get overrun(): boolean {
    return this.past
  }

  bits(count: number): number {
    if (this.at + count > this.length) {
      this.past = true
      return 0
    }
    let value = 0
    for (let index = 0; index < count; index += 1) {
      const byte = this.bytes[this.at >> 3] ?? 0
      value = value * 2 + ((byte >> (7 - (this.at & 7))) & 1)
      this.at += 1
    }
    return value
  }

  flag(): boolean {
    return this.bits(1) === 1
  }

  skip(count: number): void {
    if (this.at + count > this.length) this.past = true
    else this.at += count
  }

  /** Unsigned Exp-Golomb. */
  ue(): number {
    let zeros = 0
    while (!this.past && this.bits(1) === 0) {
      zeros += 1
      if (zeros > 32) this.past = true
    }
    return this.past ? 0 : 2 ** zeros - 1 + this.bits(zeros)
  }

  /** Signed Exp-Golomb. */
  se(): number {
    const code = this.ue()
    return code % 2 === 1 ? (code + 1) / 2 : -(code / 2)
  }

  skipUe(count: number): void {
    for (let index = 0; index < count && !this.past; index += 1) this.ue()
  }
}

/** `value` as unsigned Exp-Golomb bits. */
export function ueBits(value: number): string {
  const code = (value + 1).toString(2)
  return code.padStart(code.length * 2 - 1, '0')
}

export interface BitReplacement {
  readonly from: number
  readonly to: number
  readonly bits: string
}

/** The set with the stretches replaced (in order, not overlapping), closed and escaped again. */
export function replaceBits(
  raw: Uint8Array,
  length: number,
  replacements: readonly BitReplacement[],
): Uint8Array {
  const all = Array.from(raw, (byte) => byte.toString(2).padStart(8, '0')).join('')
  const kept = replacements.map(
    ({ from, bits }, index) => all.slice(replacements[index - 1]?.to ?? 0, from) + bits,
  )
  const open = `${kept.join('')}${all.slice(replacements.at(-1)?.to ?? 0, length)}1`
  const bytes = Array.from({ length: Math.ceil(open.length / 8) }, (_, at) =>
    Number.parseInt(open.slice(at * 8, at * 8 + 8).padEnd(8, '0'), 2),
  )
  return escapeNal(Uint8Array.from(bytes))
}
