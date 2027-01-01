/**
 * The hub's memory of the key of each package's author (planning#909, D1343). A key enters it only
 * from a build whose signature verifies under that key: the first one seen, or one an unbroken
 * handover walk reaches. Any other proven key waits for an administrator. Removing a package
 * forgets nothing.
 */
import { randomUUID } from 'node:crypto'
import {
  type AppAuthor,
  type AppAuthorKeyChange,
  type AppAuthorKeyDecision,
  type AppAuthorKeyRecord,
  AppAuthorKeyRecordSchema,
  type AppBuildVerifier,
  type AppInfo,
  type AppKnownKey,
  AUDIT_SYSTEM_ACTOR,
  type AuditRow,
  AuditRowSchema,
  type AuditSourcePage,
  type AuditSourceQuery,
  decideAppAuthorKey,
  pageAuditRows,
} from '@dominevo/types'
import { z } from 'zod'
import {
  type BuildQuestion,
  buildsByPackage,
  judgePackage,
  type PackageBuild,
  type PackageKeyVerdict,
  type RememberDecision,
} from './package-author-keys.js'

export const AUTHOR_KEYS_STORE_KEY = 'authorKeys'
export const AUTHOR_KEY_AUDIT_STORE_KEY = 'authorKeyAudit'
export const AUTHOR_KEY_AUDIT_SOURCE_ID = 'apps-aggregator'

/** A handful of rows over a hub's life; the oldest go first. */
export const AUTHOR_KEY_AUDIT_MAX_ROWS = 500

const MAX_REMEMBERED_ANSWERS = 256

const AuthorKeysSchema = z.record(z.string(), AppAuthorKeyRecordSchema)
type AuthorKeys = Readonly<Record<string, AppAuthorKeyRecord>>
const AuthorKeyAuditSchema = z.array(AuditRowSchema)

export interface AuthorKeyState {
  readonly keys: AuthorKeys
  readonly audit: readonly AuditRow[]
}

/** One key of the store, three-way: a read that failed is never an empty memory. */
export type AuthorKeyStoreRead =
  | { readonly kind: 'present'; readonly value: unknown }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable'; readonly reason: string }

export interface AuthorKeyLogger {
  info(message: string, context?: { readonly meta?: Readonly<Record<string, unknown>> }): void
  warn(message: string, context?: { readonly meta?: Readonly<Record<string, unknown>> }): void
  error(message: string, context?: { readonly meta?: Readonly<Record<string, unknown>> }): void
}

export interface AuthorKeyMemoryDeps {
  readonly logger: AuthorKeyLogger
  readonly verifier: AppBuildVerifier
  readonly read: (key: string) => Promise<AuthorKeyStoreRead>
  readonly write: (patch: Readonly<Record<string, unknown>>) => Promise<void>
  readonly now?: () => number
}

type AuditFacts = Pick<AuditRow, 'action' | 'outcome'> &
  Partial<Pick<AuditRow, 'reason' | 'detail'>> & {
    readonly packageName: string
    readonly actorUserId?: string
  }

/** Reasons that are an ordinary build and not worth a line: unsigned, ours, or not readable yet. */
const QUIET_SILENCE: ReadonlySet<string> = new Set([
  'no-signature',
  'no-public-key',
  'digest-missing',
])

const withoutAuthor = (info: AppInfo): AppInfo => {
  const { author: _author, authorUnavailable: _unavailable, ...rest } = info
  return rest
}

/** An own entry only: a package named `constructor` has no record until one is written. */
const recordOf = (keys: AuthorKeys, packageName: string): AppAuthorKeyRecord | undefined =>
  Object.hasOwn(keys, packageName) ? keys[packageName] : undefined

export class AuthorKeyMemory {
  /** What the store holds; `null` until one read answered. */
  private state: AuthorKeyState | null = null
  private tail: Promise<void> = Promise.resolve()
  /** The decision per build and known key: a list must not cost a signature check every time. */
  private readonly answers = new Map<string, AppAuthorKeyDecision>()
  private readonly logged = new Set<string>()

  constructor(private readonly deps: AuthorKeyMemoryDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** One change of the memory at a time: a check and the write after it are one step. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task)
    this.tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private logOnce(key: string, message: string, meta: Readonly<Record<string, unknown>>): void {
    if (this.logged.has(key)) return
    if (this.logged.size >= MAX_REMEMBERED_ANSWERS) this.logged.clear()
    this.logged.add(key)
    this.deps.logger.warn(message, { meta })
  }

  /** `null`: the store did not answer, or holds something that is not this memory. Never `{}`. */
  private async load(): Promise<AuthorKeyState | null> {
    if (this.state !== null) return this.state
    const [keys, audit] = await Promise.all([
      this.deps.read(AUTHOR_KEYS_STORE_KEY),
      this.deps.read(AUTHOR_KEY_AUDIT_STORE_KEY),
    ])
    if (keys.kind === 'unreadable') {
      this.logOnce('unreadable', 'author keys could not be read, no app carries an author', {
        reason: keys.reason,
      })
      return null
    }
    const parsedKeys = AuthorKeysSchema.safeParse(keys.kind === 'absent' ? {} : keys.value)
    if (!parsedKeys.success) {
      this.logOnce('not-a-memory', 'stored author keys are not readable, left untouched', {
        reason: parsedKeys.error.issues[0]?.message ?? 'invalid',
      })
      return null
    }
    if (audit.kind === 'unreadable') {
      this.logOnce('unreadable', 'author key audit could not be read, no app carries an author', {
        reason: audit.reason,
      })
      return null
    }
    const parsedAudit = AuthorKeyAuditSchema.safeParse(audit.kind === 'absent' ? [] : audit.value)
    if (!parsedAudit.success) {
      this.logOnce('not-an-audit', 'stored author key audit is not readable, left untouched', {
        reason: parsedAudit.error.issues[0]?.message ?? 'invalid',
      })
      return null
    }
    this.logged.delete('unreadable')
    this.state = { keys: parsedKeys.data, audit: parsedAudit.data }
    return this.state
  }

  /** For a reader that must not take "could not be read" for "nothing there". */
  private async loadOrThrow(): Promise<AuthorKeyState> {
    const state = await this.load()
    if (state === null) throw new Error('the author keys could not be read')
    return state
  }

  /** Durable first: the memory in this process never says more than the store does. */
  private async adopt(next: AuthorKeyState): Promise<boolean> {
    try {
      await this.deps.write({
        [AUTHOR_KEYS_STORE_KEY]: next.keys,
        [AUTHOR_KEY_AUDIT_STORE_KEY]: next.audit,
      })
    } catch (error) {
      this.deps.logger.error('author keys could not be stored, nothing changed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return false
    }
    this.state = next
    return true
  }

  private row(facts: AuditFacts): AuditRow {
    const { packageName, actorUserId, ...rest } = facts
    return {
      id: randomUUID(),
      at: this.now(),
      source: AUTHOR_KEY_AUDIT_SOURCE_ID,
      actorUserId: actorUserId ?? AUDIT_SYSTEM_ACTOR,
      subject: { kind: 'package', id: packageName },
      ...rest,
    }
  }

  private static withRow(state: AuthorKeyState, row: AuditRow): AuthorKeyState {
    return { keys: state.keys, audit: [row, ...state.audit].slice(0, AUTHOR_KEY_AUDIT_MAX_ROWS) }
  }

  private decide(question: BuildQuestion, known: AppKnownKey | null): AppAuthorKeyDecision {
    const key = JSON.stringify([known?.fingerprint ?? null, question])
    const before = this.answers.get(key)
    if (before !== undefined) return before
    const decision = decideAppAuthorKey({ ...question, known, verifier: this.deps.verifier })
    // A missing digest is not an answer: the file may be readable at the next list.
    if (decision.kind === 'silent' && decision.reason === 'digest-missing') return decision
    if (this.answers.size >= MAX_REMEMBERED_ANSWERS) this.answers.clear()
    this.answers.set(key, decision)
    return decision
  }

  private logSilent(question: BuildQuestion, known: AppKnownKey | null): void {
    const decision = this.decide(question, known)
    if (decision.kind !== 'silent' || QUIET_SILENCE.has(decision.reason)) return
    const { packageName, appId, version } = question.build
    const meta = { packageName, appId, version, reason: decision.reason }
    this.logOnce(
      JSON.stringify(meta),
      'app build says nothing about its author key: its signature proves none',
      meta,
    )
  }

  private remember(
    state: AuthorKeyState,
    packageName: string,
    { key, how, steps }: RememberDecision,
  ): AuthorKeyState {
    const { publicKey, fingerprint } = key
    const before = recordOf(state.keys, packageName)?.fingerprint
    const facts = {
      how,
      fingerprint,
      steps,
      ...(before === undefined ? {} : { before }),
    }
    this.deps.logger.info('author key remembered', { meta: { packageName, ...facts } })
    const row = this.row({
      packageName,
      action: 'author-key-remembered',
      outcome: 'ok',
      detail: facts,
    })
    const record = { packageName, publicKey, fingerprint, since: this.now(), how }
    const keys = { ...state.keys, [packageName]: record }
    return AuthorKeyMemory.withRow({ ...state, keys }, row)
  }

  /** Whether this pair has a row since the last time the package's accepted key was settled. */
  private static alreadyRecorded(
    audit: readonly AuditRow[],
    packageName: string,
    accepted: string,
    waiting: string,
  ): boolean {
    const rows = audit.filter((row) => row.subject?.id === packageName)
    const settled = rows.findIndex((row) => row.action !== 'author-key-waiting')
    return rows
      .slice(0, settled === -1 ? rows.length : settled)
      .some((row) => row.detail?.['accepted'] === accepted && row.detail['waiting'] === waiting)
  }

  /** The key that waits for a package, written and recorded only when it is news. */
  private hold(
    state: AuthorKeyState,
    packageName: string,
    { key, reason }: NonNullable<PackageKeyVerdict['waiting']>,
  ): AuthorKeyState {
    const known = recordOf(state.keys, packageName)
    const { publicKey, fingerprint } = key
    if (known === undefined || known.pending?.fingerprint === fingerprint) return state
    const pending = { publicKey, fingerprint, seenAt: this.now(), reason }
    const keys = { ...state.keys, [packageName]: { ...known, pending } }
    const next = { ...state, keys }
    if (AuthorKeyMemory.alreadyRecorded(state.audit, packageName, known.fingerprint, fingerprint)) {
      return next
    }
    const detail = { accepted: known.fingerprint, waiting: fingerprint }
    this.deps.logger.warn('author key changed, waiting for an administrator', {
      meta: { packageName, ...detail, reason },
    })
    const row = this.row({
      packageName,
      action: 'author-key-waiting',
      outcome: 'skipped',
      reason,
      detail,
    })
    return AuthorKeyMemory.withRow(next, row)
  }

  /** What the builds of one package change, and the fingerprint they show as waiting. */
  private takeIn(
    state: AuthorKeyState,
    packageName: string,
    builds: readonly PackageBuild[],
  ): { readonly state: AuthorKeyState; readonly waiting?: string } {
    const known = recordOf(state.keys, packageName) ?? null
    for (const { question } of builds) this.logSilent(question, known)
    const verdict = judgePackage(builds, known, (question, key) => this.decide(question, key))
    const remembered =
      verdict.remember === undefined ? state : this.remember(state, packageName, verdict.remember)
    if (verdict.waiting === undefined) return { state: remembered }
    return {
      state: this.hold(remembered, packageName, verdict.waiting),
      waiting: verdict.waiting.key.fingerprint,
    }
  }

  /**
   * Take what the builds prove, then stamp each listed app with the key accepted for its package.
   * `builds` are the apps of every caller, so that the answer does not depend on who asks. An
   * `author` an addon wrote itself is dropped. With an unreadable memory no app carries one, and
   * each says so (`authorUnavailable`).
   */
  stamp(
    listed: readonly AppInfo[],
    builds: readonly AppInfo[] = listed,
  ): Promise<readonly AppInfo[]> {
    return this.serial(async () => {
      const bare = listed.map(withoutAuthor)
      const loaded = await this.load()
      if (loaded === null) return bare.map((info) => ({ ...info, authorUnavailable: true }))
      let next = loaded
      const waiting = new Map<string, string>()
      const packages = buildsByPackage(builds, (info, reason) =>
        this.logOnce(
          `entry\0${info.addonId}\0${info.app.id}`,
          'app entry is malformed, its author key was not looked at',
          { addonId: info.addonId, appId: info.app.id, reason },
        ),
      )
      for (const [packageName, ofPackage] of packages) {
        const taken = this.takeIn(next, packageName, ofPackage)
        next = taken.state
        if (taken.waiting !== undefined) waiting.set(packageName, taken.waiting)
      }
      const state = next === loaded || (await this.adopt(next)) ? next : loaded
      return bare.map((info) => {
        const { packageName } = info
        const record = packageName === undefined ? undefined : recordOf(state.keys, packageName)
        if (record === undefined) return info
        const shown = waiting.get(record.packageName)
        const author: AppAuthor = {
          acceptedKey: record.publicKey,
          fingerprint: record.fingerprint,
          // Only a key `accept` takes is named.
          ...(shown === undefined || shown !== record.pending?.fingerprint
            ? {}
            : { pendingFingerprint: shown }),
        }
        return { ...info, author }
      })
    })
  }

  list(): Promise<readonly AppAuthorKeyRecord[]> {
    return this.serial(async () => Object.values((await this.loadOrThrow()).keys))
  }

  /** The waiting key becomes the accepted one, only when it is the key the administrator named. */
  accept(input: {
    readonly packageName: string
    readonly fingerprint: string
    readonly userId: string
  }): Promise<AppAuthorKeyChange> {
    return this.serial(async () => {
      const state = await this.load()
      if (state === null) return { ok: false, reason: 'not-stored' }
      const record = recordOf(state.keys, input.packageName)
      if (record === undefined) return { ok: false, reason: 'no-key-remembered' }
      if (record.pending === undefined) return { ok: false, reason: 'nothing-pending' }
      if (record.pending.fingerprint !== input.fingerprint) {
        return { ok: false, reason: 'another-key-pending' }
      }
      const { publicKey, fingerprint } = record.pending
      const accepted: AppAuthorKeyRecord = {
        packageName: input.packageName,
        publicKey,
        fingerprint,
        since: this.now(),
        how: 'administrator',
      }
      const row = this.row({
        packageName: input.packageName,
        actorUserId: input.userId,
        action: 'author-key-accepted',
        outcome: 'ok',
        detail: { before: record.fingerprint, fingerprint },
      })
      const keys = { ...state.keys, [input.packageName]: accepted }
      if (!(await this.adopt(AuthorKeyMemory.withRow({ ...state, keys }, row)))) {
        return { ok: false, reason: 'not-stored' }
      }
      this.deps.logger.info('author key accepted by an administrator', {
        meta: { packageName: input.packageName, before: record.fingerprint, fingerprint },
      })
      return { ok: true }
    })
  }

  forget(input: {
    readonly packageName: string
    readonly userId: string
  }): Promise<AppAuthorKeyChange> {
    return this.serial(async () => {
      const state = await this.load()
      if (state === null) return { ok: false, reason: 'not-stored' }
      const record = recordOf(state.keys, input.packageName)
      if (record === undefined) return { ok: false, reason: 'no-key-remembered' }
      const { [input.packageName]: _forgotten, ...keys } = state.keys
      const row = this.row({
        packageName: input.packageName,
        actorUserId: input.userId,
        action: 'author-key-forgotten',
        outcome: 'ok',
        detail: { fingerprint: record.fingerprint },
      })
      if (!(await this.adopt(AuthorKeyMemory.withRow({ ...state, keys }, row)))) {
        return { ok: false, reason: 'not-stored' }
      }
      this.deps.logger.info('author key forgotten by an administrator', {
        meta: { packageName: input.packageName, fingerprint: record.fingerprint },
      })
      return { ok: true }
    })
  }

  listAudit(query: AuditSourceQuery): Promise<AuditSourcePage> {
    return this.serial(async () => pageAuditRows((await this.loadOrThrow()).audit, query))
  }
}
