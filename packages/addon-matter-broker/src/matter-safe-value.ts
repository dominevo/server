/**
 * Attribute and event values cross the cap runtime-state boundary through
 * msgpack, which refuses a BigInt ("Unrecognized object: [object BigInt]").
 * Matter carries uint64 / int64 values (event numbers, energy counters, node ids)
 * as BigInt, also nested inside structs and lists. This is the one place they are
 * converted: a number when it is exactly representable, a decimal string otherwise.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Return `value` with every BigInt replaced; the input is never mutated. */
export function toTransportSafe(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString()
  }
  if (Array.isArray(value)) return value.map(toTransportSafe)
  if (value instanceof Uint8Array || !isRecord(value)) return value
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) out[key] = toTransportSafe(inner)
  return out
}
