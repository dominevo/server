/**
 * Authenticated client-log ingest for the connected viewer app.
 *
 * The mobile/web viewer batches its in-app logs and POSTs them here; each entry
 * is forwarded to the hub logger so it lands in winston and the admin logs
 * query. Hosted on the stream-broker data-plane because it already serves
 * authenticated routes and ships via `dominevo deploy` (no core/hub restart).
 * Carries diagnostic strings only — no media, token gated by the hub.
 *
 * Bounded on every axis (`CLIENT_LOG_LIMITS`) and never silent: a batch that is
 * not ingested is answered with a status the viewer acts on and a `reason`
 * (413 too large, 429 too often, 400 malformed), and reported to `onRefusal`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CALLER_USERNAME_HEADER } from '@dominevo/types'
import { z } from 'zod'
import { createTokenBucket } from './client-log-rate-limit'

/** Every bound of the ingest. The viewer half honours the statuses they produce. */
export const CLIENT_LOG_LIMITS = {
  /** Whole request body; over it → 413 `body-too-large`. */
  maxBodyBytes: 512 * 1024,
  /** Entries in one batch; over it → 413 `too-many-entries`. */
  maxEntries: 500,
  /** Characters of one entry's `msg`; the rest is cut and a marker says how much. */
  maxMessageChars: 4000,
  /** Characters of one entry's `scope`; the rest is cut. */
  maxScopeChars: 64,
  /** Characters of the batch's `source`; the rest is cut. */
  maxSourceChars: 64,
  /** Serialized bytes of one entry's `data`; over it the data is replaced by a stub. */
  maxDataBytes: 8 * 1024,
  /** Batches one user may send at once; an empty bucket → 429 `rate-limited`. */
  rateBurst: 30,
  /** Time for one batch of that budget to come back (30 per minute sustained). */
  rateRefillMs: 2000,
  /** A refusal of one kind from one user is reported once per this window. */
  refusalLogWindowMs: 60_000,
} as const

const REFUSAL_LOG_MAX_KEYS = 1000
/** The rate-limit bucket of a request the gate attributed to no person. */
const NO_USER_KEY = '\u0000no-user'

const ClientLogLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])
export type ClientLogLevel = z.infer<typeof ClientLogLevelSchema>

/** One entry as the viewer sends it. Only `level` can make an entry invalid. */
const ClientLogEntrySchema = z.object({
  ts: z.number().catch(0),
  level: ClientLogLevelSchema,
  scope: z.string().catch('?'),
  msg: z.string().catch(''),
  data: z.unknown().optional(),
})
export type ClientLogEntry = z.infer<typeof ClientLogEntrySchema>

/** One short token: what a client may say about itself. Anything else is dropped, not trimmed into shape. */
const ClientToken = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\w.+:@/-]+$/)

/**
 * What the batch says about the app that shipped it, all optional so an old
 * viewer (which sends none of it) is still accepted. The USER is deliberately
 * not here: it comes from the hub's auth (`x-dominevo-user`), never the body.
 */
export const ClientLogContextSchema = z.object({
  platform: ClientToken.optional(),
  appVersion: ClientToken.optional(),
  /** A per-launch id the viewer mints once. */
  sessionId: ClientToken.optional(),
})

/** The body: `{ source?, client?, entries }`, or a bare array of entries. */
const ClientLogBatchSchema = z.union([
  z.array(z.unknown()),
  z.object({
    /** Free-form, as before: trimmed and cut at `maxSourceChars`. */
    source: z.string().optional().catch(undefined),
    client: z.unknown().optional(),
    entries: z.array(z.unknown()),
  }),
])

const EntryDeviceSchema = z.object({ deviceId: z.number() })

/** Who shipped a batch: the authenticated user (header) and the client's own account of itself. */
export interface ClientLogIdentity {
  readonly user: string | null
  readonly platform: string | null
  readonly appVersion: string | null
  readonly sessionId: string | null
}

/** The typed tags a viewer line carries. */
export interface ClientLogTags {
  readonly source: 'viewer'
  readonly user?: string
  readonly platform?: string
  readonly appVersion?: string
  readonly clientSessionId?: string
}

export type ClientLogRefusalReason =
  | 'method-not-allowed'
  | 'rate-limited'
  | 'body-too-large'
  | 'too-many-entries'
  | 'invalid-json'
  | 'invalid-batch'
  | 'empty-batch'
  | 'no-valid-entries'
  /** Part of an ACCEPTED batch (status 200): the entries that were not valid. */
  | 'invalid-entries'
  | 'ingest-failed'

/** Work the ingest dropped, as the addon logs it. */
export interface ClientLogRefusal {
  readonly reason: ClientLogRefusalReason
  /** The HTTP status the request was answered with. */
  readonly status: number
  readonly user: string | null
  /** Entries lost with this refusal; `null` when the body was never parsed. */
  readonly droppedEntries: number | null
  /** Same-kind refusals from this user that were not reported since the last report. */
  readonly suppressed: number
}

export interface ClientLogIngestOptions {
  /** Told about dropped work, at most once per reason and user per window. */
  readonly onRefusal?: (refusal: ClientLogRefusal) => void
  readonly now?: () => number
}

export type ClientLogEntriesHandler = (
  entries: readonly ClientLogEntry[],
  source: string,
  identity: ClientLogIdentity,
) => void

export type ClientLogRequestHandler = (req: IncomingMessage, res: ServerResponse) => void

interface RefusalWindow {
  readonly reportedAt: number
  readonly suppressed: number
}

/** The typed tags every viewer line carries; an unknown part is omitted, never a placeholder. */
export function clientLogTags(identity: ClientLogIdentity): ClientLogTags {
  return {
    source: 'viewer',
    ...(identity.user !== null ? { user: identity.user } : {}),
    ...(identity.platform !== null ? { platform: identity.platform } : {}),
    ...(identity.appVersion !== null ? { appVersion: identity.appVersion } : {}),
    ...(identity.sessionId !== null ? { clientSessionId: identity.sessionId } : {}),
  }
}

function headerUser(req: IncomingMessage): string | null {
  const raw = req.headers[CALLER_USERNAME_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  const parsed = z.string().min(1).max(384).safeParse(value)
  if (!parsed.success) return null
  // The hub percent-encodes it (a header carries no raw non-ASCII).
  try {
    return decodeURIComponent(parsed.data).slice(0, 128)
  } catch {
    return null
  }
}

/** Camera identity carried inside an entry's `data` (the embed stamps it via
 *  `setLogDeviceTag`). Lifted into `tags.deviceId` by the forwarder so client
 *  log lines resolve at CAMERA level in winston/the admin logs query. */
export function entryDeviceId(e: ClientLogEntry): number | undefined {
  const parsed = EntryDeviceSchema.safeParse(e.data)
  return parsed.success && Number.isFinite(parsed.data.deviceId) ? parsed.data.deviceId : undefined
}

function boundedMessage(msg: string): string {
  const max = CLIENT_LOG_LIMITS.maxMessageChars
  return msg.length <= max ? msg : `${msg.slice(0, max)}…[truncated ${msg.length - max} chars]`
}

/** `data` as given when it fits; else a stub that says so and keeps the camera id. */
function boundedData(entry: ClientLogEntry): unknown {
  if (entry.data === undefined) return undefined
  const bytes = Buffer.byteLength(JSON.stringify(entry.data) ?? '', 'utf8')
  if (bytes <= CLIENT_LOG_LIMITS.maxDataBytes) return entry.data
  const deviceId = entryDeviceId(entry)
  return {
    truncated: true,
    bytes,
    ...(deviceId !== undefined ? { deviceId } : {}),
  }
}

function boundedEntry(entry: ClientLogEntry): ClientLogEntry {
  const data = boundedData(entry)
  return {
    ts: entry.ts,
    level: entry.level,
    scope: entry.scope.slice(0, CLIENT_LOG_LIMITS.maxScopeChars),
    msg: boundedMessage(entry.msg),
    ...(data !== undefined ? { data } : {}),
  }
}

/** Build a POST handler that parses `{ source?, client?, entries: ClientLogEntry[] }`
 *  (or a bare entries array) and forwards the validated, bounded entries, with
 *  who shipped them, to `onEntries`. */
export function createClientLogIngest(
  onEntries: ClientLogEntriesHandler,
  options: ClientLogIngestOptions = {},
): ClientLogRequestHandler {
  const now = options.now ?? Date.now
  const bucket = createTokenBucket({
    capacity: CLIENT_LOG_LIMITS.rateBurst,
    refillMs: CLIENT_LOG_LIMITS.rateRefillMs,
    now,
  })
  const refusalWindows = new Map<string, RefusalWindow>()

  const report = (
    reason: ClientLogRefusalReason,
    status: number,
    user: string | null,
    droppedEntries: number | null,
  ): void => {
    const key = `${reason}\u0000${user ?? ''}`
    const at = now()
    const window = refusalWindows.get(key)
    if (window !== undefined && at - window.reportedAt < CLIENT_LOG_LIMITS.refusalLogWindowMs) {
      refusalWindows.set(key, {
        reportedAt: window.reportedAt,
        suppressed: window.suppressed + 1,
      })
      return
    }
    if (window === undefined && refusalWindows.size >= REFUSAL_LOG_MAX_KEYS) refusalWindows.clear()
    refusalWindows.set(key, { reportedAt: at, suppressed: 0 })
    options.onRefusal?.({
      reason,
      status,
      user,
      droppedEntries,
      suppressed: window?.suppressed ?? 0,
    })
  }

  return (req, res) => {
    const user = headerUser(req)
    let settled = false
    const chunks: Buffer[] = []
    let size = 0
    let answered = false
    let cutAfterAnswer = false
    const answer = (status: number, body: object, headers: Record<string, string> = {}): void => {
      if (settled) return
      settled = true
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
      res.end(JSON.stringify(body), () => {
        answered = true
        // Only once the answer went out: cutting the request earlier takes the
        // answer with it, and the viewer sees a transport error, not the 413.
        if (cutAfterAnswer) req.destroy()
      })
    }
    const refuse = (
      reason: ClientLogRefusalReason,
      status: number,
      droppedEntries: number | null,
      headers: Record<string, string> = {},
    ): void => {
      if (settled) return
      report(reason, status, user, droppedEntries)
      answer(status, { ok: false, reason }, headers)
    }
    /** An oversize body is never read to its end: answer, then cut the request. */
    const refuseOversize = (): void => {
      cutAfterAnswer = true
      chunks.length = 0
      req.removeListener('data', onData)
      if (answered) req.destroy()
      else refuse('body-too-large', 413, null)
    }
    // Every byte is counted, whatever the answer already was: a request that
    // was refused early (405, 429) is drained up to the cap, then cut.
    const onData = (c: Buffer): void => {
      size += c.length
      if (size > CLIENT_LOG_LIMITS.maxBodyBytes) {
        refuseOversize()
        return
      }
      if (!settled) chunks.push(c)
    }

    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > CLIENT_LOG_LIMITS.maxBodyBytes) {
      refuseOversize()
      return
    }
    req.on('data', onData)
    req.on('error', () => refuse('invalid-batch', 400, null))

    if (req.method !== 'POST') {
      refuse('method-not-allowed', 405, null)
      return
    }
    const verdict = bucket.take(user ?? NO_USER_KEY)
    if (!verdict.allowed) {
      refuse('rate-limited', 429, null, { 'retry-after': String(verdict.retryAfterSeconds) })
      return
    }

    req.on('end', () => {
      if (settled) return
      let parsed: unknown
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        refuse('invalid-json', 400, null)
        return
      }
      const batch = ClientLogBatchSchema.safeParse(parsed)
      if (!batch.success) {
        refuse('invalid-batch', 400, null)
        return
      }
      const rawEntries = Array.isArray(batch.data) ? batch.data : batch.data.entries
      if (rawEntries.length === 0) {
        refuse('empty-batch', 400, 0)
        return
      }
      if (rawEntries.length > CLIENT_LOG_LIMITS.maxEntries) {
        refuse('too-many-entries', 413, rawEntries.length)
        return
      }
      const entries = rawEntries.flatMap((raw) => {
        const entry = ClientLogEntrySchema.safeParse(raw)
        return entry.success ? [boundedEntry(entry.data)] : []
      })
      const rejected = rawEntries.length - entries.length
      if (entries.length === 0) {
        refuse('no-valid-entries', 400, rejected)
        return
      }
      const named = Array.isArray(batch.data) ? undefined : batch.data.source
      const source = named?.trim().slice(0, CLIENT_LOG_LIMITS.maxSourceChars) || 'app'
      const context = ClientLogContextSchema.safeParse(
        Array.isArray(batch.data) ? undefined : batch.data.client,
      )
      const identity: ClientLogIdentity = {
        user,
        platform: (context.success ? context.data.platform : undefined) ?? null,
        appVersion: (context.success ? context.data.appVersion : undefined) ?? null,
        sessionId: (context.success ? context.data.sessionId : undefined) ?? null,
      }
      try {
        onEntries(entries, source, identity)
      } catch {
        refuse('ingest-failed', 500, entries.length)
        return
      }
      if (rejected > 0) report('invalid-entries', 200, user, rejected)
      answer(200, { ok: true, ingested: entries.length, rejected })
    })
  }
}
