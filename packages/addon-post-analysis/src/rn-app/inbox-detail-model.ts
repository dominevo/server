/**
 * inbox-detail-model — the pure parts of the inbox detail's "more" menu (planning#1426): how a body reads
 * formatted, what "copy text" sends, and the JSON an entry exports. The own inbox serves no payload, subtitle
 * or entry actions, so the export is exactly the fields it does serve (plus the resolved source name).
 */
import type { InboxEntry } from './inbox-schemas.js'

const ENTITIES: Readonly<Record<string, string>> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
}

/**
 * A body as readable text. The kit has no HTML or markdown renderer, so "formatted" is the body with its
 * markup read, not drawn: tags become line breaks or vanish, entities are decoded, markdown markers go.
 */
export function formatBody(body: string): string {
  const text = body
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
  return text
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** The formatted view differs from the source: only then is there a toggle. */
export function hasMarkup(body: string): boolean {
  return formatBody(body) !== body.trim()
}

/** What "Copy text" sends: the title and the formatted body. */
export function contentText(title: string, body: string | undefined): string {
  return body === undefined || body.trim() === '' ? title : `${title}\n\n${formatBody(body)}`
}

/** The entry as the hub serves it, with the source (camera or system) named. */
export function entryExportJson(entry: InboxEntry, source: string): string {
  const { deviceId, ...rest } = entry
  return JSON.stringify(
    {
      ...rest,
      at: new Date(entry.at).toISOString(),
      source: { deviceId: deviceId ?? null, name: source },
    },
    null,
    2,
  )
}

export function exportFileName(entry: InboxEntry): string {
  return `notification-${entry.id.replace(/[^A-Za-z0-9._-]+/g, '-')}.json`
}

export type EntryMenuAction = 'raw' | 'share' | 'copyContent' | 'exportJson' | 'copyJson'

/** The menu of an entry: the source toggle only for a body that has markup. */
export function entryMenuActions(entry: InboxEntry): readonly EntryMenuAction[] {
  return [
    ...(hasMarkup(entry.body) ? (['raw'] as const) : []),
    'share',
    'copyContent',
    'exportJson',
    'copyJson',
  ]
}
