/** A row as the keyboard sees it. */
export interface SelectorKeyboardEntry {
  readonly label: string
  readonly disabled?: boolean
}

/** How long typed letters accumulate into one type-ahead prefix. */
export const TYPE_AHEAD_RESET_MS = 700

/** Index of the next enabled row from `from` in `step` direction, wrapping; -1 when none. */
export function nextEnabled(
  entries: readonly SelectorKeyboardEntry[],
  from: number,
  step: 1 | -1,
): number {
  const n = entries.length
  for (let i = 1; i <= n; i += 1) {
    const idx = (((from + step * i) % n) + n) % n
    if (entries[idx]?.disabled !== true) return idx
  }
  return -1
}

/** Home: the first enabled row; -1 when none. */
export function firstEnabled(entries: readonly SelectorKeyboardEntry[]): number {
  return entries.findIndex((e) => e.disabled !== true)
}

/** End: the last enabled row; -1 when none. */
export function lastEnabled(entries: readonly SelectorKeyboardEntry[]): number {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]?.disabled !== true) return i
  }
  return -1
}

/** Type-ahead: the first enabled row after `from` whose label starts with `prefix` (wraps). */
export function findByPrefix(
  entries: readonly SelectorKeyboardEntry[],
  prefix: string,
  from: number,
): number {
  const needle = prefix.toLowerCase()
  const n = entries.length
  // A single repeated letter cycles through the matches, like a native list.
  const start = prefix.length > 1 && new Set(prefix.toLowerCase()).size === 1 ? from + 1 : from
  const probe = prefix.length > 1 && new Set(needle).size === 1 ? (needle[0] ?? needle) : needle
  for (let i = 0; i < n; i += 1) {
    const idx = (((start + i) % n) + n) % n
    const e = entries[idx]
    if (e !== undefined && e.disabled !== true && e.label.toLowerCase().startsWith(probe)) {
      return idx
    }
  }
  return -1
}
