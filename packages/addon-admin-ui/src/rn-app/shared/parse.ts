/**
 * parse — the small readers every section builds its answer parsers from, pure. The kit carries a hub
 * answer as `unknown`: a parser returns the typed value or `null`, and `null` is shown as an error,
 * never as an empty list.
 */
export type Parser<T> = (raw: unknown) => T | null
export type JsonRecord = Readonly<Record<string, unknown>>

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** A finite number, or `null`: `NaN` and `Infinity` are not measurements. */
export function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

export function strings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** Every item parsed, or `null` when the value is not an array or ONE item is malformed. */
export function listOf<T>(parseItem: Parser<T>): Parser<readonly T[]> {
  return (raw) => {
    if (!Array.isArray(raw)) return null
    const out: T[] = []
    for (const item of raw) {
      const parsed = parseItem(item)
      if (parsed === null) return null
      out.push(parsed)
    }
    return out
  }
}
