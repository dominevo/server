import { createHash } from 'node:crypto'

/**
 * The occurrence key as a log line may show it (planning#1589). An addon picks the key, and for a
 * raise about something not everybody may see it can name that thing; logs have other readers than
 * the notification. Such a key is written as a short digest, the same for the same key, so the
 * lines of one occurrence can still be followed. Any other key is written as it is.
 */
export function loggedOccurrenceKey(occurrenceKey: string, aboutSubject: boolean): string {
  if (!aboutSubject) return occurrenceKey
  return `sha256:${createHash('sha256').update(occurrenceKey).digest('hex').slice(0, 12)}`
}
