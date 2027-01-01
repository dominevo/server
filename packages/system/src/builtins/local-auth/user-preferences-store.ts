/**
 * Per-user account preferences (D894): one row per `(userId, namespace)`.
 *
 * Every method takes the OWNER's id as its first argument and touches only
 * that user's rows; the hub router stamps it from the principal, and nothing
 * here accepts a second user id.
 *
 * The poll (`changedSince`) is answered from an in-memory mirror of each
 * user's `namespace → revision`, loaded once on first touch. This store is the
 * kind's only writer (one in-process instance in `local-auth`), so the mirror
 * cannot fall behind the rows; a poll that finds nothing changed reads no row.
 * Writes of one user are serialized, so a read-modify-write never interleaves.
 */
import {
  addonPreferencesNamespace,
  isAddonPreferencesNamespace,
  jsonOverBytes,
  PREFERENCES_MAX_NAMESPACES,
  PREFERENCES_MAX_VALUE_BYTES,
  type PreferenceRow,
  type PreferenceValue,
  type PreferencesChangedSinceOutput,
  type PreferencesPutInput,
  type PreferencesPutOutput,
  type RecordKindHandle,
  type RecordRow,
} from '@dominevo/types'
import { type PreferenceViolationReason, preferenceViolationOf } from './preference-validators.js'
import { type UserPreferenceBody, userPreferenceRecordId } from './preferences-record-kinds.js'

export type PreferencesLimitReason =
  | 'value-too-large'
  | 'too-many-namespaces'
  | 'reserved-namespace'
  | PreferenceViolationReason

/** A write the limits refuse; nothing was stored. */
export class PreferencesLimitError extends Error {
  constructor(
    readonly reason: PreferencesLimitReason,
    message: string,
  ) {
    super(message)
    this.name = 'PreferencesLimitError'
  }
}

/**
 * The limit refusal behind `error`, or `null`. By name and field, not
 * `instanceof`: the store and its caller may load different copies of this
 * module.
 */
export function preferencesLimitReasonOf(error: unknown): PreferencesLimitReason | null {
  if (!(error instanceof Error) || error.name !== 'PreferencesLimitError') return null
  const reason: unknown = Reflect.get(error, 'reason')
  return reason === 'value-too-large' ||
    reason === 'too-many-namespaces' ||
    reason === 'reserved-namespace' ||
    reason === 'invalid-widget-design' ||
    reason === 'widget-design-bounds'
    ? reason
    : null
}

/** What one person holds for one addon (D1350). `revision` is `0` while there is no row. */
export interface AddonPreferenceValues {
  readonly revision: number
  readonly values: PreferenceValue
}

/** One write of a person's values for an addon. */
export interface AddonPreferenceWrite {
  /** The revision the edit was based on; another one answers `conflict`. Absent: last write wins. */
  readonly baseRevision?: number
  readonly deviceId?: string
  /** The next values from the stored ones. Pure: it runs inside the person's write queue. */
  readonly apply: (current: PreferenceValue) => PreferenceValue
}

/** `conflict`: nothing was written, and the values are the ones held now. */
export interface AddonPreferenceWriteResult extends AddonPreferenceValues {
  readonly status: 'saved' | 'conflict'
}

function reservedRefusal(namespace: string): PreferencesLimitError {
  return new PreferencesLimitError(
    'reserved-namespace',
    `preferences: ${namespace} is written by the hub from an addon's settings schema, not by a client`,
  )
}

function addonNamespaceOf(addonId: string): string {
  const namespace = addonPreferencesNamespace(addonId)
  if (namespace === null) {
    throw new Error(`preferences: addon id "${addonId}" cannot name a preferences namespace`)
  }
  return namespace
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export interface UserPreferencesStoreOptions {
  readonly now?: () => number
}

/** The page size of a per-user scan; one page covers a user within the limit. */
const USER_SCAN_PAGE = PREFERENCES_MAX_NAMESPACES + 8

/** The page size of the boot orphan sweep over every user's rows. */
const ORPHAN_SCAN_PAGE = 500

function toRow(body: UserPreferenceBody): PreferenceRow {
  return {
    namespace: body.namespace,
    value: body.value,
    revision: body.revision,
    updatedAt: body.updatedAt,
    updatedByDevice: body.updatedByDevice,
  }
}

function byNamespace(a: PreferenceRow, b: PreferenceRow): number {
  return a.namespace < b.namespace ? -1 : a.namespace > b.namespace ? 1 : 0
}

export class UserPreferencesStore {
  private readonly now: () => number
  /** `userId → namespace → revision`; absent until the user is first touched. */
  private readonly mirrors = new Map<string, Map<string, number>>()
  private readonly locks = new Map<string, Promise<unknown>>()

  constructor(
    private readonly kind: RecordKindHandle<UserPreferenceBody>,
    options: UserPreferencesStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
  }

  /** The caller's rows; `namespaces` narrows them (unknown ones are simply absent). */
  async get(userId: string, namespaces?: readonly string[]): Promise<readonly PreferenceRow[]> {
    if (namespaces === undefined) {
      const rows = await this.scanUser(userId)
      return rows.map((r) => toRow(r.data)).toSorted(byNamespace)
    }
    const rows = await this.kind.getMany(
      [...new Set(namespaces)].map((ns) => userPreferenceRecordId(userId, ns)),
    )
    return rows
      .filter((r) => r.data.userId === userId)
      .map((r) => toRow(r.data))
      .toSorted(byNamespace)
  }

  async put(userId: string, input: PreferencesPutInput): Promise<PreferencesPutOutput> {
    if (isAddonPreferencesNamespace(input.namespace)) throw reservedRefusal(input.namespace)
    // Weighed before it is written.
    if (jsonOverBytes(input.value, PREFERENCES_MAX_VALUE_BYTES)) {
      throw new PreferencesLimitError(
        'value-too-large',
        `preferences: ${input.namespace} is over the limit of ${PREFERENCES_MAX_VALUE_BYTES} bytes`,
      )
    }
    const bytes = Buffer.byteLength(JSON.stringify(input.value), 'utf8')
    if (bytes > PREFERENCES_MAX_VALUE_BYTES) {
      throw new PreferencesLimitError(
        'value-too-large',
        `preferences: ${input.namespace} is ${bytes} bytes, the limit is ${PREFERENCES_MAX_VALUE_BYTES}`,
      )
    }
    const violation = preferenceViolationOf(input.namespace, input.value)
    if (violation !== null) throw new PreferencesLimitError(violation.reason, violation.message)
    return this.serialized(userId, async () => {
      const mirror = await this.mirrorOf(userId)
      const id = userPreferenceRecordId(userId, input.namespace)
      const existing = await this.kind.get(id)
      const currentRevision = existing?.data.revision ?? 0
      if (input.baseRevision !== undefined && input.baseRevision !== currentRevision) {
        return { status: 'conflict', current: existing === null ? null : toRow(existing.data) }
      }
      if (existing === null && this.clientNamespaces(mirror) >= PREFERENCES_MAX_NAMESPACES) {
        throw new PreferencesLimitError(
          'too-many-namespaces',
          `preferences: a user holds at most ${PREFERENCES_MAX_NAMESPACES} namespaces`,
        )
      }
      const body: UserPreferenceBody = {
        userId,
        namespace: input.namespace,
        value: input.value,
        revision: currentRevision + 1,
        updatedAt: this.now(),
        updatedByDevice: input.deviceId ?? null,
      }
      // `ifRev` 0 = "must not exist": the engine refuses a write that raced past the read.
      await this.kind.put({ id, data: body }, { ifRev: existing?.rev ?? 0 })
      mirror.set(input.namespace, body.revision)
      return { status: 'saved', row: toRow(body) }
    })
  }

  /** `false` when the namespace did not exist. */
  async delete(userId: string, namespace: string): Promise<boolean> {
    if (isAddonPreferencesNamespace(namespace)) throw reservedRefusal(namespace)
    return this.serialized(userId, async () => {
      const mirror = await this.mirrorOf(userId)
      const deleted = await this.kind.delete(userPreferenceRecordId(userId, namespace))
      mirror.delete(namespace)
      return deleted
    })
  }

  /** What `userId` holds for `addonId` (D1350): only what they chose. */
  async readAddonValues(userId: string, addonId: string): Promise<AddonPreferenceValues> {
    const row = await this.kind.get(userPreferenceRecordId(userId, addonNamespaceOf(addonId)))
    if (row === null || row.data.userId !== userId) return { revision: 0, values: {} }
    return { revision: row.data.revision, values: row.data.value }
  }

  /**
   * The hub's write of a person's values for an addon, the only writer of the reserved family.
   * The row is kept when the values become empty, so its revision never starts again under a
   * device that still holds an older one. A write that changes nothing stores nothing.
   */
  async writeAddonValues(
    userId: string,
    addonId: string,
    write: AddonPreferenceWrite,
  ): Promise<AddonPreferenceWriteResult> {
    const namespace = addonNamespaceOf(addonId)
    return this.serialized(userId, async () => {
      const mirror = await this.mirrorOf(userId)
      const id = userPreferenceRecordId(userId, namespace)
      const existing = await this.kind.get(id)
      const revision = existing?.data.revision ?? 0
      const current = existing?.data.value ?? {}
      if (write.baseRevision !== undefined && write.baseRevision !== revision) {
        return { status: 'conflict', revision, values: current }
      }
      const next = write.apply(current)
      if (sameJson(next, current)) return { status: 'saved', revision, values: current }
      if (jsonOverBytes(next, PREFERENCES_MAX_VALUE_BYTES)) {
        throw new PreferencesLimitError(
          'value-too-large',
          `preferences: ${namespace} is over the limit of ${PREFERENCES_MAX_VALUE_BYTES} bytes`,
        )
      }
      const body: UserPreferenceBody = {
        userId,
        namespace,
        value: next,
        revision: revision + 1,
        updatedAt: this.now(),
        updatedByDevice: write.deviceId ?? null,
      }
      await this.kind.put({ id, data: body }, { ifRev: existing?.rev ?? 0 })
      mirror.set(namespace, body.revision)
      return { status: 'saved', revision: body.revision, values: next }
    })
  }

  /**
   * What the client is missing: every row whose revision differs from the one
   * it holds (or that it does not list), and every listed namespace now gone.
   */
  async changedSince(
    userId: string,
    known: Readonly<Record<string, number>>,
  ): Promise<PreferencesChangedSinceOutput> {
    const mirror = await this.mirrorOf(userId)
    const changed: string[] = []
    for (const [namespace, revision] of mirror) {
      if (known[namespace] !== revision) changed.push(namespace)
    }
    const deleted = Object.keys(known)
      .filter((namespace) => !mirror.has(namespace))
      .toSorted()
    const rows = changed.length === 0 ? [] : await this.get(userId, changed)
    return { rows: [...rows], deleted }
  }

  /** Every row of `userId` goes (user delete). Returns how many. */
  async wipeUser(userId: string): Promise<number> {
    return this.serialized(userId, async () => {
      const rows = await this.scanUser(userId)
      const removed = rows.length === 0 ? 0 : await this.kind.deleteMany(rows.map((r) => r.id))
      this.mirrors.delete(userId)
      return removed
    })
  }

  /** Rows whose user is not in `liveUserIds` go (boot sweep). Returns how many. */
  async wipeOrphans(liveUserIds: ReadonlySet<string>): Promise<number> {
    const orphans = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        order: 'id',
        limit: ORPHAN_SCAN_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        if (!liveUserIds.has(row.data.userId)) orphans.add(row.data.userId)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    let removed = 0
    for (const userId of orphans) removed += await this.wipeUser(userId)
    return removed
  }

  /** The namespaces a client wrote: the reserved family is bounded by the installed addons, not by the limit. */
  private clientNamespaces(mirror: ReadonlyMap<string, number>): number {
    let count = 0
    for (const namespace of mirror.keys()) {
      if (!isAddonPreferencesNamespace(namespace)) count += 1
    }
    return count
  }

  private async mirrorOf(userId: string): Promise<Map<string, number>> {
    const cached = this.mirrors.get(userId)
    if (cached !== undefined) return cached
    const rows = await this.scanUser(userId)
    // A concurrent first touch may have filled it meanwhile; keep the first.
    const raced = this.mirrors.get(userId)
    if (raced !== undefined) return raced
    const mirror = new Map(rows.map((r) => [r.data.namespace, r.data.revision] as const))
    this.mirrors.set(userId, mirror)
    return mirror
  }

  private async scanUser(userId: string): Promise<readonly RecordRow<UserPreferenceBody>[]> {
    const out: RecordRow<UserPreferenceBody>[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        where: { userId },
        limit: USER_SCAN_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      out.push(...page.records)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  /** Run `task` after every earlier write of the same user has settled. */
  private serialized<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(userId) ?? Promise.resolve()
    const next = previous.then(task, task)
    const settled = next.catch(() => undefined)
    this.locks.set(userId, settled)
    void settled.then(() => {
      if (this.locks.get(userId) === settled) this.locks.delete(userId)
    })
    return next
  }
}
