/** Whether, and at what size, JSON carries a value. */

/** UTF-8 size of `value` as JSON, or `null` when JSON cannot carry it. */
export function jsonBytes(value: unknown): number | null {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return null
  }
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
