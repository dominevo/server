/** Pure formatting and share-path helpers of the Net tools page. No React. */

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** A file size; `null` (a folder, or a size the host did not give) stays `null`. */
export function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  const text = value.toFixed(digits).replace(/\.0$/, '')
  return `${text} ${SIZE_UNITS[unit] ?? 'B'}`
}

export function formatWhen(ms: number | null, lang: string): string | null {
  if (ms === null) return null
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
}

/** Segments of a share-relative path, without empty parts. */
export function pathSegments(path: string): readonly string[] {
  return path.split('/').filter((part) => part.length > 0)
}

export function joinPath(dir: string, name: string): string {
  return [...pathSegments(dir), name].join('/')
}

export function parentOf(path: string): string {
  return pathSegments(path).slice(0, -1).join('/')
}

/** `SHA256:abcdefgh…wxyz` — enough to compare at a glance; the full value is shown on confirm. */
export function shortFingerprint(sha256: string): string {
  return sha256.length <= 24 ? sha256 : `${sha256.slice(0, 15)}…${sha256.slice(-6)}`
}

/** A file or folder name: no separator, not a dot entry. */
export function isEntryName(name: string): boolean {
  const trimmed = name.trim()
  return trimmed.length > 0 && !trimmed.includes('/') && trimmed !== '.' && trimmed !== '..'
}
