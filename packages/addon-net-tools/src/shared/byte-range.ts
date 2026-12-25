import type { NetReadRange } from '@dominevo/types'

/**
 * A `Range` header as the range it asks for, or `null` when the whole file is to be sent: no header, another
 * unit, several ranges, or one that is not well formed (RFC 9110 lets a server ignore those).
 */
export function parseRangeHeader(header: string | undefined): NetReadRange | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (match === null) return null
  const number = (text: string | undefined): number | null =>
    text === undefined || text === '' ? null : Math.min(Number(text), Number.MAX_SAFE_INTEGER)
  const start = number(match[1])
  const end = number(match[2])
  if (start === null && end === null) return null
  if (start !== null && end !== null && start > end) return null
  return { start, end }
}

/** The bytes a range means in a file of `size`, both ends included; `null` when it covers none of them. */
export function resolveRange(
  range: NetReadRange,
  size: number,
): { readonly start: number; readonly end: number } | null {
  if (range.start === null) {
    const last = range.end ?? 0
    return last === 0 || size === 0 ? null : { start: Math.max(0, size - last), end: size - 1 }
  }
  if (range.start >= size) return null
  return { start: range.start, end: Math.min(range.end ?? size - 1, size - 1) }
}
