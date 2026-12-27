import { SYSTEM_WIDGET_TEXT_MAX } from '@dominevo/types'

/** A name as a widget gets it: a long one is cut, so the size of an answer has a bound. */
export function widgetText(text: string): string {
  if (text.length <= SYSTEM_WIDGET_TEXT_MAX) return text
  let cut = ''
  for (const letter of text) {
    if (cut.length + letter.length > SYSTEM_WIDGET_TEXT_MAX - 1) break
    cut += letter
  }
  return `${cut}…`
}

/** How long an answer may be shown as current: a phone refreshes its widgets about this often. */
export const WIDGET_FRESH_MS = 15 * 60_000

export const freshnessAt = (now: number): { checkedAt: number; freshUntil: number } => ({
  checkedAt: now,
  freshUntil: now + WIDGET_FRESH_MS,
})
