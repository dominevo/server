import {
  COMPOSER_ADDON_ID,
  type DeviceBindingEntry,
  EventCategory,
  type IEventBus,
  type IScopedLogger,
  type KeptFeature,
} from '@dominevo/types'
import type { UnboundCompanionWrapper } from './device-bindings-store.js'

/**
 * How long after a provider retracted a cap the hub looks again before it
 * believes it. A stopping process sheds its caps and closes its connection
 * well inside this; the wait is what lets the close be seen first.
 */
export const RETRACTION_CONFIRM_AFTER_MS = 30_000

/** The connection identity of an addon that runs inside the hub's own process. */
export const IN_PROCESS_CONNECTION = 'in-process'

/** What one settle did: whether the stored set moved, and what it kept without proof either way. */
export interface FeatureSettleOutcome {
  readonly moved: boolean
  readonly kept: readonly KeptFeature[]
}

/**
 * What a bindings read knows about the caps it did NOT bind: the wrapper caps
 * whose stored activation is `null` and that no native serves at this read,
 * and the default-active wrapper caps that found no companion cap to bind
 * through.
 */
export interface UnboundCaps {
  readonly switchedOff: readonly string[]
  readonly unboundCompanionWrappers: readonly UnboundCompanionWrapper[]
}

/** One read of a device's bindings. */
export interface DeviceBindingsReading extends UnboundCaps {
  readonly entries: readonly DeviceBindingEntry[]
}

/** One device of the fleet read. */
export interface FleetBindingsReading extends DeviceBindingsReading {
  readonly deviceId: number
}

/**
 * A provider that stopped serving a cap of a device, and the connection it
 * said so on. A CANDIDATE for removing the feature, never the removal.
 */
export interface ProviderRetraction {
  readonly capName: string
  readonly addonId: string
  /** The node the provider runs on: the hub itself, or a hub child `hub/<runner>`. */
  readonly nodeId: string
  /** What `connectionOf(nodeId)` answered when the retraction was made. */
  readonly connection: string
}

/**
 * The native caps a device's owning addon lists for it, and the connection it
 * lists them on. The one thing that says a cap has NO native, as opposed to a
 * native that is not bound at this read.
 */
export interface OwnerCapListing {
  readonly addonId: string
  readonly nodeId: string
  readonly connection: string
  readonly capNames: readonly string[]
}

/** What the deriver needs from the device manager; every read may fail. */
export interface FeatureDeriverDeps {
  /** The device's bindings as `getBindings` answers (D12/D13). Rejects when the read failed. */
  readonly bindingsOf: (deviceId: number) => Promise<DeviceBindingsReading>
  /**
   * Every device's bindings; rejects when the read failed. Only a SNAPSHOT: the
   * boot reconcile uses it to name the devices and to screen the ones that would
   * not change, never as the entries a write is settled from (planning#1509).
   */
  readonly allBindings: () => Promise<readonly FleetBindingsReading[]>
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
   * Would settling `entries` under `retractedCaps` move the device's stored
   * features? Read-only; the boot reconcile asks it of the fleet snapshot so
   * only a device that would change is read again at its turn. `false` for a
   * row that does not exist.
   */
  readonly wouldChange: (
    deviceId: number,
    entries: readonly DeviceBindingEntry[],
    retractedCaps: ReadonlySet<string>,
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
   * The identity of the connection the provider node is on right now: a value
   * no earlier or later connection of that node has. {@link IN_PROCESS_CONNECTION}
   * for the hub's own process, `null` when the node is not connected or is not
   * one the hub can tell apart (an agent's runner).
   */
  readonly connectionOf: (nodeId: string) => string | null
  /**
   * What the device's owner lists for it right now; `null` is UNKNOWN (the
   * owner is not connected, has listed nothing for the device yet, or is one
   * the hub gets no listing from), never "no caps".
   */
  readonly ownerListing: (deviceId: number) => OwnerCapListing | null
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
 * only when one of these holds:
 *
 * - CONFIRMED PROVIDER RETRACTION. A provider that stops serving a cap makes a
 *   candidate, which records the connection it spoke on. The candidate is
 *   confirmed by a later bindings read, started at least
 *   {@link RETRACTION_CONFIRM_AFTER_MS} after it, that answered without the
 *   cap while the provider is still on that same connection. A provider that
 *   stops, restarts or crashes sheds its caps the same way a live one drops
 *   one, and the only thing that tells them apart is that its connection goes:
 *   a candidate whose connection closed or was replaced is discarded. A read
 *   that failed decides nothing and the candidate waits for the next look,
 *   which applies the same test (D49).
 * - The OPERATOR'S SWITCH-OFF of a wrapper cap that HAS NO NATIVE. The stored
 *   `null` says "no wrapper", not "function off": a native keeps serving, and
 *   one that is not registered yet would. So it counts only when the device's
 *   owner, on the connection it is on, lists the device without the cap
 *   ({@link FeatureDeriverDeps.ownerListing}). True when the operator switches
 *   off: removed by that settle. Known only later (the provider was away, the
 *   hub restarted): a candidate like a retraction, with the same second look.
 *   Unknown: kept.
 * - A wrapper cap that binds THROUGH A COMPANION cap, when the companion is
 *   gone by one of the two rules above ({@link retractionEvidence}).
 * - The cap is bound by a provider that does not implement the feature's
 *   methods (`settleStoredFeatures`): the registration itself says so.
 *
 * A cap that is merely not bound proves nothing: at hub boot, while a provider
 * restores one cap before the next, after a child restart or an agent
 * reconnect, "not bound" means "not bound yet". Such a feature is kept and
 * said once per device and cap. A wrong removal took PTZ, audio and reboot
 * from ten cameras; a late one costs a control that answers "not available".
 *
 * Candidates come from two places, each with an exact connection: a hub
 * child's register frame (the connection that sent it), and a
 * `native-unregistered` event of the hub's own process. An event from a hub
 * child is not one: its frame says the same over a channel that names the
 * connection. An event from an agent is not one either: the hub cannot tell an
 * agent runner's connection from its successor's, so nothing an agent-hosted
 * provider retracts removes a feature.
 *
 * The second look is one timer per device, started by its oldest candidate
 * and cancelled with the device and at shutdown. It looks at what is
 * connected now; it never waits for a node to register (D3).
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
/** What started a settle: the boot reconcile, a binding event, a hub child's register frame, a second look. */
export type SettleOrigin = 'boot' | 'event' | 'child-frame' | 'look'

/** What a boot settle compares its fresh read against: the entries its fleet snapshot carried. */
interface SettleSource {
  readonly origin: SettleOrigin
  readonly snapshot?: readonly DeviceBindingEntry[]
}

/** A retraction, or a switch-off without a native, waiting for its second look. */
interface RetractionCandidate extends ProviderRetraction {
  readonly since: number
  /** Its place in the order candidates were made; a read that started before it cannot judge it. */
  readonly order: number
}

type LookTimer = ReturnType<typeof setTimeout>

export class FeatureDeriver {
  private readonly tails = new Map<number, Promise<void>>()
  private readonly queued = new Map<number, Promise<boolean>>()
  /** Per device and cap: the provider retraction waiting to be confirmed. */
  private readonly candidates = new Map<number, Map<string, RetractionCandidate>>()
  /** Per device: the one scheduled second look. */
  private readonly looks = new Map<number, LookTimer>()
  /**
   * Per device and cap: the connection on which the owner was listing the
   * device without the cap when the operator switched its wrapper off.
   */
  private readonly offWithoutNative = new Map<number, Map<string, string>>()
  private candidateOrder = 0
  private disposed = false
  /** `deviceId|cap` of every kept feature already said, so it is said once. */
  private readonly keptSaid = new Set<string>()

  constructor(private readonly deps: FeatureDeriverDeps) {}

  /**
   * A binding of `deviceId` changed (or may have): settle it after the settles
   * already queued. `retractions` are the caps a provider stopped serving,
   * each a candidate from now on.
   */
  async onBindingsChanged(
    deviceId: number,
    retractions: readonly ProviderRetraction[] = [],
    origin: SettleOrigin = 'event',
  ): Promise<void> {
    for (const retraction of retractions) this.note(deviceId, retraction)
    await this.enqueue(deviceId, { origin })
  }

  /**
   * Something serves these caps (again): what was said about their absence is
   * over, whether or not a settle reads the bindings before they go once more.
   */
  capsServed(deviceId: number, capNames: readonly string[]): void {
    for (const capName of capNames) {
      this.candidates.get(deviceId)?.delete(capName)
      this.offWithoutNative.get(deviceId)?.delete(capName)
    }
  }

  /**
   * The operator switched the wrapper of `capName` off. When the owner lists
   * the device without the cap at this moment, the next settle may remove the
   * feature at once. A cap that owner withdrew a moment ago is not that case:
   * it may be stopping, and its candidate decides.
   */
  wrapperSwitchedOff(deviceId: number, capName: string): void {
    const listing = this.deps.ownerListing(deviceId)
    if (listing === null || listing.capNames.includes(capName)) return
    if (this.candidates.get(deviceId)?.has(capName) === true) return
    const perDevice = this.offWithoutNative.get(deviceId) ?? new Map<string, string>()
    perDevice.set(capName, listing.connection)
    this.offWithoutNative.set(deviceId, perDevice)
  }

  /** The device is gone: nothing said about it is kept for an id that may be reused. */
  forget(deviceId: number): void {
    this.candidates.delete(deviceId)
    this.offWithoutNative.delete(deviceId)
    this.cancelLook(deviceId)
    const prefix = `${deviceId}|`
    for (const key of this.keptSaid) {
      if (key.startsWith(prefix)) this.keptSaid.delete(key)
    }
  }

  /** Shutdown: no look outlives the deriver. */
  dispose(): void {
    this.disposed = true
    for (const timer of this.looks.values()) clearTimeout(timer)
    this.looks.clear()
    this.candidates.clear()
    this.offWithoutNative.clear()
  }

  private note(deviceId: number, retraction: ProviderRetraction): void {
    const perDevice = this.candidates.get(deviceId) ?? new Map<string, RetractionCandidate>()
    // The same connection saying it again does not restart the wait; a cap
    // served in between already ended its candidate (`capsServed`).
    if (perDevice.get(retraction.capName)?.connection === retraction.connection) return
    this.candidateOrder += 1
    perDevice.set(retraction.capName, {
      ...retraction,
      since: Date.now(),
      order: this.candidateOrder,
    })
    this.candidates.set(deviceId, perDevice)
  }

  /**
   * One timer per device, at its oldest candidate's due time. A candidate that
   * is already due was looked at and left undecided (the read or the write
   * failed): it gets another look after the same wait.
   */
  private scheduleLook(deviceId: number): void {
    const perDevice = this.candidates.get(deviceId)
    if (perDevice === undefined || perDevice.size === 0) {
      this.candidates.delete(deviceId)
      this.cancelLook(deviceId)
      return
    }
    if (this.disposed || this.looks.has(deviceId)) return
    const oldest = Math.min(...[...perDevice.values()].map((candidate) => candidate.since))
    const untilDue = oldest + RETRACTION_CONFIRM_AFTER_MS - Date.now()
    const timer = setTimeout(
      () => {
        this.looks.delete(deviceId)
        void this.enqueue(deviceId, { origin: 'look' })
      },
      untilDue > 0 ? untilDue : RETRACTION_CONFIRM_AFTER_MS,
    )
    timer.unref?.()
    this.looks.set(deviceId, timer)
  }

  private cancelLook(deviceId: number): void {
    const timer = this.looks.get(deviceId)
    if (timer === undefined) return
    clearTimeout(timer)
    this.looks.delete(deviceId)
  }

  /**
   * The candidates a read that ANSWERED confirms. Only the ones made before
   * the read started (`seenUpTo`) are judged at all. One whose cap is bound
   * again, or whose provider is no longer on the connection it spoke on, is
   * discarded here; one that is not yet due stays for its look.
   */
  private confirmedBy(
    deviceId: number,
    entries: readonly DeviceBindingEntry[],
    readStartedAt: number,
    seenUpTo: number,
  ): readonly RetractionCandidate[] {
    const perDevice = this.candidates.get(deviceId)
    if (perDevice === undefined) return []
    const confirmed: RetractionCandidate[] = []
    for (const candidate of [...perDevice.values()]) {
      if (candidate.order > seenUpTo) continue
      if (entries.some((entry) => entry.capName === candidate.capName)) {
        perDevice.delete(candidate.capName)
        continue
      }
      const connection = this.deps.connectionOf(candidate.nodeId)
      if (connection !== candidate.connection) {
        perDevice.delete(candidate.capName)
        this.deps.logger.debug(
          'provider retraction discarded — its connection closed or was replaced',
          {
            tags: { deviceId, addonId: candidate.addonId },
            meta: { capName: candidate.capName, was: candidate.connection, now: connection },
          },
        )
        continue
      }
      if (readStartedAt - candidate.since >= RETRACTION_CONFIRM_AFTER_MS) confirmed.push(candidate)
    }
    return confirmed
  }

  /** Drop the candidates a settle decided, unless a newer one took the cap's place meanwhile. */
  private spend(deviceId: number, decided: readonly RetractionCandidate[]): void {
    const perDevice = this.candidates.get(deviceId)
    if (perDevice === undefined) return
    for (const candidate of decided) {
      if (perDevice.get(candidate.capName) === candidate) perDevice.delete(candidate.capName)
    }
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
      try {
        return await this.settleOne(deviceId, source)
      } finally {
        this.scheduleLook(deviceId)
      }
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
    let all: readonly FleetBindingsReading[]
    try {
      all = await this.deps.allBindings()
    } catch (err) {
      this.deps.logger.warn('feature reconcile skipped — the fleet bindings could not be read', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return 0
    }
    let moved = 0
    for (const reading of all) {
      if (!(await this.screen(reading))) continue
      const source: SettleSource = { origin: 'boot', snapshot: reading.entries }
      if (await this.enqueue(reading.deviceId, source)) moved += 1
    }
    this.deps.logger.info('feature reconcile done', {
      meta: { devices: all.length, moved },
    })
    return moved
  }

  /** The fleet snapshot's verdict: could this device move? A failed check leaves it for its next event. */
  private async screen(reading: FleetBindingsReading): Promise<boolean> {
    const { deviceId, entries } = reading
    if (!ownerProviderOnline(entries, this.deps.ownerAddonId(deviceId), this.deps.nodeOnline)) {
      return false
    }
    try {
      // A screen, not a verdict: a switched-off cap with a feature still stored gets its settle.
      const { switchedOff, unboundCompanionWrappers } = reading
      const evidence = retractionEvidence(switchedOff, unboundCompanionWrappers)
      return await this.deps.wouldChange(deviceId, entries, evidence)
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
    // A candidate made while the read is in flight may describe a change the
    // read did not see: it is left for the settle it queued.
    const seenUpTo = this.candidateOrder
    const readStartedAt = Date.now()
    let reading: DeviceBindingsReading
    try {
      reading = await this.deps.bindingsOf(deviceId)
    } catch (err) {
      this.deps.logger.warn('feature derive skipped — bindings could not be read', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
    const { entries } = reading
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
    const confirmed = this.confirmedBy(deviceId, entries, readStartedAt, seenUpTo)
    // Unknown is not absent (D315, D49). A device's bindings are never empty
    // just because its provider is missing: the `defaultActive` wrappers bind
    // with no native behind them, and `remoteNativeCaps` keeps an offline
    // agent's natives until they are removed. So the gate is the provider
    // itself, answering from a node the registry calls online; otherwise the
    // derived features stay as stored rather than being settled to absent.
    if (!ownerProviderOnline(entries, this.deps.ownerAddonId(deviceId), this.deps.nodeOnline)) {
      // The owner serves nothing of the device: what it retracted was the whole
      // device going (disabled, torn down), not one cap, and takes no feature.
      this.spend(deviceId, confirmed)
      this.offWithoutNative.delete(deviceId)
      this.deps.logger.debug('feature derive deferred — the device provider is not online', {
        tags: { deviceId },
        meta: { entries: entries.length, discarded: confirmed.map(({ capName }) => capName) },
      })
      return false
    }
    const retracted = confirmed.map(({ capName }) => capName)
    const withoutNative = this.switchedOffWithoutNative(deviceId, reading.switchedOff)
    const atOnce = withoutNative
      .filter(({ capName, connection }) => this.wasOffWithoutNative(deviceId, capName, connection))
      .map(({ capName }) => capName)
    try {
      const evidence = retractionEvidence(
        [...retracted, ...atOnce],
        reading.unboundCompanionWrappers,
      )
      const outcome = await this.deps.apply(deviceId, entries, evidence)
      this.spend(deviceId, confirmed)
      this.offWithoutNative.delete(deviceId)
      this.noteSwitchedOff(deviceId, withoutNative, outcome.kept, reading)
      if (retracted.length > 0) {
        this.deps.logger.info('provider retraction confirmed by a second look', {
          tags: { deviceId },
          meta: { capNames: retracted, moved: outcome.moved },
        })
      }
      this.sayKept(deviceId, outcome.kept)
      return outcome.moved
    } catch (err) {
      // Nothing was decided: the candidates wait for the next look.
      this.deps.logger.warn('feature derive failed — stored features left as they were', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return false
    }
  }

  /**
   * The switched-off caps of a read whose owner lists the device without them
   * now. Empty while the hub cannot tell: a `null` row alone is no evidence.
   */
  private switchedOffWithoutNative(
    deviceId: number,
    switchedOff: readonly string[],
  ): readonly ProviderRetraction[] {
    if (switchedOff.length === 0) return []
    const listing = this.deps.ownerListing(deviceId)
    if (listing === null) return []
    const { addonId, nodeId, connection, capNames } = listing
    return switchedOff
      .filter((capName) => !capNames.includes(capName))
      .map((capName) => ({ capName, addonId, nodeId, connection }))
  }

  /** Was the native already known absent, on this same connection, when the operator switched off? */
  private wasOffWithoutNative(deviceId: number, capName: string, connection: string): boolean {
    return this.offWithoutNative.get(deviceId)?.get(capName) === connection
  }

  /**
   * A switch-off learned to have no native only now is a candidate, but only
   * while it would still remove a stored feature: a settled device gets no
   * look every time one of its bindings changes.
   */
  private noteSwitchedOff(
    deviceId: number,
    withoutNative: readonly ProviderRetraction[],
    kept: readonly KeptFeature[],
    { unboundCompanionWrappers }: UnboundCaps,
  ): void {
    for (const candidate of withoutNative) {
      const evidence = retractionEvidence([candidate.capName], unboundCompanionWrappers)
      if (kept.some(({ cap }) => evidence.has(cap))) this.note(deviceId, candidate)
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
 * The caps a settle may remove features for: the ones established as gone, and
 * every unbound wrapper cap that binds through a companion one of those took
 * away. A companion that is merely not bound (its provider is restarting)
 * takes nothing with it.
 */
export function retractionEvidence(
  established: readonly string[],
  unboundCompanionWrappers: readonly UnboundCompanionWrapper[],
): ReadonlySet<string> {
  const gone = new Set(established)
  // A companion may itself be a wrapper that binds through a companion.
  for (let grew = true; grew; ) {
    grew = false
    for (const { capName, companions } of unboundCompanionWrappers) {
      if (gone.has(capName) || !companions.some((companion) => gone.has(companion))) continue
      gone.add(capName)
      grew = true
    }
  }
  return gone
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

/**
 * Feed the deriver from the bus; returns the unsubscribe. Every binding event
 * settles its device. Only a `native-unregistered` of the hub's own process
 * (`localNodeId`) is a retraction candidate: a hub child's comes with its
 * register frame, and an agent's has no connection the hub can name. A cap
 * registered or wrapped again ends what was said about its absence. A
 * wrapper's switch-off is read from the persisted binding by the settle; the
 * event only fixes what the owner was listing at that moment.
 */
export function subscribeFeatureDeriver(
  eventBus: IEventBus,
  deriver: FeatureDeriver,
  localNodeId: string,
): () => void {
  return eventBus.subscribe({ category: EventCategory.DeviceBindingsChanged }, (event) => {
    const { deviceId, capName, reason, addonId, nodeId } = event.data
    if (reason === 'native-registered' || reason === 'wrapper-activated') {
      deriver.capsServed(deviceId, [capName])
    }
    if (reason === 'wrapper-deactivated') deriver.wrapperSwitchedOff(deviceId, capName)
    const inProcess = reason === 'native-unregistered' && nodeId === localNodeId
    void deriver.onBindingsChanged(
      deviceId,
      inProcess ? [{ capName, addonId, nodeId, connection: IN_PROCESS_CONNECTION }] : [],
    )
  })
}
