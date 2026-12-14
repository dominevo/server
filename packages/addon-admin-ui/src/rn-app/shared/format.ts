/** format — numbers as the screens print them, pure. A missing measurement stays `null`: the tile draws the dash. */
/** What a missing measurement prints as inside a sentence (a tile draws its own dash). */
export const MISSING = '—'

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const
const BYTE_STEP = 1024

export interface Quantity {
  readonly value: number
  readonly unit: string
}

/** `1536` bytes as `1.5 KB`; `null` in, `null` out. */
export function bytesQuantity(bytes: number | null): Quantity | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null
  let value = bytes
  let unit = 0
  while (value >= BYTE_STEP && unit < BYTE_UNITS.length - 1) {
    value /= BYTE_STEP
    unit++
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10
  return { value: rounded, unit: BYTE_UNITS[unit] ?? 'B' }
}

export function bytesText(bytes: number | null): string | null {
  const q = bytesQuantity(bytes)
  return q === null ? null : `${String(q.value)} ${q.unit}`
}

/** A 0–100 figure rounded to a whole percent; `null` stays `null`. */
export function wholePercent(percent: number | null): number | null {
  return percent === null || !Number.isFinite(percent) ? null : Math.round(percent)
}

/** `93784` seconds as `1d 2h`, `3720` as `1h 2m`, `45` as `45s`. */
export function durationText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null
  const s = Math.floor(seconds)
  const days = Math.floor(s / 86_400)
  const hours = Math.floor((s % 86_400) / 3_600)
  const minutes = Math.floor((s % 3_600) / 60)
  if (days > 0) return `${String(days)}d ${String(hours)}h`
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m`
  if (minutes > 0) return `${String(minutes)}m`
  return `${String(s)}s`
}
