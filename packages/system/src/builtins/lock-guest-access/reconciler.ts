/**
 * Guest PINs on a lock. Dominevo is the expiry authority: `reconcileAll` reads the persisted
 * grants and the clock and decides what each needs (`decideGrant`), at boot and every minute.
 * It never relies on a timer having fired, and running it twice changes nothing.
 *
 * The PIN is passed through `create` to the lock and is not held: not in a grant, not in a
 * log line, not in a result. Every change to a lock goes through `lock-credentials`.
 */
import {
  GuestGrantSchema,
  type Alert,
  type GuestAccessResult,
  type GuestGrant,
  type IScopedLogger,
  type LockCredentialsChangeResult,
  type LockOperation,
} from '@dominevo/types'
import { REVOKE_ALERT_AFTER_ATTEMPTS, backoffMs, decideGrant, type GuestAction } from './decide.js'

/** The `lock-credentials` calls this addon makes. A throw means the lock did not answer. */
export interface LockOps {
  createUser(input: {
    deviceId: number
    name: string
    enabled: boolean
  }): Promise<LockCredentialsChangeResult>
  setCredential(input: {
    deviceId: number
    userIndex: number
    pin: string
  }): Promise<LockCredentialsChangeResult>
  setUserEnabled(input: {
    deviceId: number
    userIndex: number
    enabled: boolean
  }): Promise<LockCredentialsChangeResult>
  clearCredential(input: {
    deviceId: number
    userIndex: number
  }): Promise<LockCredentialsChangeResult>
  deleteUser(input: { deviceId: number; userIndex: number }): Promise<LockCredentialsChangeResult>
  refreshUsers(input: { deviceId: number }): Promise<void>
}

export interface GuestGrantStore {
  /** The raw persisted value of a device's grants; anything unreadable is dealt with here. */
  load(deviceId: number): Promise<unknown>
  save(deviceId: number, grants: readonly GuestGrant[]): Promise<void>
  /** Every device that has persisted state of this addon. */
  listDeviceIds(): Promise<readonly number[]>
}

export interface GuestAlerts {
  raise(alert: Alert): Promise<void>
  clear(alertId: string): Promise<void>
}

export interface ReconcilerDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly newGrantId: () => string
  readonly store: GuestGrantStore
  readonly lock: LockOps
  readonly alerts: GuestAlerts
}

const ALERT_CATEGORY = 'lock-guest-access'
const UNLOCK_OPERATIONS: ReadonlySet<LockOperation['operation']> = new Set([
  'unlock',
  'unbolt',
  'unlatch',
])
/** Refusals no retry will cure. */
const PERMANENT_REFUSALS: ReadonlySet<string> = new Set(['unsupported', 'read-only'])
const STALE_REFUSALS: ReadonlySet<string> = new Set(['refresh-first', 'stale-table'])

type StepOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'retry'; readonly error: string }
  | { readonly kind: 'fatal'; readonly error: string }

const DONE: StepOutcome = { kind: 'done' }

/** Never a thrown message: it came from a lower layer, and a reason is all a reader needs. */
const UNREACHABLE = 'unreachable'

function revokeAlertId(grantId: string): string {
  return `lock-guest-revoke:${grantId}`
}

export class GuestAccessReconciler {
  /** Every mutation runs behind this chain, so a pass never overlaps a create or a revoke. */
  private tail: Promise<unknown> = Promise.resolve()
  private readonly startedAt: number
  private readonly lastUnlockAlert = new Map<number, number>()

  constructor(private readonly deps: ReconcilerDeps) {
    this.startedAt = deps.now()
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }

  // ── Public surface ────────────────────────────────────────────────

  create(input: {
    deviceId: number
    name: string
    pin: string
    startsAt: number
    endsAt: number
  }): Promise<GuestAccessResult> {
    return this.serialize(() => this.createNow(input))
  }

  async list(deviceId: number | undefined): Promise<GuestGrant[]> {
    const ids = deviceId === undefined ? await this.deps.store.listDeviceIds() : [deviceId]
    const out: GuestGrant[] = []
    for (const id of ids) out.push(...(await this.load(id)))
    return out
  }

  revoke(grantId: string): Promise<GuestAccessResult> {
    return this.serialize(async () => {
      for (const deviceId of await this.deps.store.listDeviceIds()) {
        const grants = await this.load(deviceId)
        const grant = grants.find((g) => g.grantId === grantId)
        if (grant === undefined) continue
        if (grant.state === 'revoked') return { ok: true, grant }
        const next = await this.revokeGrant(grant)
        await this.deps.store.save(
          deviceId,
          grants.map((g) => (g.grantId === grantId ? next : g)),
        )
        return { ok: true, grant: next }
      }
      return { ok: false, reason: 'grant-not-found', code: null }
    })
  }

  /** One pass over every grant of every device. */
  reconcileAll(): Promise<void> {
    return this.serialize(async () => {
      for (const deviceId of await this.deps.store.listDeviceIds())
        await this.passNow(deviceId, false)
    })
  }

  /** The lock is reachable again: a pending revoke is tried now, not when its backoff ends. */
  onDeviceOnline(deviceId: number): Promise<void> {
    return this.serialize(() => this.passNow(deviceId, true))
  }

  /** An unlock by a guest whose window is over is a security event. */
  onLockOperation(deviceId: number, op: LockOperation): Promise<void> {
    return this.serialize(async () => {
      const userRef = op.principal?.userRef ?? null
      if (userRef === null || !UNLOCK_OPERATIONS.has(op.operation)) return
      // A re-delivered slice after a restart is not a new unlock.
      if (op.at < this.startedAt) return
      if (this.lastUnlockAlert.get(deviceId) === op.at) return
      const grants = await this.load(deviceId)
      const mine = grants.filter((g) => String(g.userIndex) === userRef)
      const live = mine.some((g) => g.startsAt <= op.at && op.at < g.endsAt)
      const expired = mine.find((g) => op.at >= g.endsAt)
      if (live || expired === undefined) return
      this.lastUnlockAlert.set(deviceId, op.at)
      this.deps.logger.error('expired guest unlocked the lock', {
        tags: { deviceId },
        meta: { grantId: expired.grantId, grantState: expired.state, at: op.at },
      })
      await this.raise({
        id: `lock-guest-unlock:${deviceId}:${op.at}`,
        severity: 'critical',
        category: 'security',
        title: 'An expired guest unlocked a lock',
        message: `${expired.name} unlocked the lock after the guest access ended (${expired.state}).`,
        deviceId,
        grantId: expired.grantId,
      })
    })
  }

  // ── Create ────────────────────────────────────────────────────────

  private async createNow(input: {
    deviceId: number
    name: string
    pin: string
    startsAt: number
    endsAt: number
  }): Promise<GuestAccessResult> {
    const { deviceId } = input
    const tags = { deviceId }
    const now = this.deps.now()
    if (input.endsAt <= input.startsAt || input.endsAt <= now) {
      return { ok: false, reason: 'invalid-window', code: null }
    }
    // The PIN is written to a user that cannot open the lock yet.
    let created: LockCredentialsChangeResult
    try {
      created = await this.deps.lock.createUser({ deviceId, name: input.name, enabled: false })
    } catch {
      this.deps.logger.warn('guest access: the lock did not answer createUser', { tags })
      return { ok: false, reason: 'unreachable', code: null }
    }
    if (!created.ok) return { ok: false, reason: created.reason, code: created.code }

    const grant: GuestGrant = {
      grantId: this.deps.newGrantId(),
      deviceId,
      userIndex: created.userIndex,
      name: input.name,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      state: 'scheduled',
    }
    // Persisted before the PIN is written: a crash after this line leaves a grant the loop
    // ends, never a user nobody tracks.
    const grants = await this.load(deviceId)
    await this.deps.store.save(deviceId, [...grants, grant])

    const failure = await this.writePin(grant, input.pin)
    if (failure !== null) {
      await this.compensate(grant, grants)
      return failure
    }
    await this.passNow(deviceId, false)
    const after = (await this.load(deviceId)).find((g) => g.grantId === grant.grantId)
    return { ok: true, grant: after ?? grant }
  }

  private async writePin(
    grant: GuestGrant,
    pin: string,
  ): Promise<Extract<GuestAccessResult, { ok: false }> | null> {
    try {
      const res = await this.deps.lock.setCredential({
        deviceId: grant.deviceId,
        userIndex: grant.userIndex,
        pin,
      })
      return res.ok ? null : { ok: false, reason: res.reason, code: res.code }
    } catch {
      this.deps.logger.warn('guest access: the lock did not answer setCredential', {
        tags: { deviceId: grant.deviceId },
      })
      return { ok: false, reason: 'unreachable', code: null }
    }
  }

  /** Delete the half-made user; when that fails too the grant stays, for the loop to finish. */
  private async compensate(grant: GuestGrant, before: readonly GuestGrant[]): Promise<void> {
    const tags = { deviceId: grant.deviceId }
    const outcome = await this.step(grant, () =>
      this.deps.lock.deleteUser({ deviceId: grant.deviceId, userIndex: grant.userIndex }),
    )
    if (outcome.kind === 'done') {
      await this.deps.store.save(grant.deviceId, before)
      this.deps.logger.info('guest access: PIN write failed, the user was removed', { tags })
      return
    }
    const pending: GuestGrant = {
      ...grant,
      state: 'revoke-pending',
      revokeAttempts: 1,
      nextRevokeAt: this.deps.now() + backoffMs(1),
      lastError: outcome.error,
    }
    await this.deps.store.save(grant.deviceId, [...before, pending])
    this.deps.logger.warn('guest access: PIN write failed and the user could not be removed', {
      tags,
    })
  }

  // ── The pass ──────────────────────────────────────────────────────

  private async passNow(deviceId: number, reachable: boolean): Promise<void> {
    const grants = await this.load(deviceId)
    const now = this.deps.now()
    const next: GuestGrant[] = []
    let changed = false
    for (const grant of grants) {
      const forced = reachable && grant.state === 'revoke-pending'
      const action: GuestAction | null = forced ? { kind: 'revoke' } : decideGrant(grant, now)
      if (action === null) {
        next.push(grant)
        continue
      }
      const updated =
        action.kind === 'enable' ? await this.enableGrant(grant) : await this.revokeGrant(grant)
      changed = true
      next.push(updated)
    }
    if (changed) await this.deps.store.save(deviceId, next)
  }

  private async enableGrant(grant: GuestGrant): Promise<GuestGrant> {
    const tags = { deviceId: grant.deviceId }
    const outcome = await this.step(grant, () =>
      this.deps.lock.setUserEnabled({
        deviceId: grant.deviceId,
        userIndex: grant.userIndex,
        enabled: true,
      }),
    )
    if (outcome.kind === 'done') {
      this.deps.logger.info('guest access started', { tags, meta: { grantId: grant.grantId } })
      return { ...grant, state: 'active', lastError: undefined }
    }
    this.deps.logger.warn('guest access: could not enable the user, will retry', {
      tags,
      meta: { grantId: grant.grantId, error: outcome.error },
    })
    if (outcome.kind === 'fatal') {
      await this.raiseRevokeAlert(grant, outcome.error)
      return { ...grant, state: 'failed', lastError: outcome.error, revokeAlerted: true }
    }
    return { ...grant, lastError: outcome.error }
  }

  private async revokeGrant(grant: GuestGrant): Promise<GuestGrant> {
    const tags = { deviceId: grant.deviceId }
    const target = { deviceId: grant.deviceId, userIndex: grant.userIndex }
    const steps: ReadonlyArray<() => Promise<LockCredentialsChangeResult>> = [
      () => this.deps.lock.setUserEnabled({ ...target, enabled: false }),
      () => this.deps.lock.clearCredential(target),
      () => this.deps.lock.deleteUser(target),
    ]
    let outcome: StepOutcome = DONE
    for (const run of steps) {
      outcome = await this.step(grant, run)
      if (outcome.kind !== 'done') break
    }
    if (outcome.kind === 'done') {
      this.deps.logger.info('guest access revoked', { tags, meta: { grantId: grant.grantId } })
      if (grant.revokeAlerted === true) await this.clearAlert(grant)
      return {
        grantId: grant.grantId,
        deviceId: grant.deviceId,
        userIndex: grant.userIndex,
        name: grant.name,
        startsAt: grant.startsAt,
        endsAt: grant.endsAt,
        state: 'revoked',
      }
    }
    if (outcome.kind === 'fatal') {
      this.deps.logger.error('guest access: the lock refuses the revoke', {
        tags,
        meta: { grantId: grant.grantId, error: outcome.error },
      })
      await this.raiseRevokeAlert(grant, outcome.error)
      return { ...grant, state: 'failed', lastError: outcome.error, revokeAlerted: true }
    }
    const attempts = (grant.revokeAttempts ?? 0) + 1
    this.deps.logger.warn(`guest access: revoke attempt ${attempts} failed, will retry`, {
      tags,
      meta: { grantId: grant.grantId, error: outcome.error },
    })
    const pending: GuestGrant = {
      ...grant,
      state: 'revoke-pending',
      revokeAttempts: attempts,
      nextRevokeAt: this.deps.now() + backoffMs(attempts),
      lastError: outcome.error,
    }
    if (attempts >= REVOKE_ALERT_AFTER_ATTEMPTS && grant.revokeAlerted !== true) {
      await this.raiseRevokeAlert(grant, outcome.error)
      return { ...pending, revokeAlerted: true }
    }
    return pending
  }

  /**
   * One call to the lock. A stale table is refreshed once and the call repeated; a
   * `not-found` means the user is already gone, which is what was wanted.
   */
  private async step(
    grant: GuestGrant,
    run: () => Promise<LockCredentialsChangeResult>,
  ): Promise<StepOutcome> {
    try {
      let res = await run()
      if (!res.ok && STALE_REFUSALS.has(res.reason)) {
        await this.deps.lock.refreshUsers({ deviceId: grant.deviceId })
        res = await run()
      }
      if (res.ok || res.reason === 'not-found') return DONE
      const error = `refused: ${res.reason}`
      return PERMANENT_REFUSALS.has(res.reason)
        ? { kind: 'fatal', error }
        : { kind: 'retry', error }
    } catch {
      return { kind: 'retry', error: UNREACHABLE }
    }
  }

  // ── Store and alerts ──────────────────────────────────────────────

  private async load(deviceId: number): Promise<GuestGrant[]> {
    const raw = await this.deps.store.load(deviceId)
    if (!Array.isArray(raw)) return []
    const out: GuestGrant[] = []
    for (const item of raw) {
      const parsed = GuestGrantSchema.safeParse(item)
      if (parsed.success) out.push(parsed.data)
      else {
        this.deps.logger.error('guest access: an unreadable grant was skipped', {
          tags: { deviceId },
        })
      }
    }
    return out
  }

  private async raiseRevokeAlert(grant: GuestGrant, error: string): Promise<void> {
    await this.raise({
      id: revokeAlertId(grant.grantId),
      severity: 'error',
      category: ALERT_CATEGORY,
      title: 'A guest PIN could not be removed from a lock',
      message: `The guest access for ${grant.name} ended but the lock still holds its user (${error}). It keeps being retried.`,
      deviceId: grant.deviceId,
      grantId: grant.grantId,
    })
  }

  private async raise(spec: {
    id: string
    severity: Alert['severity']
    category: string
    title: string
    message: string
    deviceId: number
    grantId: string
  }): Promise<void> {
    const now = this.deps.now()
    try {
      await this.deps.alerts.raise({
        id: spec.id,
        category: spec.category,
        severity: spec.severity,
        title: spec.title,
        message: spec.message,
        status: 'active',
        read: false,
        createdAt: now,
        updatedAt: now,
        source: { type: 'device', id: String(spec.deviceId) },
        metadata: { deviceId: spec.deviceId, grantId: spec.grantId },
      })
    } catch {
      this.deps.logger.error('guest access: the alert could not be raised', {
        tags: { deviceId: spec.deviceId },
      })
    }
  }

  private async clearAlert(grant: GuestGrant): Promise<void> {
    try {
      await this.deps.alerts.clear(revokeAlertId(grant.grantId))
    } catch {
      this.deps.logger.error('guest access: the alert could not be cleared', {
        tags: { deviceId: grant.deviceId },
      })
    }
  }
}
