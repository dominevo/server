/**
 * activity-model — the Notifications app's Activity section as data, pure (planning#1198). One timeline,
 * one card per ENTRY: a notification dispatch (an `nc.listHistory` row) or a recording export. A card's
 * thumbnails are its files (`nc.listArtifacts` records), joined to their delivery through the row's
 * `artifactIds`; two entries are never merged. A dispatch with no file is a bell card (red when it failed).
 * A file no delivery names (a timelapse or a summary mosaic: those deliveries freeze a URL, not an id) is
 * its own file-only entry, so it is never lost.
 *
 * Every read keeps its own state: pending, answered or failed (`ActivityRead`). A failed read is carried to
 * the view as a failure, never folded into "nothing" (a UI claims something is absent only from a query
 * that answered with nothing). The three sources are read per day window, and `nc.listArtifacts` windows on
 * CAPTURE time (`capturedAt`), `nc.listHistory` on fire time (`createdAt`).
 */
import { z } from 'zod'
import type { NcHistoryEntry } from './nc-model.js'
import { HISTORY_PAGE_SIZE, errorText, nextHistoryCursor } from './nc-model.js'
import { applyHistoryPage } from './history-paging.js'
import { siblingArtifactPath } from './nc-artifact-thumb.js'

// ── Reads ─────────────────────────────────────────────────────────────────────

/** One read as the view needs it. `off` = not asked (the person may not see that source). */
export type ActivityRead<T> =
  | { readonly state: 'off' }
  | { readonly state: 'pending' }
  | { readonly state: 'answered'; readonly data: T }
  | { readonly state: 'failed'; readonly error: string }

export const READ_OFF: ActivityRead<never> = { state: 'off' }
export const READ_PENDING: ActivityRead<never> = { state: 'pending' }
export function answered<T>(data: T): ActivityRead<T> {
  return { state: 'answered', data }
}
export function failed(error: string): ActivityRead<never> {
  return { state: 'failed', error }
}

export type ActivitySource = 'history' | 'files' | 'exports'

// ── Wire shapes (the fields this app reads) ───────────────────────────────────

export const NcActivityFileSchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  mediaType: z.enum(['image', 'gif', 'video', 'audio']),
  mime: z.string(),
  sizeBytes: z.number(),
  createdAt: z.number(),
  capturedAt: z.number(),
  deviceId: z.number().nullable(),
  ruleId: z.string().optional(),
  ruleName: z.string().optional(),
  title: z.string().optional(),
  posterArtifactId: z.string().optional(),
  /** RELATIVE hub path of the authenticated bytes route. */
  downloadPath: z.string().min(1),
})
export type ActivityFile = z.infer<typeof NcActivityFileSchema>

export const NcActivityFilesAnswerSchema = z.object({
  artifacts: z.array(NcActivityFileSchema),
  total: z.number(),
  hasMore: z.boolean(),
})

export const NcExportStateSchema = z.enum([
  'queued',
  'rendering',
  'ready',
  'failed',
  'expired',
  'deleted',
])
export const NcActivityExportSchema = z.object({
  id: z.string().min(1),
  deviceId: z.number(),
  profile: z.string(),
  fromMs: z.number(),
  toMs: z.number(),
  state: NcExportStateSchema,
  fileBytes: z.number().nullable(),
  createdAt: z.number(),
  error: z.string().nullable(),
})
export type ActivityExport = z.infer<typeof NcActivityExportSchema>

/** The kinds an artifact index keeps only as companions of another file. */
export const ACTIVITY_POSTER_KINDS: readonly string[] = [
  'timelapse-preview',
  'event-still',
  'event-audio',
]
/** Every kind `nc.listArtifacts` knows: a delivery's still and audio are posters, listed only when asked for. */
export const ACTIVITY_FILE_KINDS: readonly string[] = [
  'timelapse',
  'event-gif',
  'event-clip',
  'summary-mosaic',
  ...ACTIVITY_POSTER_KINDS,
]

// ── Items ─────────────────────────────────────────────────────────────────────

/** Whether an entry's files could be shown: `loading` not answered yet, `ready` answered (possibly with none), `unknown` the read failed or was never asked. */
export type ActivityFilesLoad = 'loading' | 'ready' | 'unknown'

/** A file the delivery attached that cannot be shown, with what the send recorded about it. */
/** One attached file as the send recorded it. */
export type ActivityAttachment = NonNullable<NcHistoryEntry['attachments']>[number]

export interface ActivityMissingFile {
  /** `undefined`: the row was written before the kinds were recorded. */
  readonly kind: ActivityAttachment['kind'] | undefined
  readonly cropOf?: ActivityAttachment['cropOf']
  /**
   * `not-stored`: the hub could not keep it when it sent. `gone`: it was kept and the hub answered that it is not
   * available now (removed, past retention, or not the person's). `checking`: the per-id read has not answered.
   * `unverified`: the per-id read failed, so nothing is known.
   */
  readonly reason: 'not-stored' | 'gone' | 'checking' | 'unverified'
}

export type ActivityStatus = 'sent' | 'pending' | 'dead' | 'gone' | 'replaced'
export type ActivityType = 'delivery' | 'export' | 'file'

export interface ActivityDayRead {
  readonly entries: readonly NcHistoryEntry[]
  /** The hub's scan hit its bound: older rows of the day may exist. */
  readonly cut: boolean
}
export interface ActivityFilesRead {
  readonly files: readonly ActivityFile[]
  /** More pages existed than the bound read. */
  readonly partial: boolean
}

export interface ActivityItem {
  /** `delivery:<outbox id>`, `export:<id>` or `file:<artifact id>`. */
  readonly id: string
  readonly type: ActivityType
  /** The Kind filter's value: a delivery's record kind, else `export` or `file`. */
  readonly kind: string
  readonly atMs: number
  readonly endMs?: number
  readonly deviceId: number
  /** What was sent / what the export or file is; `null` = the view words it from the kind. */
  readonly title: string | null
  readonly body: string | undefined
  readonly ruleId: string | undefined
  readonly ruleName: string | undefined
  readonly targetId: string | undefined
  readonly status: ActivityStatus
  /** The name of the rule whose notification took this delivery's place (status `replaced`). */
  readonly replacedByRule?: string
  readonly error: string | undefined
  /** The files the card shows, in the delivery's order; a video's poster is shown through the video. */
  readonly files: readonly ActivityFile[]
  /** Ids the delivery named that the files read did not return (expired, or captured in another window). */
  readonly missingFileIds: readonly string[]
  /** The delivery names files and the files read has not answered: whether they exist is not known. */
  readonly filesUnknown: boolean
  /** Every file the delivery attached that exists, in the delivery's order, posters included (the card's `files` hides a poster). */
  readonly attached: readonly ActivityFile[]
  readonly filesLoad: ActivityFilesLoad
  /**
   * Recorded files no loaded window holds, once the windows answered: the ones a per-id read confirms, for the
   * OPEN entry only (`withChecks`). Until it answered such a file is neutral, never gone.
   */
  readonly outside: readonly string[]
  /** What was attached and cannot be shown, never derived while the files read is unanswered. */
  readonly missingFiles: readonly ActivityMissingFile[]
  readonly entry: NcHistoryEntry | undefined
  readonly export: ActivityExport | undefined
  /** A file nobody delivered: deleting it is the admin's, never inferred from a delivery of the person's. */
  readonly fileOnly: boolean
}

export interface ActivityReads {
  /** One read per loaded day. */
  readonly history: readonly ActivityRead<ActivityDayRead>[]
  readonly files: readonly ActivityRead<ActivityFilesRead>[]
  /** One read for every day (the exports list is not windowed by the hub). */
  readonly exports: ActivityRead<readonly ActivityExport[]>
}

export interface ActivityFailure {
  readonly source: ActivitySource
  readonly error: string
}

export interface ActivityView {
  /** Newest first. Built from every read that answered, even when another failed. */
  readonly items: readonly ActivityItem[]
  readonly pending: readonly ActivitySource[]
  readonly failed: readonly ActivityFailure[]
  /** Something was cut or paged short: more may exist than is shown. */
  readonly partial: boolean
  /** Nothing was found AND every source that was asked answered. Never true while one failed or is pending. */
  readonly empty: boolean
}

const EXPORT_STATUS: Readonly<Record<ActivityExport['state'], ActivityStatus>> = {
  queued: 'pending',
  rendering: 'pending',
  ready: 'sent',
  failed: 'dead',
  expired: 'gone',
  deleted: 'gone',
}

function answeredData<T>(reads: readonly ActivityRead<T>[]): readonly T[] {
  const out: T[] = []
  for (const r of reads) if (r.state === 'answered') out.push(r.data)
  return out
}

/**
 * What a per-id read said about a file the loaded windows did not hold (a file is captured when its event
 * happened, a delivery fires later: it can sit in a window that is not loaded). Until it answered the file is
 * neither shown nor gone; a failed read is unverified, never gone.
 */
export type ArtifactCheck =
  | { readonly state: 'found'; readonly file: ActivityFile }
  | { readonly state: 'absent' }
  | { readonly state: 'failed' }

export type ArtifactChecks = ReadonlyMap<string, ArtifactCheck>
export const NO_CHECKS: ArtifactChecks = new Map()

export const NcActivityArtifactAnswerSchema = z.object({
  artifact: NcActivityFileSchema.nullable(),
})

function sourceState<T>(reads: readonly ActivityRead<T>[]): {
  readonly pending: boolean
  readonly errors: readonly string[]
  readonly asked: boolean
} {
  const errors: string[] = []
  let pending = false
  let asked = false
  for (const r of reads) {
    if (r.state === 'off') continue
    asked = true
    if (r.state === 'pending') pending = true
    if (r.state === 'failed') errors.push(r.error)
  }
  return { pending, errors, asked }
}

function filesLoadOf(
  named: boolean,
  reads: { readonly pending: boolean; readonly errors: readonly string[]; readonly asked: boolean },
): ActivityFilesLoad {
  if (!named) return 'ready'
  if (reads.pending) return 'loading'
  return !reads.asked || reads.errors.length > 0 ? 'unknown' : 'ready'
}

/** A file the hub never stored is known from the row alone: no read says it. */
function notStoredOf(e: NcHistoryEntry): readonly ActivityMissingFile[] {
  const out: ActivityMissingFile[] = []
  for (const a of e.attachments ?? []) {
    if (a.artifactId !== undefined) continue
    out.push({
      kind: a.kind,
      ...(a.cropOf === undefined ? {} : { cropOf: a.cropOf }),
      reason: 'not-stored',
    })
  }
  return out
}

/** The ids of the files that are the poster of another file in the set: a poster is shown through its video. */
function posterIdsOf(files: readonly ActivityFile[]): ReadonlySet<string> {
  return new Set(
    files.flatMap((f) => (f.posterArtifactId === undefined ? [] : [f.posterArtifactId])),
  )
}

/**
 * One entry with what the per-id reads said about the files outside the loaded windows (`item.outside`): a
 * found file joins the entry, a confirmed-absent one is `gone`, a failed read is `unverified`, an unanswered
 * one is `checking`. The poster of a file that is shown is not a file of its own. Pure; the list never calls
 * it, only the entry that is open.
 */
export function withChecks(item: ActivityItem, checks: ArtifactChecks): ActivityItem {
  const e = item.entry
  if (e === undefined || item.outside.length === 0) return item
  const found: ActivityFile[] = []
  const reasonOf = new Map<string, ActivityMissingFile['reason']>()
  for (const id of item.outside) {
    const check = checks.get(id)
    if (check === undefined) reasonOf.set(id, 'checking')
    else if (check.state === 'found') found.push(check.file)
    else reasonOf.set(id, check.state === 'absent' ? 'gone' : 'unverified')
  }
  const attached = [...item.attached, ...found]
  for (const poster of posterIdsOf(attached)) reasonOf.delete(poster)
  const recorded = new Set<string>()
  const more: ActivityMissingFile[] = []
  for (const a of e.attachments ?? []) {
    if (a.artifactId === undefined) continue
    recorded.add(a.artifactId)
    const reason = reasonOf.get(a.artifactId)
    if (reason !== undefined)
      more.push({ kind: a.kind, ...(a.cropOf === undefined ? {} : { cropOf: a.cropOf }), reason })
  }
  for (const [id, reason] of reasonOf) if (!recorded.has(id)) more.push({ kind: undefined, reason })
  return {
    ...item,
    attached,
    files: cardFiles(attached),
    missingFileIds: [...reasonOf].flatMap(([id, r]) => (r === 'gone' ? [id] : [])),
    missingFiles: [...item.missingFiles, ...more],
  }
}

/**
 * Recorded files of a delivery that no loaded window holds, once the files reads answered with no errors.
 * A poster of a file that is held is not asked.
 */
function outsideOf(
  ids: readonly string[],
  files: ReadonlyMap<string, ActivityFile>,
  filesKnown: boolean,
): readonly string[] {
  if (!filesKnown) return []
  const held = ids.flatMap((id) => {
    const f = files.get(id)
    return f === undefined ? [] : [f]
  })
  const posters = posterIdsOf(held)
  return ids.filter((id) => !files.has(id) && !posters.has(id))
}

function byNewest(a: ActivityItem, b: ActivityItem): number {
  if (a.atMs !== b.atMs) return b.atMs - a.atMs
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** The files a card draws: a poster that belongs to another file of the same card is shown through that file. */
export function cardFiles(files: readonly ActivityFile[]): readonly ActivityFile[] {
  const posters = new Set(
    files.flatMap((f) => (f.posterArtifactId === undefined ? [] : [f.posterArtifactId])),
  )
  return files.filter((f) => !posters.has(f.id))
}

/**
 * The join. One item per delivery, one per export, one per file no delivery named; never two entries
 * merged. Files resolve by the delivery's `artifactIds`, across every loaded day (a file is captured when
 * its event happened, a delivery fires when it was sent: they can sit in neighbouring days).
 */
export function joinActivity(
  reads: ActivityReads,
  scope: 'mine' | 'everyone' = 'everyone',
): ActivityView {
  const histories = sourceState(reads.history)
  const fileReads = sourceState(reads.files)
  const exportReads = sourceState([reads.exports])

  const entries = new Map<string, NcHistoryEntry>()
  let cut = false
  for (const day of answeredData(reads.history)) {
    if (day.cut) cut = true
    for (const e of day.entries) entries.set(e.id, e)
  }
  const files = new Map<string, ActivityFile>()
  let partial = false
  for (const day of answeredData(reads.files)) {
    if (day.partial) partial = true
    for (const f of day.files) files.set(f.id, f)
  }
  const filesKnown = fileReads.asked && !fileReads.pending && fileReads.errors.length === 0

  const items: ActivityItem[] = []
  const claimed = new Set<string>()
  for (const e of entries.values()) {
    const ids = [...new Set(e.artifactIds ?? [])]
    for (const id of ids) claimed.add(id)
    const own = ids.flatMap((id) => {
      const f = files.get(id)
      return f === undefined ? [] : [f]
    })
    items.push({
      id: `delivery:${e.id}`,
      type: 'delivery',
      kind: e.recordKind,
      atMs: e.createdAt,
      deviceId: e.deviceId,
      title: e.title ?? e.ruleName,
      body: e.body,
      ruleId: e.ruleId,
      ruleName: e.ruleName,
      targetId: e.targetId,
      status: e.replacedBy === undefined ? e.status : 'replaced',
      ...(e.replacedBy === undefined ? {} : { replacedByRule: e.replacedBy.ruleName }),
      error: e.error,
      files: cardFiles(own),
      missingFileIds: [],
      filesUnknown: ids.length > 0 && !filesKnown,
      attached: own,
      filesLoad: filesLoadOf(ids.length > 0, fileReads),
      outside: outsideOf(ids, files, filesKnown),
      missingFiles: notStoredOf(e),
      entry: e,
      export: undefined,
      fileOnly: false,
    })
  }

  const posterOfAnother = new Set<string>()
  for (const f of files.values())
    if (f.posterArtifactId !== undefined) posterOfAnother.add(f.posterArtifactId)
  // A file nobody delivered is a card only where it is certain to be nobody's: the files list is not scoped
  // to the caller, so "Mine" shows only the files of the caller's own deliveries, and while the deliveries
  // are not all known a delivery's own files would show up twice.
  const deliveriesKnown = histories.asked && !histories.pending && histories.errors.length === 0
  for (const f of scope === 'everyone' && deliveriesKnown ? files.values() : []) {
    if (claimed.has(f.id) || posterOfAnother.has(f.id)) continue
    // A companion (a clip's audio) is never a card of its own.
    if (f.kind === 'event-audio') continue
    items.push({
      id: `file:${f.id}`,
      type: 'file',
      kind: 'file',
      atMs: f.capturedAt,
      deviceId: f.deviceId ?? 0,
      title: f.title ?? f.ruleName ?? null,
      body: undefined,
      ruleId: f.ruleId,
      ruleName: f.ruleName,
      targetId: undefined,
      status: 'sent',
      error: undefined,
      files: [f],
      missingFileIds: [],
      filesUnknown: false,
      attached: [f],
      filesLoad: 'ready',
      outside: [],
      missingFiles: [],
      entry: undefined,
      export: undefined,
      fileOnly: true,
    })
  }

  for (const x of exportReads.asked ? answeredData([reads.exports]).flat() : []) {
    items.push({
      id: `export:${x.id}`,
      type: 'export',
      kind: 'export',
      atMs: x.fromMs,
      endMs: x.toMs,
      deviceId: x.deviceId,
      title: null,
      body: undefined,
      ruleId: undefined,
      ruleName: undefined,
      targetId: undefined,
      status: EXPORT_STATUS[x.state],
      error: x.error ?? undefined,
      files: [],
      missingFileIds: [],
      filesUnknown: false,
      attached: [],
      filesLoad: 'ready',
      outside: [],
      missingFiles: [],
      entry: undefined,
      export: x,
      fileOnly: false,
    })
  }
  items.sort(byNewest)

  const pending: ActivitySource[] = []
  if (histories.pending) pending.push('history')
  if (fileReads.pending) pending.push('files')
  if (exportReads.pending) pending.push('exports')
  const failures: ActivityFailure[] = [
    ...histories.errors.map((error) => ({ source: 'history' as const, error })),
    ...fileReads.errors.map((error) => ({ source: 'files' as const, error })),
    ...exportReads.errors.map((error) => ({ source: 'exports' as const, error })),
  ]
  return {
    items,
    pending,
    failed: failures,
    partial: cut || partial,
    empty: items.length === 0 && pending.length === 0 && failures.length === 0 && histories.asked,
  }
}

/** Room above the newest card on the axis. */
const TOP_MARGIN_MS = 60_000

/**
 * The instant at the top of the axis: just above the newest entry shown, never later than `now`. A quiet
 * household would otherwise open on empty rows with its newest card scrolled out of sight.
 */
export function activityTopMs(items: readonly { readonly atMs: number }[], now: number): number {
  const newest = items.reduce((max, i) => Math.max(max, i.atMs), 0)
  return newest > 0 ? Math.min(now, newest + TOP_MARGIN_MS) : now
}

// ── Day windows ───────────────────────────────────────────────────────────────

export interface ActivityDay {
  readonly fromMs: number
  /** Inclusive: the instant before the next day (or `now` for today). */
  readonly toMs: number
}

/** The local day `daysAgo` days before the one `now` falls in; today ends at `now`. */
export function activityDay(now: number, daysAgo: number): ActivityDay {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - daysAgo)
  const next = new Date(start)
  next.setDate(next.getDate() + 1)
  return { fromMs: start.getTime(), toMs: Math.min(next.getTime() - 1, now) }
}

/** The whole local day that starts at `dayStartMs`: `[start, next local midnight)`, the end inclusive as `start + 24 h - 1` (a DST day is 23 or 25 h). */
export function activityDayAt(dayStartMs: number): ActivityDay {
  const next = new Date(dayStartMs)
  next.setDate(next.getDate() + 1)
  return { fromMs: dayStartMs, toMs: next.getTime() - 1 }
}

// ── The readers: one day, one source, paged, with the answer or the failure ───

/** Pages one day of history may take before the read says it is partial. */
export const ACTIVITY_MAX_PAGES = 10
/** `nc.listArtifacts` takes at most this many rows a page. */
export const ACTIVITY_FILES_PAGE = 200

export type ActionCall = (input: Readonly<Record<string, unknown>>) => Promise<unknown>

const HistoryPageSchema = z.object({
  entries: z.array(z.custom<NcHistoryEntry>((v) => typeof v === 'object' && v !== null)),
  truncated: z.boolean().optional(),
  resumeUntil: z.number().optional(),
})

/**
 * One day of `nc.listHistory`: the day is the `since`/`until` window, the pages follow the hub's cursor
 * until a short page (or the page bound, said as `cut`). `parse` validates each answer with the app's own
 * schema; a failure of any page fails the read.
 */
export async function readHistoryDay(
  call: ActionCall,
  parse: (raw: unknown) => z.infer<typeof HistoryPageSchema>,
  day: ActivityDay,
  allUsers: boolean,
): Promise<ActivityRead<ActivityDayRead>> {
  try {
    let held: readonly NcHistoryEntry[] | undefined
    let resume: number | undefined
    let cut = false
    for (let page = 0; page < ACTIVITY_MAX_PAGES; page++) {
      const cursor =
        held === undefined
          ? undefined
          : resume !== undefined
            ? { until: resume }
            : nextHistoryCursor(held)
      const answer = parse(
        await call({
          limit: HISTORY_PAGE_SIZE,
          since: day.fromMs,
          until: day.toMs,
          ...(allUsers ? { allUsers: true } : {}),
          ...(cursor ?? {}),
        }),
      )
      const next = applyHistoryPage(held, answer)
      held = next.entries
      resume = next.resumeUntil
      cut = next.cut
      if (!next.more) return answered({ entries: held, cut })
    }
    return answered({ entries: held ?? [], cut: true })
  } catch (err) {
    return failed(errorText(err))
  }
}

/**
 * One whole day for the Timeline's `loadDay`: the CALLER's own deliveries and the files of the day, joined.
 * Never `allUsers`: the hub scopes `nc.listHistory` to the caller's targets, and this read cannot ask for more.
 * A source that failed throws (the Timeline reports it through `onLoadDayError` and does not retry), so a day
 * is never drawn empty because a read failed.
 */
export async function loadActivityDay(
  calls: { readonly history: ActionCall; readonly files: ActionCall },
  parse: {
    readonly history: (raw: unknown) => z.infer<typeof HistoryPageSchema>
    readonly files: (raw: unknown) => z.infer<typeof NcActivityFilesAnswerSchema>
  },
  dayStartMs: number,
): Promise<readonly ActivityItem[]> {
  const day = activityDayAt(dayStartMs)
  const [history, files] = await Promise.all([
    readHistoryDay(calls.history, parse.history, day, false),
    readFilesDay(calls.files, parse.files, day),
  ])
  const reads: ActivityReads = { history: [history], files: [files], exports: READ_OFF }
  // No per-id read here: a row whose file is outside the day's window stays neutral, and only the entry the
  // person opens confirms its files (`withChecks`).
  const view = joinActivity(reads, 'mine')
  const bad = view.failed[0]
  if (bad !== undefined) throw new Error(`${bad.source}: ${bad.error}`)
  return view.items
}

/** One per-id read: found, absent, or failed (never thrown). */
export async function confirmArtifact(
  call: ActionCall,
  artifactId: string,
): Promise<ArtifactCheck> {
  try {
    const answer = NcActivityArtifactAnswerSchema.parse(await call({ artifactId }))
    return answer.artifact === null
      ? { state: 'absent' }
      : { state: 'found', file: answer.artifact }
  } catch {
    return { state: 'failed' }
  }
}

/** One day of `nc.listArtifacts` over capture time, every kind (posters included), paged. */
export async function readFilesDay(
  call: ActionCall,
  parse: (raw: unknown) => z.infer<typeof NcActivityFilesAnswerSchema>,
  day: ActivityDay,
): Promise<ActivityRead<ActivityFilesRead>> {
  try {
    const files: ActivityFile[] = []
    for (let page = 0; page < ACTIVITY_MAX_PAGES; page++) {
      const answer = parse(
        await call({
          kinds: ACTIVITY_FILE_KINDS,
          fromMs: day.fromMs,
          toMs: day.toMs,
          limit: ACTIVITY_FILES_PAGE,
          offset: files.length,
        }),
      )
      files.push(...answer.artifacts)
      if (!answer.hasMore) return answered({ files, partial: false })
    }
    return answered({ files, partial: true })
  } catch (err) {
    return failed(errorText(err))
  }
}

// ── Filters ───────────────────────────────────────────────────────────────────

export interface ActivityFilterState {
  readonly search: string
  readonly kinds: readonly string[]
  readonly ruleIds: readonly string[]
  readonly targetIds: readonly string[]
  readonly deviceIds: readonly string[]
  readonly statuses: readonly string[]
}

export const NO_ACTIVITY_FILTERS: ActivityFilterState = {
  search: '',
  kinds: [],
  ruleIds: [],
  targetIds: [],
  deviceIds: [],
  statuses: [],
}

export function activityFiltersActive(f: ActivityFilterState): boolean {
  return (
    f.search.trim() !== '' ||
    f.kinds.length +
      f.ruleIds.length +
      f.targetIds.length +
      f.deviceIds.length +
      f.statuses.length >
      0
  )
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function within(chosen: readonly string[], value: string | undefined): boolean {
  return chosen.length === 0 || (value !== undefined && chosen.includes(value))
}

/** Every chip narrows (AND); the values of one chip widen (OR). A file or an export has no target, so a Sent to chip hides it. */
export function applyActivityFilters(
  items: readonly ActivityItem[],
  f: ActivityFilterState,
  /** Further words the search matches (the target's name, which the item holds only as an id). */
  extraText: (item: ActivityItem) => readonly string[] = () => [],
): readonly ActivityItem[] {
  const query = fold(f.search.trim())
  return items.filter((i) => {
    if (!within(f.kinds, i.kind)) return false
    if (!within(f.ruleIds, i.ruleId)) return false
    if (!within(f.targetIds, i.targetId)) return false
    if (!within(f.deviceIds, String(i.deviceId))) return false
    if (!within(f.statuses, i.status)) return false
    if (query === '') return true
    const hay = [
      i.title,
      i.body,
      i.ruleName,
      i.error,
      ...i.files.map((x) => x.title),
      ...extraText(i),
    ]
      .filter((x): x is string => x !== undefined && x !== null)
      .join('\n')
    return fold(hay).includes(query)
  })
}

// ── The Timeline's item ───────────────────────────────────────────────────────

/** The shape the kit's `Timeline` takes; the picture is drawn by `renderThumb`, so no thumbnail address. */
export interface ActivityTimelineItem {
  readonly id: string
  readonly atMs: number
  readonly endMs?: number
  readonly kind: string
  readonly deviceId: number
  readonly caption: string | null
  readonly thumbnail: null
  readonly members: readonly never[]
}

export function toTimelineItem(item: ActivityItem, caption: string | null): ActivityTimelineItem {
  return {
    id: item.id,
    atMs: item.atMs,
    ...(item.endMs === undefined ? {} : { endMs: item.endMs }),
    kind: item.kind,
    deviceId: item.deviceId,
    caption,
    thumbnail: null,
    members: [],
  }
}

/** A card with no file: the bell. Red when the dispatch failed. */
export function isBell(item: ActivityItem): boolean {
  return item.type === 'delivery' && item.files.length === 0
}

// ── A file as the card and the viewer need it ─────────────────────────────────

/** The still a card draws for a file: its own bytes for a picture or a gif, the poster of a video, else none. */
export function fileThumbPath(file: ActivityFile): string | null {
  if (file.mediaType === 'image' || file.mediaType === 'gif') return file.downloadPath
  if (file.mediaType === 'video' && file.posterArtifactId !== undefined) {
    return siblingArtifactPath(file.downloadPath, file.posterArtifactId)
  }
  return null
}

const MIME_EXTENSION: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
}

/** The cache and share name of a file: its id and the extension its mime says. */
export function fileNameOf(file: ActivityFile): string {
  const ext =
    MIME_EXTENSION[file.mime] ?? file.mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') ?? 'bin'
  return `${file.id}.${ext === '' ? 'bin' : ext}`
}
