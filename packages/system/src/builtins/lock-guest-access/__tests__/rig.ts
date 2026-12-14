import type {
  Alert,
  IScopedLogger,
  LockCredentialsChangeResult,
  LockOperation,
} from '@dominevo/types'
import type { GuestGrant } from '@dominevo/types'
import { GuestAccessReconciler, type LockOps } from '../reconciler.js'

export const PIN = '482916'
export const MIN = 60_000
export const T0 = 1_800_000_000_000

export interface LogLine {
  readonly level: 'info' | 'warn' | 'error'
  readonly msg: string
  readonly tags: unknown
  readonly meta: unknown
}

/** A logger that keeps every line, so a spec can prove what was (not) written. */
export function recordingLogger(): IScopedLogger & { readonly lines: LogLine[] } {
  const lines: LogLine[] = []
  const at =
    (level: LogLine['level']): IScopedLogger['info'] =>
    (msg, extras) => {
      lines.push({ level, msg, tags: extras?.tags, meta: extras?.meta })
    }
  const self: IScopedLogger & { readonly lines: LogLine[] } = {
    lines,
    debug: () => undefined,
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => self,
    withTags: () => self,
  }
  return self
}

type Reply = LockCredentialsChangeResult | 'throw'

const OK = (userIndex: number): LockCredentialsChangeResult => ({ ok: true, userIndex })

/** A lock with a user table; every call is recorded and any one can be made to fail. */
export class FakeLock {
  readonly calls: string[] = []
  readonly users = new Map<number, { name: string; enabled: boolean; pin: string | null }>()
  reachable = true
  /** Replies queued per method, consumed first. */
  readonly queued = new Map<string, Reply[]>()
  nextSlot = 3
  refreshes = 0

  private next(method: string): Reply | null {
    return this.queued.get(method)?.shift() ?? null
  }

  private guard(method: string): LockCredentialsChangeResult | null {
    this.calls.push(method)
    const queued = this.next(method)
    if (queued === 'throw') throw new Error('lock did not answer')
    if (queued !== null) return queued
    if (!this.reachable) throw new Error('lock did not answer')
    return null
  }

  readonly ops: LockOps = {
    createUser: async ({ name, enabled }) => {
      const early = this.guard('createUser')
      if (early !== null) return early
      const slot = this.nextSlot++
      this.users.set(slot, { name, enabled, pin: null })
      return OK(slot)
    },
    setCredential: async ({ userIndex, pin }) => {
      const early = this.guard('setCredential')
      if (early !== null) return early
      const user = this.users.get(userIndex)
      if (user === undefined) return { ok: false, reason: 'not-found', code: null }
      user.pin = pin
      return OK(userIndex)
    },
    setUserEnabled: async ({ userIndex, enabled }) => {
      const early = this.guard('setUserEnabled')
      if (early !== null) return early
      const user = this.users.get(userIndex)
      if (user === undefined) return { ok: false, reason: 'not-found', code: null }
      user.enabled = enabled
      return OK(userIndex)
    },
    clearCredential: async ({ userIndex }) => {
      const early = this.guard('clearCredential')
      if (early !== null) return early
      const user = this.users.get(userIndex)
      if (user === undefined) return { ok: false, reason: 'not-found', code: null }
      user.pin = null
      return OK(userIndex)
    },
    deleteUser: async ({ userIndex }) => {
      const early = this.guard('deleteUser')
      if (early !== null) return early
      if (!this.users.delete(userIndex)) return { ok: false, reason: 'not-found', code: null }
      return OK(userIndex)
    },
    refreshUsers: async () => {
      this.refreshes += 1
    },
  }
}

export interface Rig {
  readonly reconciler: GuestAccessReconciler
  readonly lock: FakeLock
  readonly log: ReturnType<typeof recordingLogger>
  /** What is persisted, per device, exactly as the store holds it. */
  readonly stored: Map<number, unknown>
  readonly raised: Alert[]
  readonly cleared: string[]
  readonly failLoad: Set<number>
  readonly failSave: Set<number>
  /** Fail the next alert raise. */
  raiseFails: { count: number }
  clock: { now: number }
}

export function makeRig(): Rig {
  const lock = new FakeLock()
  const log = recordingLogger()
  const stored = new Map<number, unknown>()
  const raised: Alert[] = []
  const cleared: string[] = []
  const failLoad = new Set<number>()
  const failSave = new Set<number>()
  const raiseFails = { count: 0 }
  const clock = { now: T0 }
  let ids = 0
  const reconciler = new GuestAccessReconciler({
    logger: log,
    now: () => clock.now,
    newGrantId: () => `grant-${++ids}`,
    store: {
      load: async (deviceId) => {
        if (failLoad.has(deviceId)) throw new Error('store down')
        return stored.get(deviceId)
      },
      save: async (deviceId, grants) => {
        if (failSave.has(deviceId)) throw new Error('store down')
        // A real store round-trips through JSON: nothing but data survives.
        stored.set(deviceId, JSON.parse(JSON.stringify(grants)))
      },
      listDeviceIds: async () => [...stored.keys()],
    },
    lock: lock.ops,
    alerts: {
      raise: async (alert) => {
        if (raiseFails.count > 0) {
          raiseFails.count -= 1
          throw new Error('alerts down')
        }
        raised.push(alert)
      },
      clear: async (alertId) => {
        cleared.push(alertId)
      },
    },
  })
  return {
    reconciler,
    lock,
    log,
    stored,
    raised,
    cleared,
    failLoad,
    failSave,
    raiseFails,
    get clock() {
      return clock
    },
  }
}

export function grantsOf(rig: Rig, deviceId: number): GuestGrant[] {
  const raw = rig.stored.get(deviceId)
  return Array.isArray(raw) ? raw : []
}

export function unlockBy(userIndex: number | null, at: number): LockOperation {
  return {
    operation: 'unlock',
    at,
    principal: {
      kind: 'lock-user',
      userRef: userIndex === null ? null : String(userIndex),
      name: 'Guest',
      method: 'pin',
      source: 'keypad',
    },
  }
}
