const SECOND = 1000
const MINUTE = 60

/** `45 s`, `12 min`, `2 h 5 min`, `3 d 4 h`: unit symbols read the same in every language here. */
export function elapsedText(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / SECOND))
  if (totalSec < MINUTE) return `${totalSec} s`
  const totalMin = Math.floor(totalSec / MINUTE)
  if (totalMin < 60) return `${totalMin} min`
  const totalHours = Math.floor(totalMin / 60)
  const minutes = totalMin % 60
  if (totalHours < 24) return minutes > 0 ? `${totalHours} h ${minutes} min` : `${totalHours} h`
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  return hours > 0 ? `${days} d ${hours} h` : `${days} d`
}

/** The same as a big number, which has no room for the second unit: `3 h 20`. */
export function elapsedFigure(ms: number): string {
  return elapsedText(ms).replace(/^(\d+ h \d+) min$/, '$1')
}
