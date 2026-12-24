import {
  COMPOSER_ADDON_ID,
  type DeviceBindingEntry,
  EventCategory,
  type IEventBus,
  type IScopedLogger,
  type KeptFeature,
} from '@dominevo/types'

/** What one settle did: whether the stored set moved, and what it kept without proof either way. */
export interface FeatureSettleOutcome {
  readonly moved: boolean
  readonly kept: readonly KeptFeature[]
}

/** What the deriver needs from the device manager; every read may fail. */
export interface FeatureDeriverDeps {
  /** The device's bindings as `getBindings` answers (D12/D13). Rejects when the read failed. */
  readonly bindingsOf: (deviceId: number) => Promise<readonly DeviceBindingEntry[]>
  /**
   * Every device's bindings; rejects when the read failed. Only a SNAPSHOT: the
   * boot reconcile uses it to name the devices and to screen the ones that would
   * not change, never as the entries a write is settled from (planning#1509).
   */
  readonly allBindings: () => Promise<
    ReadonlyArray<{
      readonly deviceId: number
      readonly entries: readonly DeviceBindingEntry[]
    }>
  >
  /**
   * Settle and persist. A feature the entries imply is added; a stored one they
   * do not imply is removed only when its cap is in `retractedCaps`, otherwise
   * kept and named in the outcome.
   */
  readonly apply: (
    deviceId: number,
    entries: readonly DeviceBindingEntry[],
    retractedCaps: ReadonlySet<string>,
  ) => Promise<FeatureSettleOutcome>
  /**
   * Would settling `entries` move the device's stored features? Read-only; the
   * boot reconcile asks it of the fleet snapshot so only a device that would
   * change is read again at its turn. `false` for a row that does not exist.
   */
  readonly wouldChange: (
    deviceId: number,
    entries: readonly DeviceBindingEntry[],
  ) => Promise<boolean>
  /**
   * The addon that owns the device, as the persisted row records it; `null`
   * when unknown. The provider fact is "THIS addon serves a cap of the device",
   * never "some native entry exists": a composer claim binds a composed cap
   * from boot, long before the device's own provider has registered.
   */
  readonly ownerAddonId: (deviceId: number) => string | null
  /**
   * Is `nodeId` (a binding's routable `providerNodeId`) online? The cluster
   * registry's membership, the answer cap dispatch already trusts; the local
   * node is online by definition. Never a cache of its own.
   */
  readonly nodeOnline: (nodeId: string) => boolean
  /**
   * Does the hub know the persisted composer claims (the fact a composed cap is
   * bound by from boot)? Tries the load when it has not succeeded yet. `false`
   * is UNKNOWN, not "no claims" (D315, D49): a device's composed caps are then
   * missing from its bindings only because the index could not be read, so
   * deriving from them would strip the features the composer's claims carry.
   */
  readonly claimsKnown: () => Promise<boolean>
  readonly logger: IScopedLogger
}

/**
 * Keeps each device's persisted features in line with its bindings (#459).
 *
 * ADDS on presence, REMOVES on evidence (planning#1510, D1238). A feature the
 * bindings imply is stored. A stored feature they no longer imply is removed
 * only when its cap was RETRACTED: a `native-unregistered` or
 * `wrapper-deactivated` event for it, or a hub child's register frame that no
 * longer lists a cap the same connection had listed
 * ({@link onChildCapsChanged}, which needs no event). A cap that is merely not
 * bound proves nothing: at hub boot, while a provider restores one cap before
 * the next, after a child restart or an agent reconnect, and for a cap a
 * driver registers only once it reached the device, "not bound" means "not
 * bound yet". Such a feature is kept and said once per device and cap. A
 * wrong removal took PTZ, audio and reboot from ten cameras; a late one costs
 * a control that answers "not available".
 *
 * A retraction is evidence for the settle that follows it and no longer: it is
 * consumed there, whether or not it removed anything. A provider that tears
 * its devices down while it stops retracts every cap; by the time that settle
 * runs nothing of the device is served, the gate below defers, and the marks
 * are gone before the restarted provider restores its first cap.
 *
 * Event-driven AND reconciled: `DeviceBindingsChanged` is telemetry and may be
 * dropped (D8/D49), so {@link reconcileAll} runs at boot and a missed event
 * costs only until the next one. The reconcile never writes from its fleet
 * snapshot: the fleet read takes whole seconds on a large hub, and a device
 * whose provider registered meanwhile was settled full by its event, then cut
 * by the older snapshot (planning#1509). It only names the devices that would
 * move, and each is settled from a fresh read at its turn in the queue.
 *
 * Writes for one device run one after another and a burst collapses into the
 * run already waiting, so a worker registering twenty caps costs two settles.
 */
/** What started a settle: the boot reconcile, a binding event, or a hub child's register frame. */
export type SettleOrigin = 'boot' | 'event' | 'child-frame'

/** What a boot settle compares its fresh read against: the entries its fleet snapshot carried. */
interface SettleSource {
  readonly origin: SettleOrigin
  readonly snapshot?: readonly DeviceBindingEntry[]
}

const NOTHING_RETRACTED: ReadonlySet<string> = new Set()

export class FeatureDeriver {
  private readonly tails = new Map<number, Promise<void>>()
  private readonly queued = new Map<number, Promise<boolean>>()
  /** Caps retracted since the device's last settle; consumed by the next one. */
  private readonly retractions = new Map<number, Set<string>>()
  /** `deviceId|cap` of every kept feature already said, so it is said once. */
  private readonly keptSaid = new Set<string>()

  constructor(private readonly deps: FeatureDeriverDeps) {}

  /**
   * A binding of `deviceId` changed (or may have): settle it after the settles
   * already queued. `retractedCap` names the cap the event took away.
   */
  async onBindingsChanged(deviceId: number, retractedCap?: string): Promise<void> {
    if (retractedCap !== undefined) this.retract(deviceId, [retractedCap])
    await this.enqueue(deviceId, { origin: 'event' })
  }

  /**
   * A register frame of the hub child that serves `deviceId` changed the
   * device's native caps (planning#1510). `retractedCaps` are the ones the
   * same connection had listed and no longer does: the statement a dropped
   * `native-unregistered` event would have made.
   */
  async onChildCapsChanged(deviceId: number, retractedCaps: readonly string[]): Promise<void> {
    this.retract(deviceId, retractedCaps)
    await this.enqueue(deviceId, { origin: 'child-frame' })
  }

  private retract(deviceId: number, capNames: readonly string[]): void {
    if (capNames.length === 0) return
    const marks = this.retractions.get(deviceId) ?? new Set<string>()
    for (const capName of capNames) marks.add(capName)
    this.retractions.set(deviceId, marks)
  }

  /**
   * One settle of `deviceId` after the ones already queued, from the bindings
   * read at ITS turn. A settle already waiting absorbs the call: it has not read
   * yet, so it will see everything this caller knows. Resolves `true` when the
   * stored features moved; never rejects.
   */
  private enqueue(deviceId: number, source: SettleSource): Promise<boolean> {
    const waiting = this.queued.get(deviceId)
    if (waiting !== undefined) return waiting
    const previous = this.tails.get(deviceId) ?? Promise.resolve()
    const run = previous.then(async () => {
      this.queued.delete(deviceId)
      return this.settleOne(deviceId, source)
    })
    this.queued.set(deviceId, run)
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    this.tails.set(deviceId, tail)
    void tail.finally(() => {
      if (this.tails.get(deviceId) === tail) this.tails.delete(deviceId)
    })
    return run
  }

  /**
   * Boot reconcile. Returns how many devices moved. The fleet read gives the
   * ids and screens out the devices that would not change; each remaining one
   * is settled through the per-device queue, one after another, from its own
   * fresh bindings read.
   */
  async reconcileAll(): Promise<number> {
    // Claims FIRST, bindings after: a read that flips the claims from unknown to
    // known must be followed by the bindings read, never preceded by it, or the
    // entries are built without the composed caps and the derive strips them.
    if (!(await this.deps.claimsKnown())) {
      this.deps.logger.warn('feature reconcile deferred — the composer claims are not known yet')
      return 0
    }
    let all: Awaited<ReturnType<FeatureDeriverDeps['allBindings']>>
    try {
      all = await this.deps.allBindings()
    } catch (err) {
      this.deps.logger.warn('feature reconcile skipped — the fleet bindings could not be read', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return 0
    }
    let moved = 0
    for (const { deviceId, entries } of all) {
      if (!(await this.screen(deviceId, entries))) continue
      if (await this.enqueue(deviceId, { origin: 'boot', snapshot: entries })) moved += 1
    }
    this.deps.logger.info('feature reconcile done', {
      meta: { devices: all.length, moved },
    })
    return moved
  }

  /** The fleet snapshot's verdict: could this device move? A failed check leaves it for its next event. */
  private async screen(deviceId: number, entries: readonly DeviceBindingEntry[]): Promise<boolean> {
    if (!ownerProviderOnline(entries, this.deps.ownerAddonId(deviceId), this.deps.nodeOnline)) {
      return false
    }
    try {
      return await this.deps.wouldChange(deviceId, entries)
    } catch (err) {
      this.deps.logger.warn(
        'feature reconcile skipped a device — its stored features could not be read',
        {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      )
      return false
    }
  }

  private async settleOne(deviceId: number, source: SettleSource): Promise<boolean> {
    if (!(await this.deps.claimsKnown())) {
      this.deps.logger.info('feature derive deferred — the composer claims are not known yet', {
        tags: { deviceId },
      })
      return false
    }
    let entries: readonly DeviceBindingEntry[]
    try {
      entries = await this.deps.bindingsOf(deviceId)
    } catch (err) {
      this.deps.logger.warn('feature derive skipped — bindings could not be read', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    this.deps.logger.debug('feature settle', {
      tags: { deviceId },
      meta: { origin: source.origin, entries: entries.length },
    })
    if (source.snapshot !== undefined && bindingsKey(source.snapshot) !== bindingsKey(entries)) {
      this.deps.logger.info('feature reconcile found newer bindings than its fleet read', {
        tags: { deviceId },
        meta: { origin: source.origin },
      })
    }
    return this.applyOne(deviceId, entries)
  }

  private async applyOne(
    deviceId: number,
    entries: readonly DeviceBindingEntry[],
  ): Promise<boolean> {
    // Unknown is not absent (D315, D49). A device's bindings are never empty
    // just because its provider is missing: the `defaultActive` wrappers bind
    // with no native behind them, and `remoteNativeCaps` keeps an offline
    // agent's natives until they are removed. So the gate is the provider
    // itself, answering from a node the registry calls online; otherwise the
    // derived features stay as stored rather than being settled to absent.
    //
    // The retractions are evidence for THIS settle only, used or not.
    const retracted = this.retractions.get(deviceId) ?? NOTHING_RETRACTED
    this.retractions.delete(deviceId)
    if (!ownerProviderOnline(entries, this.deps.ownerAddonId(deviceId), this.deps.nodeOnline)) {
      this.deps.logger.debug('feature derive deferred — the device provider is not online', {
        tags: { deviceId },
        meta: { entries: entries.length, retracted: [...retracted] },
      })
      return false
    }
    try {
      const outcome = await this.deps.apply(deviceId, entries, retracted)
      this.sayKept(deviceId, outcome.kept)
      return outcome.moved
    } catch (err) {
      // Nothing was decided: the evidence goes to the settle that can use it.
      this.retract(deviceId, [...retracted])
      this.deps.logger.warn('feature derive failed — stored features left as they were', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
  }

  /** A kept feature is said once per device and cap, and again only after it stopped being kept. */
  private sayKept(deviceId: number, kept: readonly KeptFeature[]): void {
    const prefix = `${deviceId}|`
    const now = new Set(kept.map(({ cap }) => `${prefix}${cap}`))
    for (const key of this.keptSaid) {
      if (key.startsWith(prefix) && !now.has(key)) this.keptSaid.delete(key)
    }
    for (const { feature, cap } of kept) {
      const key = `${prefix}${cap}`
      if (this.keptSaid.has(key)) continue
      this.keptSaid.add(key)
      this.deps.logger.info(
        'stored feature kept — its capability is not bound and nothing retracted it',
        { tags: { deviceId }, meta: { feature, capName: cap } },
      )
    }
  }
}

/**
 * True when the addon the device LIVES in serves at least one of its caps and
 * every node it serves them from is online. A native cap is registered only by the
 * process the device lives in, so its `providerNodeId` is where the device
 * runs (an agent-hosted provider is judged by its real node). This is a
 * liveness question, not routing (D13 untouched).
 *
 * An entry counts only when its native provider IS the owner. A composed cap
 * under a persisted composer claim has the composer as its provider and is
 * bound from boot, so it says nothing about whether the owner has registered
 * yet. The one owner that does not host its own devices is the composer: its
 * camera rows are served by the engine addon behind the block (camera grid,
 * terminal), so for a composer-owned device every native counts, the engine's
 * and the composer's own. A device whose owner
 * serves NO cap (wrapper-only, a native it only decorates, owner unknown)
 * never derives, on purpose: with no native of its own, nothing can say a
 * feature is absent, so its declared features stay.
 */
export function ownerProviderOnline(
  entries: readonly DeviceBindingEntry[],
  ownerAddonId: string | null,
  nodeOnline: (nodeId: string) => boolean,
): boolean {
  if (ownerAddonId === null || ownerAddonId.length === 0) return false
  const served = entries.filter(
    (entry) =>
      entry.nativeAddonId.length > 0 &&
      entry.providerAddonId === entry.nativeAddonId &&
      (entry.nativeAddonId === ownerAddonId || ownerAddonId === COMPOSER_ADDON_ID),
  )
  return served.length > 0 && served.every((entry) => nodeOnline(entry.providerNodeId))
}

/** A stable fingerprint of what the bindings say, to tell a fresh read from an older one. */
function bindingsKey(entries: readonly DeviceBindingEntry[]): string {
  return entries
    .map((e) => `${e.capName}|${e.providerAddonId}|${e.providerNodeId}|${e.nativeAddonId}`)
    .sort()
    .join(';')
}

/** Feed the deriver from the bus; returns the unsubscribe. */
export function subscribeFeatureDeriver(eventBus: IEventBus, deriver: FeatureDeriver): () => void {
  return eventBus.subscribe({ category: EventCategory.DeviceBindingsChanged }, (event) => {
    const { deviceId, capName, reason } = event.data
    const retracts = reason === 'native-unregistered' || reason === 'wrapper-deactivated'
    void deriver.onBindingsChanged(deviceId, retracts ? capName : undefined)
  })
}
