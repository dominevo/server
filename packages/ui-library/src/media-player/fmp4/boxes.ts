/** Byte helpers for ISO base media boxes. Big-endian, like everything in that format. */

export type BoxPart = Uint8Array | readonly number[] | string

const ascii = (text: string): readonly number[] =>
  Array.from(text, (character) => character.charCodeAt(0))

const bytesOf = (part: BoxPart): ArrayLike<number> =>
  typeof part === 'string' ? ascii(part) : part

export function joinParts(parts: readonly BoxPart[]): Uint8Array<ArrayBuffer> {
  const all = parts.map(bytesOf)
  const joined = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0))
  all.reduce((at, part) => {
    joined.set(part, at)
    return at + part.length
  }, 0)
  return joined
}

export const u16 = (value: number): readonly number[] => [(value >>> 8) & 0xff, value & 0xff]
export const u32 = (value: number): readonly number[] => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
]
export const u64 = (value: number): readonly number[] => [
  ...u32(Math.floor(value / 0x1_0000_0000)),
  ...u32(value % 0x1_0000_0000),
]
export const zeros = (count: number): Uint8Array => new Uint8Array(count)

export function box(type: string, ...parts: readonly BoxPart[]): Uint8Array<ArrayBuffer> {
  const body = joinParts(parts)
  return joinParts([u32(body.length + 8), type, body])
}
