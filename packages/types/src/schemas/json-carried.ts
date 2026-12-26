/** Whether, and at what size, JSON carries a value. */

/** UTF-8 size of `value` as JSON, or `null` when JSON cannot carry it. */
export function jsonBytes(value: unknown): number | null {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return null
  }
}

/** What JSON writes nothing for, inside an object; in a list it is `null`. */
function isLeftOut(value: unknown): boolean {
  return value === undefined || typeof value === 'function' || typeof value === 'symbol'
}

function leafWeight(value: unknown): number {
  if (typeof value === 'string') return value.length + 2
  if (typeof value === 'boolean') return value ? 4 : 5
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).length : 4
  return value === null ? 4 : 0
}

/** What a walk may cost: bytes that are written, and keys that are looked at, written or not. */
export interface JsonWeightLimit {
  readonly bytes: number
  readonly keys: number
}

export interface JsonWeight {
  /** At least how many bytes the value is as JSON: never more, and exact for plain ASCII. */
  readonly bytes: number
  /** Object keys looked at, those JSON leaves out included. */
  readonly keys: number
  /**
   * The limit the walk stopped at, or `null` when it saw everything. `foreign`: it met a value that
   * writes itself as something the walk cannot weigh.
   */
  readonly over: 'bytes' | 'keys' | 'foreign' | null
}

/**
 * At least what a value with a `toJSON` of its own is as JSON; `null` when that is not known. The
 * two the transport carries are known by the function they inherit. Nothing here calls a `toJSON`:
 * it is the caller's, and what it returns can be of any size.
 */
function selfWrittenWeight(value: object, toJSON: unknown): number | null {
  if (value instanceof URL && toJSON === URL.prototype.toJSON) return value.href.length + 2
  if (value instanceof Date && toJSON === Date.prototype.toJSON) {
    return Number.isNaN(value.getTime()) ? 4 : 26
  }
  return null
}

/**
 * How much `value` is as JSON, counted only until it is over a limit, so it is safe on what a
 * caller sent. Bytes alone do not bound the work: a member that is `undefined` weighs nothing, and
 * one object full of them can be named thousands of times. So the keys looked at are counted on
 * their own, once for every time an object is reached, and never added to the bytes. A list needs
 * no count: each entry weighs at least one byte. A loop ends at a limit as well. A web address and
 * a date are weighed as they are written, each time they are named; any other value that writes
 * itself ends the walk.
 */
export function jsonWeightUpTo(value: unknown, limit: JsonWeightLimit): JsonWeight {
  const pending: unknown[] = [value]
  let weight = 0
  let keys = 0
  while (pending.length > 0 && weight <= limit.bytes) {
    const next = pending.pop()
    if (typeof next !== 'object' || next === null) {
      weight += leafWeight(next)
      continue
    }
    const toJSON: unknown = Reflect.get(next, 'toJSON')
    if (typeof toJSON === 'function') {
      const written = selfWrittenWeight(next, toJSON)
      if (written === null) return { bytes: weight, keys, over: 'foreign' }
      weight += written
      continue
    }
    weight += 2
    if (Array.isArray(next)) {
      // One byte an entry at the least: a list that cannot fit is not opened.
      if (weight + next.length * 2 - 1 > limit.bytes) {
        return { bytes: limit.bytes + 1, keys, over: 'bytes' }
      }
      weight += Math.max(0, next.length - 1)
      for (const entry of next) pending.push(isLeftOut(entry) ? null : entry)
      continue
    }
    // A view is judged by its size, without listing its elements: at most eight bytes each.
    if (ArrayBuffer.isView(next) && !(next instanceof DataView)) {
      if (keys + next.byteLength / 8 > limit.keys) return { bytes: weight, keys, over: 'keys' }
    }
    let members = 0
    // Keys, not entries: reading every value of a huge object first is the cost to avoid.
    for (const key of Object.keys(next)) {
      keys += 1
      if (keys > limit.keys) return { bytes: weight, keys, over: 'keys' }
      const entry: unknown = Reflect.get(next, key)
      if (isLeftOut(entry)) continue
      weight += key.length + 3 + (members > 0 ? 1 : 0)
      members += 1
      if (weight > limit.bytes) break
      pending.push(entry)
    }
  }
  return { bytes: weight, keys, over: weight > limit.bytes ? 'bytes' : null }
}

/** Keys looked at under a small byte limit: members JSON leaves out are not a reason to refuse. */
const LEAST_KEYS = 10_000

/**
 * Whether `value` is certainly over `maxBytes` as JSON, found before any of it is written. `false`
 * is not a promise that it fits: a caller that needs the exact size still measures what it writes,
 * which is then of a size it can hold.
 */
export function jsonOverBytes(value: unknown, maxBytes: number): boolean {
  // A key that is written takes four bytes or more.
  const keys = Math.max(LEAST_KEYS, Math.ceil(maxBytes / 4))
  const { over } = jsonWeightUpTo(value, { bytes: maxBytes, keys })
  return over === 'bytes' || over === 'keys'
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || Object.getPrototypeOf(prototype) === null
}

/** Whether `value` comes back from JSON as it went in. A walk by hand, so a loop cannot hang it. */
export function survivesJson(value: unknown): boolean {
  const seen = new Set<object>()
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const next = pending.pop()
    if (next === null || typeof next === 'string' || typeof next === 'boolean') continue
    if (typeof next === 'number' && Number.isFinite(next)) continue
    if (typeof next !== 'object') return false
    if (seen.has(next)) continue
    seen.add(next)
    if (Array.isArray(next)) for (const entry of next) pending.push(entry)
    else if (isPlainObject(next)) for (const entry of Object.values(next)) pending.push(entry)
    else return false
  }
  return jsonBytes(value) !== null
}
