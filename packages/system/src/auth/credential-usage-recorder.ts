/**
 * Credential usage — when, from where and by what a credential was last used.
 *
 * Every verify path (a login session, a minted token, an OAuth account link)
 * calls {@link CredentialUsageRecorder.record} with the credential's id and
 * the request's address and client. The call is synchronous, in memory and
 * never throws: the hot path pays no database write.
 *
 * Two things leave the recorder, both bounded:
 *
 *  - the CREDENTIAL ROW: `lastUsedAt`, `lastUsedFrom`, `lastUsedClient` and
 *    `useCount` are written through the owner's sink at most every
 *    {@link PERSIST_EVERY_MS} per credential (the first use at once, so
 *    "never used" turns into a value quickly) and on shutdown ({@link flush}).
 *    A failed write is logged with the kind and id, keeps its count and is
 *    retried at the next window — telemetry, never a reason to fail a request.
 *  - the AUDIT trail: one `credential-used` row per credential per
 *    {@link AUDIT_WINDOW_MS} of activity, and one at once when the address or
 *    the client changes. The row carries the request count of the window it
 *    closes (`0` on a credential's first row).
 *
 * A WebSocket or subscription is verified once, when its connection opens, so
 * it counts as ONE use however long it stays up.
 *
 * The recorder is process-global ({@link getCredentialUsageRecorder}) like the
 * session-revocation bus: the verifiers live in the hub, the rows in
 * `local-auth` and in the hub's token store, and none may import another.
 */
export type CredentialKind = 'login-session' | 'credential-token' | 'oauth-session'

/** One verified request, as the recorder needs it. */
export interface CredentialUse {
  readonly kind: CredentialKind
  readonly credentialId: string
  readonly userId?: string
  /** The client address; absent when the verify path has no request (kept as last known). */
  readonly ip?: string
  /** A bounded client label (user agent); absent when unknown (kept as last known). */
  readonly client?: string
}

/** What a sink writes to the credential's row. `useCount` is a DELTA to add. */
export interface UsageStamp {
  readonly lastUsedAt: number
  readonly lastUsedFrom: string | null
  readonly lastUsedClient: string | null
  readonly useCount: number
}

export type UsageSink = (credentialId: string, stamp: UsageStamp) => Promise<void>

/** One `credential-used` audit row. */
export interface UsageAuditEvent {
  readonly kind: CredentialKind
  readonly credentialId: string
  readonly userId?: string
  readonly ip?: string
  readonly client?: string
  /** Requests of the window this row closes (0 on the first row). */
  readonly requests: number
}

export type UsageAuditSink = (event: UsageAuditEvent) => Promise<void>

export interface UsageLogger {
  error(message: string, options?: { meta?: Record<string, unknown> }): void
}

export interface CredentialUsageRecorderOptions {
  readonly now?: () => number
  readonly persistEveryMs?: number
  readonly auditWindowMs?: number
}

export const PERSIST_EVERY_MS = 60_000
export const AUDIT_WINDOW_MS: number = 5 * 60_000
/** Longest client label kept (a User-Agent can be huge). */
export const MAX_USAGE_CLIENT = 120
const MAX_ENTRIES = 4096

interface Entry {
  readonly kind: CredentialKind
  readonly credentialId: string
  userId: string | undefined
  lastAt: number
  ip: string | null
  client: string | null
  /** Uses not yet written to the row. */
  pending: number
  /** When a write was last tried (success or not); `null` = never. */
  lastAttemptAt: number | null
  persisting: boolean
  /** The audit window: when it opened, how many requests it holds. */
  windowStart: number | null
  windowRequests: number
  /** The address and client the last audit row named. */
  auditedIp: string | null
  auditedClient: string | null
}

function clip(value: string | undefined): string | null {
  if (value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.slice(0, MAX_USAGE_CLIENT)
}

export class CredentialUsageRecorder {
  private readonly entries = new Map<string, Entry>()
  private readonly sinks = new Map<CredentialKind, UsageSink>()
  private readonly inFlight = new Set<Promise<void>>()
  private auditSink: UsageAuditSink | null = null
  private logger: UsageLogger | null = null
  private readonly now: () => number
  private readonly persistEveryMs: number
  private readonly auditWindowMs: number

  constructor(options: CredentialUsageRecorderOptions = {}) {
    this.now = options.now ?? Date.now
    this.persistEveryMs = options.persistEveryMs ?? PERSIST_EVERY_MS
    this.auditWindowMs = options.auditWindowMs ?? AUDIT_WINDOW_MS
  }

  setLogger(logger: UsageLogger | null): void {
    this.logger = logger
  }

  /** The owner of `kind`'s rows registers how to write a stamp; returns the unbind. */
  bindSink(kind: CredentialKind, sink: UsageSink): () => void {
    this.sinks.set(kind, sink)
    return () => {
      if (this.sinks.get(kind) === sink) this.sinks.delete(kind)
    }
  }

  bindAudit(sink: UsageAuditSink): () => void {
    this.auditSink = sink
    return () => {
      if (this.auditSink === sink) this.auditSink = null
    }
  }

  /** Note one use. Synchronous, in memory, never throws. */
  record(use: CredentialUse): void {
    try {
      this.note(use)
    } catch (error: unknown) {
      this.logger?.error('credential usage not recorded', {
        meta: {
          kind: use.kind,
          credentialId: use.credentialId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  /** Write every pending stamp now (shutdown). Failures are logged, never thrown. */
  async flush(): Promise<void> {
    await Promise.allSettled([...this.inFlight])
    const writes: Promise<void>[] = []
    for (const entry of this.entries.values()) {
      if (entry.pending > 0 && !entry.persisting) writes.push(this.persist(entry))
    }
    await Promise.allSettled(writes)
  }

  private note(use: CredentialUse): void {
    const at = this.now()
    const key = `${use.kind}:${use.credentialId}`
    let entry = this.entries.get(key)
    if (entry === undefined) {
      this.evictIdle(at)
      entry = {
        kind: use.kind,
        credentialId: use.credentialId,
        userId: use.userId,
        lastAt: at,
        ip: null,
        client: null,
        pending: 0,
        lastAttemptAt: null,
        persisting: false,
        windowStart: null,
        windowRequests: 0,
        auditedIp: null,
        auditedClient: null,
      }
      this.entries.set(key, entry)
    }
    const ip = use.ip === undefined || use.ip === '' ? null : use.ip
    const client = clip(use.client)
    entry.lastAt = at
    entry.pending += 1
    if (use.userId !== undefined) entry.userId = use.userId
    if (ip !== null) entry.ip = ip
    if (client !== null) entry.client = client

    const changed =
      (ip !== null && entry.auditedIp !== null && ip !== entry.auditedIp) ||
      (client !== null && entry.auditedClient !== null && client !== entry.auditedClient)
    if (entry.windowStart === null || at - entry.windowStart >= this.auditWindowMs || changed) {
      const closed = entry.windowRequests
      entry.windowStart = at
      entry.windowRequests = 1
      entry.auditedIp = entry.ip
      entry.auditedClient = entry.client
      this.audit(entry, closed)
    } else {
      entry.windowRequests += 1
    }

    if (
      !entry.persisting &&
      (entry.lastAttemptAt === null || at - entry.lastAttemptAt >= this.persistEveryMs)
    ) {
      void this.persist(entry)
    }
  }

  private audit(entry: Entry, requests: number): void {
    const sink = this.auditSink
    if (sink === null) return
    const event: UsageAuditEvent = {
      kind: entry.kind,
      credentialId: entry.credentialId,
      requests,
      ...(entry.userId !== undefined ? { userId: entry.userId } : {}),
      ...(entry.ip !== null ? { ip: entry.ip } : {}),
      ...(entry.client !== null ? { client: entry.client } : {}),
    }
    sink(event).catch((error: unknown) => {
      this.logger?.error('credential usage audit row not written', {
        meta: {
          kind: entry.kind,
          credentialId: entry.credentialId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
    })
  }

  private persist(entry: Entry): Promise<void> {
    const sink = this.sinks.get(entry.kind)
    if (sink === undefined || entry.pending === 0) return Promise.resolve()
    const taken = entry.pending
    entry.persisting = true
    entry.lastAttemptAt = this.now()
    const stamp: UsageStamp = {
      lastUsedAt: entry.lastAt,
      lastUsedFrom: entry.ip,
      lastUsedClient: entry.client,
      useCount: taken,
    }
    const write = sink(entry.credentialId, stamp)
      .then(() => {
        entry.pending -= taken
      })
      .catch((error: unknown) => {
        this.logger?.error('credential usage not persisted — retried at the next window', {
          meta: {
            kind: entry.kind,
            credentialId: entry.credentialId,
            pending: entry.pending,
            error: error instanceof Error ? error.message : String(error),
          },
        })
      })
      .finally(() => {
        entry.persisting = false
        this.inFlight.delete(write)
      })
    this.inFlight.add(write)
    return write
  }

  private evictIdle(at: number): void {
    if (this.entries.size < MAX_ENTRIES) return
    for (const [key, entry] of this.entries) {
      if (entry.pending === 0 && !entry.persisting && at - entry.lastAt > this.auditWindowMs) {
        this.entries.delete(key)
      }
    }
  }
}

const RECORDER_KEY = Symbol.for('dominevo.credential-usage-recorder')

function isRecorder(value: unknown): value is CredentialUsageRecorder {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof Reflect.get(value, 'record') === 'function' &&
    typeof Reflect.get(value, 'flush') === 'function' &&
    typeof Reflect.get(value, 'bindSink') === 'function'
  )
}

/** The hub process's one recorder. */
export function getCredentialUsageRecorder(): CredentialUsageRecorder {
  const existing: unknown = Reflect.get(globalThis, RECORDER_KEY)
  if (isRecorder(existing)) return existing
  const created = new CredentialUsageRecorder()
  Reflect.set(globalThis, RECORDER_KEY, created)
  return created
}
