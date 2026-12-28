/** Ms until the top of the next minute. Asked again every tick, so a long-lived schedule cannot drift. */
export function msToNextMinute(now: number): number {
  return 60_000 - (now % 60_000)
}

/**
 * Does `when` satisfy a 5-field cron expression (min hour dom mon dow)? Wildcards, steps, ranges,
 * comma lists and plain numbers: the subset an operator can author.
 */
export function cronMatches(expr: string, when: Date): boolean {
  const fields = expr.trim().split(/\s+/)
  const actual = [
    when.getMinutes(),
    when.getHours(),
    when.getDate(),
    when.getMonth() + 1,
    when.getDay(),
  ]
  if (fields.length !== actual.length) return false
  return actual.every((value, i) => matchField(fields[i] ?? '', value))
}

function matchField(field: string, value: number): boolean {
  return field.split(',').some((part) => matchPart(part, value))
}

function matchPart(part: string, value: number): boolean {
  const [range = '', stepRaw] = part.split('/')
  const step = stepRaw === undefined ? 1 : Number.parseInt(stepRaw, 10)
  if (!Number.isFinite(step) || step < 1) return false
  if (range === '*') return value % step === 0
  const [loRaw = '', hiRaw] = range.split('-')
  const lo = Number.parseInt(loRaw, 10)
  const hi = hiRaw === undefined ? lo : Number.parseInt(hiRaw, 10)
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false
  return value >= lo && value <= hi && (value - lo) % step === 0
}
