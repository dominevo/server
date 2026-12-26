/**
 * The paths superjson writes in its notes beside an input, and how one is followed in the JSON as it
 * was received: own keys only, before anything of it is converted.
 */

/** Steps from the root of an input to a place a note names. */
export const MAX_NOTE_DEPTH = 64

/** The keys of a noted path, or `null` when it is not one. The first form wrote no `\\` escape. */
export function keysOf(path: string, legacy: boolean): readonly string[] | null {
  const keys: string[] = []
  let key = ''
  for (let i = 0; i < path.length; i += 1) {
    const char = path[i]
    const next = path[i + 1]
    if (char === '\\' && (next === '.' || (next === '\\' && !legacy))) {
      key += next
      i += 1
    } else if (char === '\\' && !legacy) {
      return null
    } else if (char === '.') {
      keys.push(key)
      if (keys.length >= MAX_NOTE_DEPTH) return null
      key = ''
    } else {
      key += char
    }
  }
  return [...keys, key]
}

/**
 * What `value` holds under `key`, or `undefined` when it holds nothing there: JSON has no
 * `undefined` of its own. `constructor` is on every object and `length` on every list; neither is a
 * place of the input.
 */
export function childOf(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined
  if (Array.isArray(value) && key === 'length') return undefined
  return Reflect.get(value, key)
}

export function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
