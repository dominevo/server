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

/**
 * At least how many bytes `value` is as JSON, counted only until it is over `limit`: never more
 * than the real size, and exact for plain ASCII. The work is bounded by `limit`, not by the value,
 * so it is safe on what a caller sent. A loop ends at the limit as well.
 */
export function jsonWeightUpTo(value: unknown, limit: number): number {
  const pending: unknown[] = [value]
  let weight = 0
  while (pending.length > 0 && weight <= limit) {
    const next = pending.pop()
    if (typeof next !== 'object' || next === null) {
      weight += leafWeight(next)
      continue
    }
    if (typeof Reflect.get(next, 'toJSON') === 'function') continue
    weight += 2
    if (Array.isArray(next)) {
      // One byte an entry at the least: a list that cannot fit is not opened.
      if (weight + next.length * 2 - 1 > limit) return limit + 1
      weight += Math.max(0, next.length - 1)
      for (const entry of next) pending.push(isLeftOut(entry) ? null : entry)
      continue
    }
    let members = 0
    // Keys, not entries: reading every value of a huge object first is the cost to avoid.
    for (const key of Object.keys(next)) {
      const entry: unknown = Reflect.get(next, key)
      if (isLeftOut(entry)) continue
      weight += key.length + 3 + (members > 0 ? 1 : 0)
      members += 1
      if (weight > limit) break
      pending.push(entry)
    }
  }
  return weight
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
