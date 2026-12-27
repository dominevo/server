import type { HeroTone } from './hero-state.js'

/** The tone of a battery by its level, wherever one is drawn. Unknown is not empty (D315). */
export function batteryTone(level: number | null): HeroTone {
  if (level === null) return 'muted'
  if (level <= 20) return 'danger'
  return level <= 40 ? 'warning' : 'success'
}
