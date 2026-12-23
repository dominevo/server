/**
 * Alexa export sync engine.
 *
 * Replaces the fingerprint-diff / synced-account-latch machinery with four
 * explicit, verifiable push operations over a single persisted state map
 * (`exportedEndpoints`: deviceId → Alexa endpoint ids last sent). Each
 * operation pushes to ALL linked accounts and reports per-account failures;
 * `exportedEndpoints` is updated from the deterministically-built endpoint ids
 * so a later DeleteReport can always clean Alexa up — even after the device is
 * gone from the registry.
 */
import type { IScopedLogger } from '@dominevo/types'
import { endpointsSignature, signatureLoss, signatureWithout } from './endpoint-signature.js'
import type { AlexaEndpoint } from './endpoints/types.js'
import { withholdInvalidEndpoints } from './endpoints/validate-endpoint.js'
import type { ExposedDeviceEntry, LinkedAccount } from './types.js'

export interface SyncEngineDeps {
  readonly logger: IScopedLogger
  readonly listExposed: () => readonly ExposedDeviceEntry[]
  readonly listLinkedAccounts: () => readonly LinkedAccount[]
  /** False when no LWA creds / no usable token — engine no-ops gracefully. */
  readonly hasProactiveCredentials: () => boolean
  /** Build the Alexa endpoints for one device (single path, no degraded gate). */
  readonly buildEndpoints: (deviceId: number) => Promise<readonly AlexaEndpoint[]>
  /**
   * The endpoints ONE linked account may be sent, shaped to what its hub user
   * may drive (S1, D767). `null` when that user's grants cannot be read right
   * now — the account is then skipped, never sent the unfiltered set.
   */
  readonly filterForAccount: (
    userId: string,
    endpoints: readonly AlexaEndpoint[],
  ) => Promise<readonly AlexaEndpoint[] | null>
  /** POST an AddOrUpdateReport to one account. Returns true on gateway 2xx. */
  readonly postAddOrUpdate: (
    userId: string,
    endpoints: readonly AlexaEndpoint[],
  ) => Promise<boolean>
  /**
   * Endpoints just accepted for an account. The addon reports their initial
   * `Alexa.EndpointHealth` connectivity from here (D770): Alexa must never hold
   * an endpoint of unknown health.
   */
  readonly afterPush: (userId: string, endpoints: readonly AlexaEndpoint[]) => void
  /**
   * Whether an endpoint id the device no longer builds may be DELETED from
   * Alexa on a push. True only for endpoints whose presence is decided by a
   * setting or a read that never flips on a transient failure (the detection
   * sensors).
   */
  readonly mayRetire: (endpointId: string) => boolean
  /**
   * True only when a read of the device ANSWERED with a declared type other
   * than camera. A failed read, a missing device and a type nobody declares
   * are all `false`: unknown is never read as "not a camera".
   */
  readonly deviceIsNotACamera: (deviceId: number) => Promise<boolean>
  /** POST a DeleteReport to one account. Returns true on gateway 2xx. */
  readonly postDelete: (userId: string, endpointIds: readonly string[]) => Promise<boolean>
  readonly getExportedEndpoints: () => Readonly<Record<number, readonly string[]>>
  readonly setExportedEndpoints: (
    next: Readonly<Record<number, readonly string[]>>,
  ) => Promise<void>
  /** deviceId → the endpoint SHAPE we last pushed (see `endpoint-signature.ts`).
   *  The reconcile's only discriminator: Alexa's cloud copy is refreshed by
   *  nothing but our own AddOrUpdateReport, so this is what tells us whether
   *  Amazon still believes the pre-binding shape. */
  readonly getExportedSignatures: () => Readonly<Record<number, string>>
  readonly setExportedSignatures: (next: Readonly<Record<number, string>>) => Promise<void>
  /** How long a shape that LOSES endpoints / interfaces / categories waits
   *  before a second build confirms it (default {@link SHRINK_CONFIRM_DELAY_MS}). */
  readonly shrinkConfirmDelayMs?: number
}

export interface PushResult {
  readonly deviceCount: number
  readonly endpointCount: number
  readonly accountCount: number
  /** `${userId}:${deviceId}` tuples whose AddOrUpdate post failed. */
  readonly failures: readonly string[]
}

/** Outcome of the operator's Re-sync: the forced push plus the cleanup of
 *  devices that are tracked but no longer exposed. Object-literal type so it
 *  satisfies the action handler's `Record<string, unknown>` contract. */
export type ResyncResult = {
  readonly deviceCount: number
  readonly endpointCount: number
  readonly accountCount: number
  /** Endpoint ids of unexposed devices every account accepted a delete for. */
  readonly removedEndpointCount: number
  /** Endpoint ids of unexposed devices still tracked, because a delete failed
   *  or there is no account to send it to. The next Re-sync retries them. */
  readonly retainedEndpointCount: number
  /** Gateway posts that failed (pushes and deletes). */
  readonly failedCount: number
}

export interface RemoveResult {
  readonly deviceId: number
  readonly endpointCount: number
  readonly accountCount: number
  readonly failures: readonly string[]
}

function declaresObjectDetection(endpoint: AlexaEndpoint): boolean {
  return endpoint.capabilities.some(
    (c) => c.interface === 'Alexa.SmartVision.ObjectDetectionSensor',
  )
}

/** Outcome of a single-device drift reconcile. */
export interface ReconcileResult {
  readonly deviceId: number
  /** True when the built shape disagreed with the last pushed signature and an
   *  AddOrUpdateReport went out. */
  readonly pushed: boolean
}

/** Outcome of a full reconcile pass over the exposed set. */
export interface ReconcileAllResult {
  readonly checkedDeviceIds: readonly number[]
  readonly pushedDeviceIds: readonly number[]
}

/**
 * Devices reconciled at once in {@link SyncEngine.reconcileAllExposed}. Each
 * lane's device build is a handful of cross-process tRPC calls — latency, not
 * CPU — so four lanes hide most of it without turning a boot-time cap
 * registration burst into a second stampede.
 */
const RECONCILE_ALL_CONCURRENCY = 4

/**
 * A rebuilt shape that drops something Alexa already holds is pushed only when
 * a second build, this long after the first, still drops it. At boot the
 * child / binding reads answer partially; pushing that shrunk shape made the
 * cloud forget the children and re-announce them as new devices (live hub,
 * 2026-11-23, D49).
 */
export const SHRINK_CONFIRM_DELAY_MS = 90_000

/** Automatic rounds of camera-endpoint deletes spent on a device whose
 *  accounts do not all accept (`confirmAndDeleteCamera`). A Re-sync and an
 *  account whose pushes resume give the rounds back. */
const CAMERA_DELETE_ROUNDS = 3

/** The least time between two automatic rounds: three quick reconciles would
 *  spend them all inside one outage of the account. */
export const CAMERA_DELETE_ROUND_SPACING_MS = 15 * 60_000

interface CameraRetireState {
  /** When a read first said the device is not a camera. */
  readonly since: number
  /** Accounts that accepted the DeleteReport. */
  readonly accepted: readonly string[]
  readonly rounds: number
  /** When the last round ran; 0 before the first and after a reset. */
  readonly lastRoundAt: number
}

/** What one pass did about a camera endpoint that must go. */
interface CameraDeleteOutcome {
  /** Every account accepted the delete: the id may be forgotten. */
  readonly delivered: boolean
  /** Accounts that refused the delete in a round run by THIS pass. */
  readonly refusedBy: readonly string[]
}

const NOTHING_DELIVERED: CameraDeleteOutcome = { delivered: false, refusedBy: [] }

export class SyncEngine {
  /**
   * Serializes the `recordEndpoints` read-modify-write. The build/push half of
   * a reconcile runs parallel across devices, but the persisted maps are
   * whole-object snapshots: two concurrent `get → mutate → set` cycles would
   * silently drop one device's ids/signature (last writer wins).
   */
  private recordChain: Promise<void> = Promise.resolve()

  /**
   * One in-flight reconcile per device. At boot the 60 s full pass and the
   * debounced bindings-change reconciles overlap, and each one rebuilt the
   * same device serially — the live hub built camera 101's endpoint shape
   * four times inside one boot (2026-08-15). Joining the running pass costs
   * the duplicate nothing.
   */
  private readonly reconcileFlights = new Map<number, Promise<ReconcileResult>>()

  /** One pending shrink confirmation per device (never stacked). */
  private readonly shrinkTimers = new Map<number, ReturnType<typeof setTimeout>>()

  /** Per device, since when a read says "not a camera", which accounts took
   *  the delete and how many rounds were spent. In memory: a restart starts
   *  the confirmation over, it never loops. */
  private readonly cameraRetires = new Map<number, CameraRetireState>()
  /** One in-flight confirm-and-delete per device: a second caller joins it and
   *  is told what that round did, refusals included. */
  private readonly cameraFlights = new Map<number, Promise<CameraDeleteOutcome>>()
  /** Bumped by `resetCameraDeleteRounds`, so a round in flight across a reset
   *  does not write its own count over it. */
  private cameraRoundsEpoch = 0
  private readonly cameraConfirmTimers = new Map<number, ReturnType<typeof setTimeout>>()

  /** Devices whose empty build was already said (`reconcileDeviceNow`). */
  private readonly emptyBuildsSaid = new Set<number>()

  constructor(private readonly deps: SyncEngineDeps) {}

  /** Cancel every pending shrink confirmation (runtime stop). */
  dispose(): void {
    for (const timer of this.shrinkTimers.values()) clearTimeout(timer)
    this.shrinkTimers.clear()
    for (const timer of this.cameraConfirmTimers.values()) clearTimeout(timer)
    this.cameraConfirmTimers.clear()
  }

  private clearShrinkTimer(deviceId: number): boolean {
    const timer = this.shrinkTimers.get(deviceId)
    if (timer === undefined) return false
    clearTimeout(timer)
    this.shrinkTimers.delete(deviceId)
    return true
  }

  async pushDevice(deviceId: number): Promise<PushResult> {
    const accounts = this.deps.listLinkedAccounts()
    if (accounts.length === 0 || !this.deps.hasProactiveCredentials()) {
      return { deviceCount: 0, endpointCount: 0, accountCount: accounts.length, failures: [] }
    }
    const endpoints = await this.deps.buildEndpoints(deviceId)
    if (endpoints.length === 0) {
      // An empty AddOrUpdateReport is an Alexa protocol error — never post it.
      // The record is kept: an empty build is what an unreadable registry
      // looks like, and ids forgotten here are endpoints Alexa still holds
      // that no later unexpose can delete.
      const refused = await this.retireStaleCamera(deviceId, [])
      return {
        deviceCount: 0,
        endpointCount: 0,
        accountCount: accounts.length,
        failures: refused,
      }
    }
    const endpointIds = endpoints.map((e) => e.endpointId)
    // Endpoints this device published before and no longer builds — a
    // detection sensor switched off. AddOrUpdateReport never removes anything,
    // so without a DeleteReport they would linger in every Alexa account.
    // Only ids `mayRetire` accepts: an endpoint whose absence can come from a
    // transient read (an accessory behind a failed `getChildren`) is never
    // deleted on one build, because a DeleteReport destroys the user's
    // routines (D49).
    const retired = (this.deps.getExportedEndpoints()[deviceId] ?? []).filter(
      (id) => !endpointIds.includes(id) && this.deps.mayRetire(id),
    )
    const failures: string[] = []
    for (const account of accounts) {
      const ok = await this.postFiltered(account.userId, deviceId, endpoints)
      if (!ok) failures.push(`${account.userId}:${deviceId}`)
      if (retired.length > 0) {
        const deleted = await this.deps.postDelete(account.userId, retired)
        if (!deleted) failures.push(`${account.userId}:${deviceId}:delete`)
      }
    }
    if (retired.length > 0) {
      this.deps.logger.info('alexa sync: retired endpoints the device no longer builds', {
        tags: { deviceId },
        meta: { retired },
      })
    }
    // Record the (deterministic) endpoint ids regardless of per-account post
    // success: they are what we attempted to put in Alexa, and a later
    // DeleteReport must be able to address them even if a transient post failed.
    await this.recordEndpoints(
      deviceId,
      this.withOwedCameraId(deviceId, endpointIds),
      endpointsSignature(endpoints),
    )
    failures.push(...(await this.retireStaleCamera(deviceId, endpointIds)))
    return {
      deviceCount: 1, // guaranteed non-empty here (empty handled above)
      endpointCount: endpoints.length,
      accountCount: accounts.length,
      failures,
    }
  }

  async pushAllExposed(): Promise<PushResult> {
    const accounts = this.deps.listLinkedAccounts()
    // Early no-op so the result reports the accurate accountCount (incl. zero
    // accounts). pushDevice re-checks both guards per device — the layering is
    // intentional, not redundant: a single snapshot here would drift if state
    // changed mid-loop.
    if (accounts.length === 0 || !this.deps.hasProactiveCredentials()) {
      return { deviceCount: 0, endpointCount: 0, accountCount: accounts.length, failures: [] }
    }
    let deviceCount = 0
    let endpointCount = 0
    const failures: string[] = []
    for (const { deviceId } of this.deps.listExposed()) {
      const r = await this.pushDevice(deviceId)
      deviceCount += r.deviceCount
      endpointCount += r.endpointCount
      failures.push(...r.failures)
    }
    return { deviceCount, endpointCount, accountCount: accounts.length, failures }
  }

  async pushAllToAccount(userId: string): Promise<PushResult> {
    if (!this.deps.hasProactiveCredentials()) {
      return { deviceCount: 0, endpointCount: 0, accountCount: 0, failures: [] }
    }
    // This account's pushes are (back) on: what it still owes is tried now.
    this.resetCameraDeleteRounds()
    let deviceCount = 0
    let endpointCount = 0
    const failures: string[] = []
    for (const { deviceId } of this.deps.listExposed()) {
      const endpoints = await this.deps.buildEndpoints(deviceId)
      // Mirror pushDevice's empty-endpoint handling: never post an empty
      // AddOrUpdateReport (Alexa protocol error). Here the device is simply
      // skipped for this single-account push.
      if (endpoints.length === 0) continue
      const ok = await this.postFiltered(userId, deviceId, endpoints)
      if (!ok) failures.push(`${userId}:${deviceId}`)
      await this.recordEndpoints(
        deviceId,
        this.withOwedCameraId(
          deviceId,
          endpoints.map((e) => e.endpointId),
        ),
        endpointsSignature(endpoints),
      )
      // Also what notices a camera id recorded AGAIN: a finished delete's
      // memory must not let a later loss of it be forgotten without a delete.
      failures.push(
        ...(await this.retireStaleCamera(
          deviceId,
          endpoints.map((e) => e.endpointId),
        )),
      )
      deviceCount += 1
      endpointCount += endpoints.length
    }
    // accountCount: 1 is intentional — this is a deliberate single-account push.
    return { deviceCount, endpointCount, accountCount: 1, failures }
  }

  /**
   * Post `endpoints` to one account, cut to what that account's user may see.
   * Nothing visible is a success with nothing to send: an empty
   * AddOrUpdateReport is an Alexa protocol error.
   */
  private async postFiltered(
    userId: string,
    deviceId: number,
    endpoints: readonly AlexaEndpoint[],
  ): Promise<boolean> {
    const filtered = await this.deps.filterForAccount(userId, endpoints)
    if (filtered === null) {
      this.deps.logger.warn(
        "alexa sync: the linked user's grants could not be read — this account was NOT sent the device",
        { tags: { deviceId }, meta: { userId } },
      )
      return false
    }
    const visible = withholdInvalidEndpoints(filtered, (message, violations) => {
      this.deps.logger.warn(message, { tags: { deviceId }, meta: { userId, violations } })
    })
    if (visible.length === 0) return true
    // R4 (D779): a camera declaring the SmartVision object-detection interface
    // travels ALONE. Amazon once rejected a SmartVision camera together with
    // every child in the same report; isolated, a rejection costs that one
    // endpoint, and its gateway answer is its own line in the log.
    const isolated = visible.filter(declaresObjectDetection)
    const rest = visible.filter((e) => !declaresObjectDetection(e))
    let allOk = true
    for (const batch of [...isolated.map((e) => [e]), ...(rest.length > 0 ? [rest] : [])]) {
      const ok = await this.deps.postAddOrUpdate(userId, batch)
      for (const endpoint of batch) {
        this.deps.logger.info('alexa sync: AddOrUpdateReport endpoint result', {
          tags: { deviceId },
          meta: {
            userId,
            endpointId: endpoint.endpointId,
            gatewayAccepted: ok,
            isolated: batch.length === 1 && isolated.includes(endpoint),
            interfaces: endpoint.capabilities.map((c) =>
              c.instance === undefined ? c.interface : `${c.interface}#${c.instance}`,
            ),
          },
        })
      }
      if (ok) this.deps.afterPush(userId, batch)
      else allOk = false
    }
    return allOk
  }

  /** A device the account's user just gained (visibility mirror). */
  async pushDeviceToAccount(userId: string, deviceId: number): Promise<boolean> {
    if (!this.deps.hasProactiveCredentials()) return false
    if (!this.deps.listExposed().some((e) => e.deviceId === deviceId)) return true
    const endpoints = await this.deps.buildEndpoints(deviceId)
    if (endpoints.length === 0) return false
    return this.postFiltered(userId, deviceId, endpoints)
  }

  /** A device the account's user lost (confirmed by two reads): delete every
   *  endpoint we ever published for it from THAT account only. */
  async removeDeviceFromAccount(userId: string, deviceId: number): Promise<boolean> {
    if (!this.deps.hasProactiveCredentials()) return false
    const ids = this.deps.getExportedEndpoints()[deviceId] ?? [String(deviceId)]
    return this.deps.postDelete(userId, ids)
  }

  async removeDevice(deviceId: number): Promise<RemoveResult> {
    this.clearShrinkTimer(deviceId)
    const ids = this.deps.getExportedEndpoints()[deviceId] ?? []
    if (ids.length === 0) {
      // Nothing tracked for this device — the key isn't present, so a persist
      // write would be wasteful. Return without touching storage.
      return { deviceId, endpointCount: 0, accountCount: 0, failures: [] }
    }
    const accounts = this.deps.listLinkedAccounts()
    const failures: string[] = []
    for (const account of accounts) {
      const ok = await this.deps.postDelete(account.userId, ids)
      if (!ok) failures.push(`${account.userId}:${deviceId}`)
    }
    // Forget the ids only once every account accepted the delete. Forgetting
    // them after a failure is how ghosts used to appear: Alexa kept the
    // endpoint and nothing here remembered it, so no later run could remove it.
    if (failures.length === 0) await this.recordEndpoints(deviceId, [], null)
    return { deviceId, endpointCount: ids.length, accountCount: accounts.length, failures }
  }

  /**
   * The operator's Re-sync: re-send every exposed device (whatever the
   * signatures say), then delete from Alexa every device we still track but no
   * longer expose — an unexpose whose DeleteReport failed.
   *
   * Only devices ABSENT from the exposed list are deleted. That list is the
   * operator's persisted choice, not a read that can fail transiently; what an
   * exposed device happens not to build this time is never deleted here
   * (D49 / D767).
   */
  async resync(): Promise<ResyncResult> {
    this.resetCameraDeleteRounds()
    const push = await this.pushAllExposed()
    const exposed = new Set(this.deps.listExposed().map((e) => e.deviceId))
    const unexposed = Object.entries(this.deps.getExportedEndpoints())
      .map(([key, ids]) => ({ deviceId: Number(key), ids }))
      .filter((entry) => !exposed.has(entry.deviceId) && entry.ids.length > 0)
    const canDelete = push.accountCount > 0 && this.deps.hasProactiveCredentials()
    let removedEndpointCount = 0
    let retainedEndpointCount = 0
    let failedCount = push.failures.length + (await this.retryAskedCameras()).length
    for (const { deviceId, ids } of unexposed) {
      if (!canDelete) {
        retainedEndpointCount += ids.length
        continue
      }
      const r = await this.removeDevice(deviceId)
      failedCount += r.failures.length
      if (r.failures.length === 0) removedEndpointCount += ids.length
      else retainedEndpointCount += ids.length
    }
    if (unexposed.length > 0) {
      this.deps.logger.info('alexa sync: re-sync cleaned up devices that are no longer exposed', {
        meta: {
          deviceIds: unexposed.map((u) => u.deviceId),
          removedEndpointCount,
          retainedEndpointCount,
        },
      })
    }
    return {
      deviceCount: push.deviceCount,
      endpointCount: push.endpointCount,
      accountCount: push.accountCount,
      removedEndpointCount,
      retainedEndpointCount,
      failedCount,
    }
  }

  // ── Drift reconcile ─────────────────────────────────────────────
  //
  // Every other operation here is triggered by an OPERATOR action. None of
  // them fires when a camera's capability bindings change, and Alexa's copy
  // of an endpoint is refreshed by nothing else — so a camera that gains the
  // `doorbell` cap after it was exposed keeps a cloud-side shape with no
  // `Alexa.DoorbellEventSource` forever. The Event Gateway then answers 2xx
  // to every DoorbellPress and the cloud discards it: the push logs success
  // and the Echo stays silent. That is the 2026-08-07 camera-101 failure.
  //
  // The reconcile closes it by comparing the shape we would build NOW against
  // the shape we last pushed. It is cheap enough to run on every
  // bindings-change and at boot: an unchanged shape performs zero gateway
  // calls and zero writes.

  /**
   * Re-push ONE exposed device if the endpoint shape it builds today differs
   * from the shape Alexa was last told about.
   *
   * A build that yields NO endpoints (transient registry miss) is never
   * pushed — an empty AddOrUpdateReport is an Alexa protocol error — and never
   * clears the recorded signature: forgetting it would make the next reconcile
   * re-push a shape Alexa already has.
   */
  async reconcileDevice(deviceId: number): Promise<ReconcileResult> {
    const inFlight = this.reconcileFlights.get(deviceId)
    if (inFlight) return inFlight
    const flight = this.reconcileDeviceNow(deviceId).finally(() => {
      if (this.reconcileFlights.get(deviceId) === flight) this.reconcileFlights.delete(deviceId)
    })
    this.reconcileFlights.set(deviceId, flight)
    return flight
  }

  private async reconcileDeviceNow(deviceId: number, confirming = false): Promise<ReconcileResult> {
    if (!this.deps.listExposed().some((e) => e.deviceId === deviceId)) {
      return { deviceId, pushed: false }
    }
    if (this.deps.listLinkedAccounts().length === 0 || !this.deps.hasProactiveCredentials()) {
      return { deviceId, pushed: false }
    }
    const endpoints = await this.deps.buildEndpoints(deviceId)
    if (endpoints.length === 0) {
      // Said once per device until it builds again: a device nothing is
      // exported for builds nothing at every pass, and that is not a miss.
      if (!this.emptyBuildsSaid.has(deviceId)) {
        this.emptyBuildsSaid.add(deviceId)
        this.deps.logger.warn(
          'alexa sync: reconcile built ZERO endpoints — leaving Alexa untouched (a registry miss, or a device nothing is exported for; said once until it builds again)',
          { tags: { deviceId } },
        )
      }
      await this.retireStaleCamera(deviceId, [])
      return { deviceId, pushed: false }
    }
    this.emptyBuildsSaid.delete(deviceId)
    const current = endpointsSignature(endpoints)
    const last = this.deps.getExportedSignatures()[deviceId]
    if (last === current) {
      await this.retireStaleCamera(
        deviceId,
        endpoints.map((e) => e.endpointId),
      )
      if (this.clearShrinkTimer(deviceId) || confirming) {
        this.deps.logger.info(
          'alexa sync: a shrunk endpoint shape was transient — the full shape is back, nothing pushed',
          { tags: { deviceId } },
        )
      }
      return { deviceId, pushed: false }
    }

    if (last !== undefined) {
      const lost = signatureLoss(last, current, this.deps.mayRetire)
      if (lost.length > 0 && confirming) {
        this.deps.logger.info('alexa sync: shrink confirmed by a second build — pushing', {
          tags: { deviceId },
          meta: { lost },
        })
      } else if (lost.length > 0) {
        // D49: a read that would DESTROY work is confirmed by a second read.
        // A growth-only (or loss-free) change falls through and pushes now.
        this.scheduleShrinkConfirmation(deviceId, lost)
        return { deviceId, pushed: false }
      }
    }
    this.clearShrinkTimer(deviceId)
    return this.pushDrifted(deviceId, last, current, endpoints)
  }

  private scheduleShrinkConfirmation(deviceId: number, lost: readonly string[]): void {
    if (this.shrinkTimers.has(deviceId)) return
    const delay = this.deps.shrinkConfirmDelayMs ?? SHRINK_CONFIRM_DELAY_MS
    this.deps.logger.info(
      'alexa sync: rebuilt endpoint shape LOSES endpoints/interfaces — not pushing yet, a second build will confirm',
      { tags: { deviceId }, meta: { lost, confirmInMs: delay } },
    )
    const timer = setTimeout(() => {
      this.shrinkTimers.delete(deviceId)
      void this.reconcileDeviceNow(deviceId, true).catch((err: unknown) => {
        this.deps.logger.warn('alexa sync: shrink confirmation failed', {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      })
    }, delay)
    timer.unref?.()
    this.shrinkTimers.set(deviceId, timer)
  }

  private async pushDrifted(
    deviceId: number,
    last: string | undefined,
    current: string,
    endpoints: readonly AlexaEndpoint[],
  ): Promise<ReconcileResult> {
    this.deps.logger.info(
      'alexa sync: endpoint shape drifted — re-pushing AddOrUpdateReport so the cloud advertises the current interfaces',
      {
        tags: { deviceId },
        meta: {
          from: last ?? 'never-recorded',
          to: current,
          interfaces: endpoints.flatMap((e) => e.capabilities.map((c) => c.interface)),
        },
      },
    )
    await this.pushDevice(deviceId)
    return { deviceId, pushed: true }
  }

  /** Reconcile every exposed device (boot pass + manual safety net). */
  async reconcileAllExposed(): Promise<ReconcileAllResult> {
    const checkedDeviceIds: number[] = []
    const pushedDeviceIds: number[] = []
    // Bounded-parallel: each device build is 3–5 cross-process tRPC calls
    // (getDevice → getBindings → getChildren [→ ptz.getPresets, per-child
    // getBindings]), and at boot those round-trips contend with runner spawns
    // and cost seconds apiece — serially, a 21-camera exposed list took
    // minutes (live hub, 2026-08-15). Devices are independent; only the
    // persisted-state write is serialized (see `recordEndpoints`).
    const queue = [...this.deps.listExposed()]
    const lane = async (): Promise<void> => {
      for (;;) {
        const entry = queue.shift()
        if (entry === undefined) return
        checkedDeviceIds.push(entry.deviceId)
        const r = await this.reconcileDevice(entry.deviceId)
        if (r.pushed) pushedDeviceIds.push(entry.deviceId)
      }
    }
    const lanes = Math.min(RECONCILE_ALL_CONCURRENCY, Math.max(1, queue.length))
    await Promise.all(Array.from({ length: lanes }, lane))
    return { checkedDeviceIds, pushedDeviceIds }
  }

  /**
   * `builtIds`, plus the device's camera endpoint (the bare id) when the record
   * lists it and this build does not: it is forgotten only by
   * `retireStaleCamera`, once every account accepted its delete. Dropping it
   * here is how an entry Alexa still holds became undeletable.
   */
  private withOwedCameraId(deviceId: number, builtIds: readonly string[]): readonly string[] {
    const cameraId = String(deviceId)
    const tracked = this.deps.getExportedEndpoints()[deviceId] ?? []
    return tracked.includes(cameraId) && !builtIds.includes(cameraId)
      ? [...builtIds, cameraId]
      : builtIds
  }

  /**
   * Delete the camera endpoint of a device that is not a camera, under D49:
   * the type is read now and must have been read the same way at least one
   * confirmation delay ago. The first read only notes the time and schedules
   * `rerun`. Each account is sent the delete until it accepts, the ones that
   * accepted never again, for `CAMERA_DELETE_ROUNDS` automatic rounds at least
   * `CAMERA_DELETE_ROUND_SPACING_MS` apart.
   */
  private confirmAndDeleteCamera(
    deviceId: number,
    rerun: () => void,
  ): Promise<CameraDeleteOutcome> {
    const running = this.cameraFlights.get(deviceId)
    if (running !== undefined) return running
    const flight = this.runCameraDelete(deviceId, rerun).finally(() => {
      this.cameraFlights.delete(deviceId)
    })
    this.cameraFlights.set(deviceId, flight)
    return flight
  }

  private async runCameraDelete(deviceId: number, rerun: () => void): Promise<CameraDeleteOutcome> {
    if (!(await this.deps.deviceIsNotACamera(deviceId))) {
      this.cameraRetires.delete(deviceId)
      return NOTHING_DELIVERED
    }
    const delay = this.deps.shrinkConfirmDelayMs ?? SHRINK_CONFIRM_DELAY_MS
    const state = this.cameraRetires.get(deviceId)
    const now = Date.now()
    if (state === undefined) {
      this.cameraRetires.set(deviceId, { since: now, accepted: [], rounds: 0, lastRoundAt: 0 })
      this.deps.logger.info(
        'alexa sync: a read says the device is not a camera — its camera endpoint is deleted once a second read agrees',
        { tags: { deviceId }, meta: { confirmInMs: delay } },
      )
      this.scheduleCameraConfirm(deviceId, delay, rerun)
      return NOTHING_DELIVERED
    }
    const accounts = this.deps.listLinkedAccounts().map((a) => a.userId)
    const owed = accounts.filter((userId) => !state.accepted.includes(userId))
    if (owed.length === 0) return { delivered: true, refusedBy: [] }
    if (!this.cameraRoundIsDue(state, now)) return NOTHING_DELIVERED
    const cameraId = String(deviceId)
    const accepted = [...state.accepted]
    const epoch = this.cameraRoundsEpoch
    for (const userId of owed) {
      if (await this.deps.postDelete(userId, [cameraId])) accepted.push(userId)
    }
    const rounds = state.rounds + 1
    // A reset that arrived while the deletes were out stands: the caller
    // that asked for it joined this round, and the next one is due at once.
    const reset = epoch !== this.cameraRoundsEpoch
    this.cameraRetires.set(deviceId, {
      since: state.since,
      accepted,
      rounds: reset ? 0 : rounds,
      lastRoundAt: reset ? 0 : now,
    })
    const refusedBy = accounts.filter((userId) => !accepted.includes(userId))
    this.deps.logger.info(
      'alexa sync: the device is not a camera — its camera endpoint was sent a DeleteReport',
      {
        tags: { deviceId },
        meta: {
          endpointId: cameraId,
          refusedBy,
          round: rounds,
          lastAutomaticRound: rounds >= CAMERA_DELETE_ROUNDS,
        },
      },
    )
    return { delivered: refusedBy.length === 0, refusedBy }
  }

  /** The second agreeing read is old enough, rounds are left and the last one
   *  is far enough behind. */
  private cameraRoundIsDue(state: CameraRetireState, now: number): boolean {
    const delay = this.deps.shrinkConfirmDelayMs ?? SHRINK_CONFIRM_DELAY_MS
    return (
      now - state.since >= delay &&
      state.rounds < CAMERA_DELETE_ROUNDS &&
      now - state.lastRoundAt >= CAMERA_DELETE_ROUND_SPACING_MS
    )
  }

  /**
   * The periodic retry: run the round of every pending camera-endpoint delete
   * that is due. Nothing else makes rounds two and three happen on a hub whose
   * bindings do not change. A device with no round due is not even built.
   */
  async retryCameraDeletes(): Promise<void> {
    const now = Date.now()
    for (const [deviceId, state] of [...this.cameraRetires]) {
      if (!this.cameraRoundIsDue(state, now)) continue
      if ((this.deps.getExportedEndpoints()[deviceId] ?? []).includes(String(deviceId))) {
        await this.reconcileDevice(deviceId).catch((err: unknown) => {
          this.deps.logger.warn('alexa sync: camera endpoint retry failed', {
            tags: { deviceId },
            meta: { error: err instanceof Error ? err.message : String(err) },
          })
        })
      } else {
        await this.retireAskedCamera(deviceId)
      }
    }
  }

  /** Re-sync's turn at the camera endpoints Alexa asked for and the record
   *  does not list: a push never reaches those. Returns the refusals. */
  private async retryAskedCameras(): Promise<readonly string[]> {
    const refusals: string[] = []
    for (const deviceId of [...this.cameraRetires.keys()]) {
      refusals.push(...(await this.retireAskedCamera(deviceId)))
    }
    return refusals
  }

  /** Give every pending camera-endpoint delete its rounds back, the next one
   *  due at once: the operator asked (Re-sync), or an account's pushes resumed. */
  private resetCameraDeleteRounds(): void {
    this.cameraRoundsEpoch += 1
    for (const [deviceId, state] of this.cameraRetires) {
      this.cameraRetires.set(deviceId, { ...state, rounds: 0, lastRoundAt: 0 })
    }
  }

  private scheduleCameraConfirm(deviceId: number, delay: number, rerun: () => void): void {
    if (this.cameraConfirmTimers.has(deviceId)) return
    const timer = setTimeout(() => {
      this.cameraConfirmTimers.delete(deviceId)
      rerun()
    }, delay)
    timer.unref?.()
    this.cameraConfirmTimers.set(deviceId, timer)
  }

  /**
   * The record lists the device's camera endpoint and this build does not.
   * Delete it when `confirmAndDeleteCamera` says the device is decided not to
   * be a camera, and forget the id only once every account took the delete.
   * Returns the `${userId}:${deviceId}:delete` refusals of this pass.
   * Nothing else an empty or shrunk build leaves out is touched: that can be a
   * failed read.
   */
  private async retireStaleCamera(
    deviceId: number,
    builtIds: readonly string[],
  ): Promise<readonly string[]> {
    const cameraId = String(deviceId)
    if (builtIds.includes(cameraId)) {
      this.cameraRetires.delete(deviceId)
      return []
    }
    if (!(this.deps.getExportedEndpoints()[deviceId] ?? []).includes(cameraId)) return []
    const outcome = await this.confirmAndDeleteCamera(deviceId, () => {
      void this.reconcileDevice(deviceId).catch((err: unknown) => {
        this.deps.logger.warn('alexa sync: camera endpoint confirmation failed', {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      })
    })
    const failures = outcome.refusedBy.map((userId) => `${userId}:${deviceId}:delete`)
    if (!outcome.delivered) return failures
    const remaining = (this.deps.getExportedEndpoints()[deviceId] ?? []).filter(
      (id) => id !== cameraId,
    )
    const signature = this.deps.getExportedSignatures()[deviceId]
    await this.recordEndpoints(
      deviceId,
      remaining,
      remaining.length === 0 || signature === undefined
        ? null
        : signatureWithout(signature, cameraId),
    )
    return failures
  }

  /**
   * Alexa asked for the camera endpoint of a device whose record no longer
   * lists it (`snapshot-provider.ts`): an export older than the generic ids
   * left it there and a later push overwrote our note of it. Same rule as
   * `retireStaleCamera`: two agreeing reads a confirmation delay apart, each
   * account once, bounded rounds. Returns the `${userId}:${deviceId}:delete`
   * refusals of this pass.
   */
  async retireAskedCamera(deviceId: number): Promise<readonly string[]> {
    if (!this.deps.listExposed().some((e) => e.deviceId === deviceId)) return []
    if (this.deps.listLinkedAccounts().length === 0 || !this.deps.hasProactiveCredentials()) {
      return []
    }
    const tracked = this.deps.getExportedEndpoints()[deviceId]
    // No record: the device was never built, nothing is known. The id in the
    // record: it is published, or `retireStaleCamera` is the one retiring it.
    if (tracked === undefined || tracked.includes(String(deviceId))) return []
    try {
      const outcome = await this.confirmAndDeleteCamera(deviceId, () => {
        void this.retireAskedCamera(deviceId)
      })
      return outcome.refusedBy.map((userId) => `${userId}:${deviceId}:delete`)
    } catch (err: unknown) {
      this.deps.logger.warn('alexa sync: retiring an asked-for camera endpoint threw', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return []
    }
  }

  /** Persist the endpoint ids AND the shape signature for a device.
   *  `signature === null` forgets both (delete / empty build).
   *
   *  Serialized through `recordChain`: the maps are whole-object snapshots
   *  (`get` → spread → `set`), so parallel reconciles would otherwise race —
   *  two devices' writes computed off the same stale snapshot, the second
   *  `set` erasing the first's entry. */
  private async recordEndpoints(
    deviceId: number,
    ids: readonly string[],
    signature: string | null,
  ): Promise<void> {
    const write = this.recordChain.then(async () => {
      const next = { ...this.deps.getExportedEndpoints() }
      if (ids.length > 0) next[deviceId] = ids
      else delete next[deviceId]
      await this.deps.setExportedEndpoints(next)

      const nextSignatures = { ...this.deps.getExportedSignatures() }
      if (signature !== null) nextSignatures[deviceId] = signature
      else delete nextSignatures[deviceId]
      await this.deps.setExportedSignatures(nextSignatures)
    })
    // Keep the chain alive (never rejected) while letting the caller see a
    // real failure.
    this.recordChain = write.then(
      () => undefined,
      () => undefined,
    )
    return write
  }
}
