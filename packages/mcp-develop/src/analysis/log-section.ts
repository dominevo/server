/** Markdown for a log excerpt: a fenced chronological block, or the reason there is none. */
import { formatLogLine, type LogExcerpt } from './logs.js'

export function logSection(excerpt: LogExcerpt, emptyNote: string): string {
  if (!excerpt.read) return `_Server logs not available from the hub API: ${excerpt.reason}_`
  if (excerpt.lines.length === 0)
    return `_No matching server log lines (${emptyNote}). Source: ${excerpt.source}._`
  const body = excerpt.lines.map(formatLogLine).join('\n')
  const more = excerpt.truncated
    ? '\n_(more lines matched than shown, or the source did not scan the whole slice)_'
    : ''
  return `Source: ${excerpt.source}\n\n\`\`\`\n${body}\n\`\`\`${more}`
}
