import type { UiTextFn } from '../../../contexts/ui-text'

const SECOND_MS = 1_000
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** Under this, a card says "just now" instead of counting seconds. */
export const JUST_NOW_MS: number = 5 * SECOND_MS

/** "just now", "12 s", "6 min", "2 h", "3 d": how long ago, in the one unit a card corner has room for. */
export function coarseDuration(ms: number, t: UiTextFn): string {
  if (ms >= DAY_MS) {
    return t('uiLibrary.deviceCard.days', '{{n}} d', { n: Math.floor(ms / DAY_MS) })
  }
  if (ms >= HOUR_MS) {
    return t('uiLibrary.deviceCard.hours', '{{n}} h', { n: Math.floor(ms / HOUR_MS) })
  }
  if (ms >= MINUTE_MS) {
    return t('uiLibrary.deviceCard.minutes', '{{n}} min', { n: Math.floor(ms / MINUTE_MS) })
  }
  if (ms < JUST_NOW_MS) return t('uiLibrary.deviceCard.justNow', 'just now')
  return t('uiLibrary.deviceCard.seconds', '{{n}} s', { n: Math.floor(ms / SECOND_MS) })
}
