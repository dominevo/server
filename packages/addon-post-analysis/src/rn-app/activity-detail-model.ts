/**
 * activity-detail-model — the pure parts of the Activity list and the entry detail (planning#1198): what a
 * list row says, which preview a row shows, when the list asks for the previous day, how a body reads
 * formatted, and the JSON an entry exports. No React in here.
 */
import type { NcHistoryEntry } from './nc-model.js'
import { fileNameOf, type ActivityFile, type ActivityItem } from './activity-model.js'

// ── What the device remembers ─────────────────────────────────────────────────

export type ActivityViewMode = 'timeline' | 'list'

export function parseViewMode(raw: string | null): ActivityViewMode {
  return raw === 'list' ? 'list' : 'timeline'
}

/** A stored on/off flag: `'1'` / `'0'`; anything else is the default. */
export function parseFlag(raw: string | null, fallback: boolean): boolean {
  if (raw === '1') return true
  if (raw === '0') return false
  return fallback
}

// ── The list row ──────────────────────────────────────────────────────────────

export type ActivityGlyph = 'bell' | 'film' | 'image' | 'video' | 'audio'

export interface ActivityRow {
  readonly id: string
  readonly glyph: ActivityGlyph
  readonly ruleName: string | undefined
  /** `null`: the view words it from the kind. */
  readonly title: string | null
  readonly bodyLine: string | undefined
  readonly status: ActivityItem['status']
  readonly atMs: number
  readonly files: readonly ActivityFile[]
}

const BODY_LINE_MAX = 140

function glyphOf(item: ActivityItem): ActivityGlyph {
  if (item.type === 'export') return 'film'
  const first = item.files[0]
  if (first === undefined) return 'bell'
  return first.mediaType === 'gif' ? 'image' : first.mediaType
}

/** A line that only repeats the title (trimmed, case ignored) is not shown under it. */
export function repeatsTitle(line: string | undefined, title: string): boolean {
  return line !== undefined && line.trim().toLowerCase() === title.trim().toLowerCase()
}

/** The subtitle of an entry: what was detected, unless the title already says it. */
export function subtitleOf(item: ActivityItem, title: string): string | undefined {
  const label = item.entry?.subject.label
  return label === undefined || repeatsTitle(label, title) ? undefined : label
}

export function activityRow(item: ActivityItem, title: string = item.title ?? ''): ActivityRow {
  const first =
    item.body === undefined
      ? undefined
      : formatBody(item.body)
          .split('\n')
          .find((l) => l.trim() !== '')
  const line = first?.trim()
  return {
    id: item.id,
    glyph: glyphOf(item),
    // The rule's name above the title is dropped when it only says the title again.
    ruleName: repeatsTitle(item.ruleName, title) ? undefined : item.ruleName,
    title: item.title,
    bodyLine:
      line === undefined || line === '' || repeatsTitle(line, title)
        ? undefined
        : line.length > BODY_LINE_MAX
          ? `${line.slice(0, BODY_LINE_MAX)}…`
          : line,
    status: item.status,
    atMs: item.atMs,
    files: item.files,
  }
}

/** The file a row (or the detail) shows large: the selected one when it is still there, else the first. */
export function pickPreview(
  files: readonly ActivityFile[],
  selectedId: string | undefined,
): ActivityFile | undefined {
  return files.find((f) => f.id === selectedId) ?? files[0]
}

// ── Infinite loading ──────────────────────────────────────────────────────────

/** The list reached its end: ask for the previous day, once, while idle, and only within the bound. */
export function shouldLoadPrevious(input: {
  readonly endReached: boolean
  readonly pending: boolean
  readonly failed: boolean
  readonly days: number
  readonly maxDays: number
}): boolean {
  return input.endReached && !input.pending && !input.failed && input.days < input.maxDays
}

/** Whether a scroll position is within `threshold` px of the end of its content. */
export function isNearEnd(input: {
  readonly offsetY: number
  readonly viewHeight: number
  readonly contentHeight: number
  readonly threshold: number
}): boolean {
  return (
    input.contentHeight > 0 &&
    input.offsetY + input.viewHeight >= input.contentHeight - input.threshold
  )
}

// ── A body, formatted or raw ──────────────────────────────────────────────────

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

/** What "Copy content" and "Share content" send: the title and the formatted body. */
export function contentText(title: string, body: string | undefined): string {
  return body === undefined || body.trim() === '' ? title : `${title}\n\n${formatBody(body)}`
}

// ── The JSON export ───────────────────────────────────────────────────────────

export interface ActivityExportNames {
  readonly camera: string
  readonly target: string | undefined
}

/** The entry without the people in it: a group post keeps each member's outcome, not who they are. */
function redactEntry(entry: NcHistoryEntry): unknown {
  const post = entry.groupPost
  if (post === undefined) return entry
  return {
    ...entry,
    groupPost: {
      groupId: post.groupId,
      groupName: post.groupName,
      priority: post.priority,
      members: post.members.map((m) => ({
        status: m.status,
        ...(m.reason === undefined ? {} : { reason: m.reason }),
      })),
    },
  }
}

/** The whole entry as the app holds it: every parameter of the record, its joined files and the names resolved. */
export function entryExportJson(item: ActivityItem, names: ActivityExportNames): string {
  return JSON.stringify(
    {
      id: item.id,
      type: item.type,
      kind: item.kind,
      at: new Date(item.atMs).toISOString(),
      ...(item.endMs === undefined ? {} : { until: new Date(item.endMs).toISOString() }),
      status: item.status,
      ...(item.error === undefined ? {} : { error: item.error }),
      rule: item.ruleId === undefined ? null : { id: item.ruleId, name: item.ruleName ?? null },
      target:
        item.targetId === undefined ? null : { id: item.targetId, name: names.target ?? null },
      camera: { id: item.deviceId, name: names.camera },
      title: item.title,
      body: item.body ?? null,
      entry: item.entry === undefined ? null : redactEntry(item.entry),
      export: item.export ?? null,
      files: item.files.map((f) => ({ ...f, fileName: fileNameOf(f) })),
      missingFileIds: item.missingFileIds,
    },
    null,
    2,
  )
}

export function exportFileName(item: ActivityItem): string {
  return `activity-${item.id.replace(/[^A-Za-z0-9._-]+/g, '-')}.json`
}

/** The payload as it was sent, when the record holds one: a system event's data. A rule delivery keeps none. */
export function payloadOf(item: ActivityItem): Readonly<Record<string, unknown>> | undefined {
  return item.entry?.subject.systemEvent?.data
}

/** What the header menu of an entry offers. */
export type EntryMenuAction =
  | 'raw'
  | 'copyContent'
  | 'shareContent'
  | 'exportJson'
  | 'copyJson'
  | 'payload'

/**
 * The actions of the header menu, for EVERY entry (a delivery, a file, a recording export): sending an entry
 * out never depends on its kind. Only the view toggles are conditional: the source of a body that has markup,
 * the payload of an entry that has one.
 */
export function entryMenuActions(item: ActivityItem): readonly EntryMenuAction[] {
  return [
    ...(item.body !== undefined && hasMarkup(item.body) ? (['raw'] as const) : []),
    'copyContent',
    'shareContent',
    'exportJson',
    'copyJson',
    ...(payloadOf(item) !== undefined ? (['payload'] as const) : []),
  ]
}
