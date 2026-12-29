import {
  type AccessoryChildSpec,
  type AcknowledgeFaultResult,
  BaseDevice,
  type ConfigUISchemaWithValues,
  type ContainerFoldDeclaration,
  type DeviceContext,
  type DeviceForm,
  DeviceFeature,
  DeviceType,
  type ErrorStatus,
  errMsg,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import type { HmChannel, HmDevice, HmValue, Homematic } from 'nodehomematic'
import { z } from 'zod'
import { acknowledgeDeviceMessages } from '../ccu/ccu-fault-writes.js'
import { mapMaintenanceChannel } from '../homematic-diagnostics-mapping.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  BATTERY_FAULT_KEYS,
  deviceFaultReading,
  maintenanceFaultTypes,
} from '../homematic-fault-mapping.js'
import { actuatorFeatures, HmActuatorBehavior } from './hm-actuator-behavior.js'
import { migrateBatteryConfig } from './hm-battery-migration.js'
import { buttonEventsSection } from './hm-button-events-section.js'
import { hmChildFactoryForSpec } from './hm-child-class-factory.js'
import { actuatorNameWrite, legacyActuatorName, multiActuatorChildName } from './hm-child-name.js'
import { channelIndexFromAddress } from './hm-cold-start.js'
import {
  certainFold,
  foldedActuatorOf,
  formsOfActuators,
  type HmActuatorFact,
  hmActuatorFactSchema,
  hmActuatorFactsOf,
  sameActuatorFacts,
} from './hm-container-fold.js'
import { devicePanelSection } from './hm-device-panel-section.js'
import { deriveHmEntitySpecs, type HmEntitySpec } from './hm-entity-spec.js'
import { publishKeyLinkStates, storedKeyLinkStates } from './hm-key-link-states.js'
import { hmName } from './hm-name.js'
import { hmPrimaryChildKeys, preferenceToStamp } from './hm-primary-child.js'
import { type HmValueNews, HmReachWatch } from './hm-reach-watch.js'
import { deviceStateReading } from './hm-sabotage-reading.js'
import { HmValueFeed } from './hm-value-feed.js'

/**
 * Persisted config for a Homematic Container (the parent of one physical CCU
 * device). `address` resolves the live `HmDevice` from the facade;
 * `integrationId` selects the CCU session (the connection lives on the
 * integration) and is stamped onto every child. The Container
 * derives its children LIVE from the facade descriptor (mirrors
 * `HaContainerDevice` reading live config) — the lib holds the full device
 * graph, so no `entities[]` summary is persisted.
 */
export const hmContainerSchema = z.object({
  address: z.string().min(1).describe('CCU device address'),
  integrationId: z.string().min(1).describe('Integration (CCU session) the device belongs to'),
  /** Adoption provenance markers (kept for cascade-remove + offline filter). */
  system: z.literal('homematic').optional(),
  hmAddress: z.string().optional(),
  /**
   * The actuators this device is made of, persisted from the live device so the fold
   * (planning#1445) is decided and built from stored facts: once the only actuator folds
   * into the container its child is gone, and the type, channel and kind live here.
   * Absent until the device was read live with at least one actuator.
   */
  actuators: z.array(hmActuatorFactSchema).optional(),
  /**
   * A SECOND read of the live device agreed with {@link actuators}. The fold is declared only
   * then: the read that wrote the facts is not a confirmation, since a partial read would
   * agree with itself. Reset whenever the facts are rewritten.
   */
  actuatorsConfirmed: z.boolean().optional(),
})

export type HmContainerConfig = z.infer<typeof hmContainerSchema>

/** What a reconcile may write onto the container's own config. */
type ActuatorFactsPatch = {
  readonly actuators?: readonly HmActuatorFact[]
  readonly actuatorsConfirmed?: boolean
}

const isMaintenance = (channel: HmChannel): boolean => channel.type?.toUpperCase() === 'MAINTENANCE'

/**
 * Parent Container device for a single Homematic physical device. Owns no
 * control caps itself — it declares `getAccessoryChildren()` so the kernel
 * auto-spawns one accessory child per functional entity (actuator / sensor /
 * event-emitter / diagnostic / firmware-update) and reconciles additions /
 * removals across reboots. Mirrors `HaContainerDevice`.
 */
export class HmContainerDevice extends BaseDevice<typeof hmContainerSchema> {
  // `Resyncable` drives the generic Re-sync button; `BatteryOperated` is
  // appended when the device carries a battery / voltage diagnostic (derived
  // from the live MAINTENANCE descriptor in the constructor).
  readonly features: readonly DeviceFeature[]

  private readonly address: string
  private readonly integrationId: string

  /** The fold was applied: this device IS its only actuator (planning#1445). */
  private readonly folded: boolean
  /** The actuator the stored fold absorbed, mounted here; null for a container or a gone actuator. */
  private readonly actuator: HmActuatorBehavior | null
  private readonly actuatorFeed: HmValueFeed | null
  /** The fold was applied but the actuator it absorbed is no longer in the persisted facts. */
  private readonly absorbedGone: boolean
  private readonly reach: HmReachWatch
  /** Set by `removeDevice`: the kernel replaced or removed this instance; nothing may run on it. */
  private disposed = false
  private staleAbsorbedPreferenceCleared = false

  /** MAINTENANCE channel address and its last known flag values; null while no such channel was listed. */
  private maintenanceChannel: string | null = null
  private maintenanceValues: ReadonlyMap<string, HmValue> = new Map()
  private batteryFaultDropLogged = false

  /** Unsubscribe for the session fan-out that re-stamps names once the CCU answers. */
  private reconcileUnsub: (() => void) | null = null

  constructor(ctx: DeviceContext) {
    const cfg = hmContainerSchema.parse(ctx.persistedConfig ?? {})
    // The type written at register is the instance's: once the fold was applied the device
    // is built as the type it declared, from the STORED fold and persisted facts only.
    const fold = ctx.deviceMeta.fold
    const folded = fold?.appliedAt !== undefined
    const absorbed = folded
      ? foldedActuatorOf(cfg.address, cfg.actuators, fold?.primaryChildKey)
      : null
    super(ctx, hmContainerSchema, {
      type: folded && fold !== undefined ? fold.type : DeviceType.Container,
      ...(absorbed?.fact.role !== undefined ? { role: absorbed.fact.role } : {}),
    })
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.address = cfg.address
    this.integrationId = cfg.integrationId

    this.folded = folded
    const hmDevice = this.resolveHmDevice()
    if (absorbed !== null) {
      this.actuatorFeed = new HmValueFeed({
        ctx,
        address: cfg.address,
        integrationId: cfg.integrationId,
        channel: absorbed.facts.channel,
        readsForeignDatapoint: (channel, parameter) =>
          this.actuator?.readsForeignDatapoint(channel, parameter) ?? false,
        tellsState: (parameter, value) => this.actuator?.tellsState(parameter, value) ?? null,
      })
      this.actuator = new HmActuatorBehavior(this, this.actuatorFeed, absorbed.facts)
    } else {
      this.actuatorFeed = null
      this.actuator = null
    }
    this.absorbedGone = folded && absorbed === null
    this.features = [
      ...HmContainerDevice.deriveFeatures(hmDevice),
      ...(absorbed !== null ? actuatorFeatures(absorbed.fact.kind) : []),
    ]
    if (this.absorbedGone) {
      // Never a guessed type: the device keeps the one it folded into and says it is unavailable.
      ctx.logger.warn('Homematic device folded into its actuator but the actuator is gone', {
        tags: { deviceId: this.id },
        meta: { address: cfg.address, primaryChildKey: fold?.primaryChildKey },
      })
    }

    this.reach = new HmReachWatch(
      this,
      this.address,
      this.integrationId,
      (news) => this.onMaintenanceEvent(news),
      deviceStateReading(this.integrationId, this.actuatorFeed),
    )
    // A device the CCU does not list (or not yet) is offline; any other keeps the seed, which
    // `reach` confirms or not once the device is active.
    if (this.absorbedGone || hmDevice === null) this.markOnline(false)
    this.actuator?.start()
    this.reach.bind()
    this.attachErrorCap(hmDevice)
    void this.refreshButtonEvents()

    void this.updateSourceInfo({ id: this.address, system: 'homematic' })
  }

  /** A device is battery-operated when its MAINTENANCE channel exposes a
   *  battery / operating-voltage diagnostic. */
  private static deriveFeatures(hmDevice: HmDevice | null): readonly DeviceFeature[] {
    if (!hmDevice) return [DeviceFeature.Resyncable]
    const diagnostics = mapMaintenanceChannel(hmDevice)
    const hasBattery = diagnostics.some(
      (e) => e.key === 'maint-voltage' || e.key === 'maint-battery-low',
    )
    return hasBattery
      ? [DeviceFeature.Resyncable, DeviceFeature.BatteryOperated]
      : [DeviceFeature.Resyncable]
  }

  // ── facade resolution ──────────────────────────────────────────────────

  private get facade(): Homematic | null {
    return homematicFacades.get(this.integrationId)
  }

  private resolveHmDevice(): HmDevice | null {
    const facade = this.facade
    if (!facade) return null
    return facade.devices().find((d) => d.address === this.address) ?? null
  }

  // ── faults (the MAINTENANCE service flags) ────────────────────────────────

  /**
   * Declare the `error` cap when the device has a MAINTENANCE channel, seed the
   * flags it already carries, and publish them. A device without one has no
   * service flags to read, so it declares nothing (and says so).
   */
  private attachErrorCap(hmDevice: HmDevice | null): void {
    const channel = hmDevice?.channels.find(isMaintenance)
    if (channel === undefined) {
      this.ctx.logger.debug('HmContainerDevice: no MAINTENANCE channel, no error cap', {
        tags: { deviceId: this.id },
        meta: { address: this.address },
      })
      return
    }
    this.maintenanceChannel = channel.address
    this.maintenanceValues = this.flagsOf(channel)
    this.declareFaultTypes(maintenanceFaultTypes())
    this.registerErrorCap()
    this.publishFaults()
  }

  /** The flags as the library holds them; one nobody can vouch for is `null`, like an unread one. */
  private flagsOf(channel: HmChannel): ReadonlyMap<string, HmValue> {
    return new Map(
      channel.dataPoints.map((dp) => {
        const known = !homematicFacades.isUnconfirmed(this.integrationId, dp.id)
        return [dp.parameter.toUpperCase(), known ? dp.value : null]
      }),
    )
  }

  /**
   * Read the flags again: the library was replaced (another connection), or it lists the device only
   * now. The values it reads at its start are told by no event.
   */
  private readFlagsAgain(): void {
    const hmDevice = this.reach.heardDevice()
    const channel = hmDevice?.channels.find(isMaintenance)
    if (channel === undefined) return
    if (this.maintenanceChannel === null) return this.attachErrorCap(hmDevice)
    const flags = this.flagsOf(channel)
    const known = this.maintenanceValues
    if (flags.size === known.size && [...flags].every(([key, value]) => known.get(key) === value)) {
      return
    }
    this.maintenanceValues = flags
    this.publishFaults()
  }

  /**
   * `error.acknowledgeFault`: acknowledge the CCU's acknowledgeable service
   * messages of THIS device whose type is the fault code (the write the CCU
   * page's acknowledge does). A fault that is not on is `not-active`; one the
   * CCU raised no acknowledgeable message for has nothing to confirm from here
   * and is `unsupported`.
   */
  protected override async acknowledgeFault(faultCode: string): Promise<AcknowledgeFaultResult> {
    const facade = this.facade
    if (facade === null) {
      throw new Error(`Homematic CCU not connected (integration ${this.integrationId})`)
    }
    const now = Date.now()
    const active = this.faultReading(now).faults ?? []
    if (!active.some((fault) => fault.code === faultCode)) return { outcome: 'not-active' }
    const result = await acknowledgeDeviceMessages(facade, this.address, faultCode)
    for (const failure of result.failures) {
      this.ctx.logger.warn('HmContainerDevice: service message not acknowledged', {
        tags: { deviceId: this.id },
        meta: {
          address: this.address,
          faultCode,
          messageId: failure.message.id,
          error: errMsg(failure.error),
        },
      })
    }
    if (result.matched === 0) return { outcome: 'unsupported' }
    if (result.acknowledged === 0) {
      throw new Error(`The CCU refused to acknowledge ${faultCode} on ${this.address}`)
    }
    this.ctx.logger.info('HmContainerDevice: fault acknowledged', {
      tags: { deviceId: this.id },
      meta: { address: this.address, faultCode, acknowledged: result.acknowledged },
    })
    // An acknowledgement does not touch the library's local snapshot.
    await facade.refreshHub()
    await homematicFacades.refreshGateway(this.integrationId)
    return { outcome: 'acknowledged' }
  }

  /** A flag that is no longer known keeps the fault it raised ({@link deviceFaultReading}). */
  private onMaintenanceEvent(event: HmValueNews): void {
    if (this.maintenanceChannel === null || event.channel !== this.maintenanceChannel) return
    this.maintenanceValues = new Map(this.maintenanceValues).set(
      event.parameter.toUpperCase(),
      event.value,
    )
    this.publishFaults()
  }

  /** A reported low battery is not raised as a device fault (the battery cap carries it): say so once. */
  private logBatteryFaultDropped(): void {
    if (this.batteryFaultDropLogged) return
    const reported = [...this.maintenanceValues].some(
      ([param, value]) => BATTERY_FAULT_KEYS.has(param.toUpperCase()) && value === true,
    )
    if (!reported) return
    this.batteryFaultDropLogged = true
    this.ctx.logger.debug('HmContainerDevice: low battery not raised as a device fault', {
      tags: { deviceId: this.id },
      meta: { address: this.address },
    })
  }

  private faultReading(now: number): ErrorStatus {
    const shown = this.runtimeState.getCapState<ErrorStatus>('error')
    return deviceFaultReading(this.maintenanceValues, now, shown?.faults)
  }

  private publishFaults(): void {
    this.logBatteryFaultDropped()
    const reading = this.faultReading(Date.now())
    this.publishError(reading).catch((err: unknown) => {
      this.ctx.logger.warn('HmContainerDevice: could not publish the device fault', {
        tags: { deviceId: this.id },
        meta: { address: this.address, error: errMsg(err) },
      })
    })
  }

  /**
   * An "online" holds only for a device the CCU can reach ({@link HmReachWatch}). A folded actuator
   * whose absorbed fact is gone never reports online (the integration sweep included). Its values
   * are read from the library of the session first, like a child's, and so are its fault flags.
   */
  override markOnline(online: boolean): void {
    if (online) {
      this.actuatorFeed?.reattach()
      this.readFlagsAgain()
    }
    const answers = online && !this.absorbedGone ? this.reach.verdict() : false
    if (answers !== null) super.markOnline(answers)
  }

  /** The device page: the CCU panel, then Button events when this device has keys. */
  override getSettingsUISchema(): ConfigUISchemaWithValues {
    const panel = devicePanelSection(this.integrationId, this.address)
    const events = buttonEventsSection(
      this.integrationId,
      storedKeyLinkStates(this.integrationId, this.address),
    )
    return { sections: [panel, ...events] }
  }

  /**
   * Publish this device's key-channel central links into the snapshot the
   * Buttons child also writes. A device without key channels publishes nothing.
   */
  private async refreshButtonEvents(): Promise<void> {
    const facade = this.facade
    const device = this.resolveHmDevice()
    if (facade === null || device === null) return
    await publishKeyLinkStates(this.integrationId, {
      facade,
      device,
      deviceAddress: this.address,
      deviceId: this.id,
      logger: this.ctx.logger,
    })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    if (this.disposed) return
    // Subscribed BEFORE the reconcile: a reconcile that rebuilds this instance runs
    // `removeDevice`, which then finds and drops the subscription.
    this.reconcileUnsub = homematicFacades.onSnapshot(this.integrationId, () => {
      if (this.disposed) return
      // A restore with the library not yet connected built the device without a facade: bind now.
      this.actuatorFeed?.reattach()
      void this.reconcileDerived()
      void this.refreshButtonEvents()
    })
    // The library may have arrived between the constructor and this subscription.
    this.actuatorFeed?.reattach()
    // After the feed, so a push reaches the state before it confirms the device.
    this.reach.start()
    await this.reconcileDerived()
  }

  override async removeDevice(): Promise<void> {
    this.disposed = true
    this.reach.stop()
    this.reconcileUnsub?.()
    this.reconcileUnsub = null
    this.actuatorFeed?.detach()
  }

  /**
   * The fold this device declares (planning#1445). Once applied it is the stored one, frozen.
   * Before that it is declared only when the actuator set is CERTAIN: persisted, CONFIRMED by a
   * second read, still agreeing with the live device, exactly one actuator. The kernel asks at
   * register only, so the confirmation is persisted: writing it rebuilds this device, whose
   * register then declares the fold. Buttons only, two actuators, or an unconfirmed
   * set stay a container.
   */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    if (stored?.appliedAt !== undefined) {
      return { type: stored.type, primaryChildKey: stored.primaryChildKey }
    }
    const hmDevice = this.resolveHmDevice()
    if (hmDevice === null) return null
    if (this.config.values.actuatorsConfirmed !== true) return null
    return certainFold(this.config.values.actuators, hmActuatorFactsOf(this.liveSpecs(hmDevice)))
  }

  /**
   * The forms the operator may pick (planning#1462): one per actuator, read from the persisted facts
   * so a device that already folded offers the others too. A set no second read has confirmed offers
   * nothing yet.
   */
  override getContainerForms(): readonly DeviceForm[] {
    const { actuators, actuatorsConfirmed } = this.config.values
    if (actuators === undefined || (!this.folded && actuatorsConfirmed !== true)) return []
    return formsOfActuators(actuators)
  }

  private liveSpecs(hmDevice: HmDevice): readonly HmEntitySpec[] {
    const custom =
      this.facade?.customEntities()?.filter((entity) => entity.device === this.address) ?? []
    return deriveHmEntitySpecs(hmDevice, custom)
  }

  /** The accessory key the stored fold absorbed, or null while this is a container. */
  private foldedKey(): string | null {
    return this.folded ? (this.ctx.deviceMeta.fold?.primaryChildKey ?? null) : null
  }

  /**
   * Stamp `feature-probe.lastProbedAt` only when the CCU device is on the
   * facade. An empty accessory-spec list + a stamped probe is how the kernel
   * orphan-prunes linked children (`device-cap-proxy` safety gate): a restore
   * that races a CCU `ECONNREFUSED` used to delete every accessory and fence
   * their identities for 5 minutes. Leaving `lastProbedAt === 0` until the
   * device is present keeps the gate closed; `reprobe()` on session connect
   * completes the probe and spawns/reconciles children for real.
   */
  override async onProbe(): Promise<void> {
    if (this.resolveHmDevice() === null) return
    await super.onProbe()
  }

  // ── accessory children (derived LIVE from the facade descriptor) ─────────

  /**
   * Derive the accessory children LIVE from the facade descriptor. Each child
   * is a {@link HmEntitySpec} (the shared per-entity decomposition) wrapped into
   * an `AccessoryChildSpec`: the `stableIdSuffix` IS the spec `key`, the
   * integration FK + the CCU `address` are stamped onto config, and the
   * concrete child class is resolved from the spec via `hmChildFactoryForSpec`.
   */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const hmDevice = this.resolveHmDevice()
    if (!hmDevice) {
      this.ctx.logger.debug('HmContainerDevice: device not on facade; no children yet', {
        meta: { address: this.address },
      })
      return []
    }
    // The absorbed actuator is this device itself: it is never a child again.
    const specs = this.childSpecsOf(hmDevice)
    // The PRIMARY (actuator) entity inherits the device's display name — like
    // Home Assistant, where the main entity shares the device name (e.g. the
    // cover shows "Tapparella", not "cover 00111BE992A8E5:4"). Support entities
    // (sensors / diagnostics / events / firmware) keep their descriptive names.
    // When a device has MULTIPLE actuators, disambiguate with the channel index.
    // Counted over the WHOLE device: the absorbed actuator is still an actuator, so a second
    // one is a "multi actuator" device and is named by channel, never like its parent.
    const multipleActuators = this.actuatorCount(hmDevice) > 1
    return specs.map((spec) => {
      if (!spec.key.startsWith('act-') || !multipleActuators) {
        return this.childSpec(spec, spec.key.startsWith('act-') ? this.name : undefined)
      }
      return this.childSpec(spec, this.actuatorName(hmDevice, spec))
    })
  }

  private actuatorCount(hmDevice: HmDevice): number {
    return this.liveSpecs(hmDevice).filter((spec) => spec.key.startsWith('act-')).length
  }

  /** The derived specs that are children: the absorbed actuator of a folded device is not one. */
  private childSpecsOf(hmDevice: HmDevice): readonly HmEntitySpec[] {
    const absorbed = this.foldedKey()
    return this.liveSpecs(hmDevice).filter((spec) => spec.key !== absorbed)
  }

  /** CCU channel name, else `"<container> ch<index>"`. Never the raw address. */
  private actuatorName(hmDevice: HmDevice, spec: HmEntitySpec): string {
    const channelAddress = spec.key.slice('act-'.length)
    const channel = hmDevice.channels.find((candidate) => candidate.address === channelAddress)
    const index =
      channel !== undefined ? String(channel.index) : channelIndexFromAddress(channelAddress)
    return multiActuatorChildName({
      containerName: this.name,
      channelName: channel === undefined ? null : hmName(channel.name),
      channelIndex: index,
    })
  }

  private async reconcileDerived(): Promise<void> {
    if (this.disposed) return
    const hmDevice = this.resolveHmDevice()
    if (hmDevice === null) return
    try {
      // A folded device has no primary child to prefer: the kernel's stored fold is the answer.
      if (this.folded) await this.dropAbsorbedPreference()
      else await this.stampPrimaryPreference(hmDevice)
      // Every step after an await re-checks: a rebuild of this very instance disposes it.
      if (this.disposed) return
      await this.refreshActuatorNames(hmDevice)
      if (this.disposed) return
      await this.migrateChildBattery(hmDevice)
      if (this.disposed) return
      // Last: a real change rebuilds this instance, so nothing may run after it.
      await this.persistActuatorFacts(hmDevice)
    } catch (err: unknown) {
      this.ctx.logger.warn('HmContainerDevice: could not refresh derived child meta', {
        tags: { deviceId: this.id },
        meta: { address: this.address, error: errMsg(err) },
      })
    }
  }

  /** A preference that still names the absorbed actuator points at a child that no longer exists. */
  private async dropAbsorbedPreference(): Promise<void> {
    const key = this.foldedKey()
    const stored = this.ctx.deviceMeta.primaryChildPreference
    const manager = this.ctx.api?.deviceManager
    if (key === null || stored === undefined || !stored.includes(key)) return
    if (manager === undefined || this.staleAbsorbedPreferenceCleared) return
    this.staleAbsorbedPreferenceCleared = true
    const primaryChildPreference = stored.filter((candidate) => candidate !== key)
    await manager.setPrimaryChildPreference.mutate({ deviceId: this.id, primaryChildPreference })
    this.ctx.logger.info('Homematic folded device dropped its absorbed child from the preference', {
      tags: { deviceId: this.id },
      meta: { address: this.address, primaryChildPreference },
    })
  }

  /**
   * Persist the actuator facts the fold is built from, while the live device is read
   * (planning#1445). Three outcomes of one read:
   *  - the facts are absent or differ: write the live ones, UNCONFIRMED (this read wrote them,
   *    so it cannot also vouch for them);
   *  - the facts agree and name at least one actuator, but no earlier read confirmed them:
   *    this is that second read, so write the confirmation (the rebuild then declares the fold and the forms);
   *  - nothing to say: no write.
   * A folded device refreshes only the absorbed actuator's capabilities (a battery gained or
   * lost). A real change rebuilds this instance, whose reconcile then finds the facts current.
   */
  private async persistActuatorFacts(hmDevice: HmDevice): Promise<void> {
    const stored = this.config.values.actuators
    const live = hmActuatorFactsOf(this.liveSpecs(hmDevice))
    const patch = this.folded
      ? this.refreshedAbsorbedPatch(stored, live)
      : this.nextFactsPatch(stored, live)
    if (patch === null) return
    await this.ctx.devices.applyDerivedSpec(this.id, { config: patch })
    this.ctx.logger.info('Homematic container persisted its actuator facts', {
      tags: { deviceId: this.id },
      meta: { address: this.address, patch: Object.keys(patch), actuators: live.map((f) => f.key) },
    })
  }

  private nextFactsPatch(
    stored: readonly HmActuatorFact[] | undefined,
    live: readonly HmActuatorFact[],
  ): ActuatorFactsPatch | null {
    if (stored === undefined) {
      return live.length > 0 ? { actuators: live, actuatorsConfirmed: false } : null
    }
    if (!sameActuatorFacts(stored, live)) return { actuators: live, actuatorsConfirmed: false }
    if (live.length > 0 && this.config.values.actuatorsConfirmed !== true) {
      return { actuatorsConfirmed: true }
    }
    return null
  }

  private refreshedAbsorbedPatch(
    stored: readonly HmActuatorFact[] | undefined,
    live: readonly HmActuatorFact[],
  ): ActuatorFactsPatch | null {
    const key = this.foldedKey()
    const kept = stored?.find((fact) => fact.key === key)
    const now = live.find((fact) => fact.key === key)
    if (stored === undefined || kept === undefined || now === undefined) return null
    const same =
      kept.capabilities.length === now.capabilities.length &&
      kept.capabilities.every((cap, index) => cap === now.capabilities[index])
    if (same) return null
    return {
      actuators: stored.map((fact) =>
        fact.key === key ? { ...fact, capabilities: now.capabilities } : fact,
      ),
    }
  }

  /**
   * Children adopted before the battery cap existed persist `capabilities`
   * without it, and the kernel persists an accessory spec only on first spawn:
   * re-apply the derived capabilities so such a child gains `battery`.
   */
  private async migrateChildBattery(hmDevice: HmDevice): Promise<void> {
    const devices = this.ctx.devices
    const custom =
      this.facade?.customEntities()?.filter((entity) => entity.device === this.address) ?? []
    const children = await devices.getChildren(this.id)
    for (const spec of this.childSpecsOf(hmDevice)) {
      const child = children.find((candidate) => candidate.stableId.endsWith(`-${spec.key}`))
      if (child === undefined) continue
      await migrateBatteryConfig({
        devices,
        logger: this.ctx.logger,
        hmDevice,
        customEntities: custom,
        deviceId: child.id,
        specKey: spec.key,
      })
    }
  }

  private async stampPrimaryPreference(hmDevice: HmDevice): Promise<void> {
    const manager = this.ctx.api?.deviceManager
    if (manager === undefined) return
    const custom =
      this.facade?.customEntities()?.filter((entity) => entity.device === this.address) ?? []
    const declared = hmPrimaryChildKeys(deriveHmEntitySpecs(hmDevice, custom))
    const keys = preferenceToStamp(this.ctx.deviceMeta.primaryChildPreference, declared)
    if (keys === null) return
    await manager.setPrimaryChildPreference.mutate({
      deviceId: this.id,
      primaryChildPreference: keys,
    })
    this.ctx.logger.info('Homematic container stamped its primary child', {
      tags: { deviceId: this.id },
      meta: { address: this.address, primaryChildPreference: keys },
    })
  }

  private async refreshActuatorNames(hmDevice: HmDevice): Promise<void> {
    const manager = this.ctx.api?.deviceManager
    if (manager === undefined) return
    const specs = this.childSpecsOf(hmDevice).filter((spec) => spec.key.startsWith('act-'))
    if (this.actuatorCount(hmDevice) < 2) return
    const children = await manager.getChildren.query({ parentDeviceId: this.id })
    for (const spec of specs) {
      const child = children.find((candidate) => candidate.stableId.endsWith(`-${spec.key}`))
      if (child === undefined) continue
      const meta = await manager.loadMeta.query({ deviceId: child.id })
      if (meta === null) continue
      const channelAddress = spec.key.slice('act-'.length)
      const desired = this.actuatorName(hmDevice, spec)
      const decision = actuatorNameWrite({
        currentName: meta.name,
        userNamed: meta.userNamed,
        desiredName: desired,
        legacyAutoName: legacyActuatorName(this.name, channelAddress),
        fallbackAutoName: multiActuatorChildName({
          containerName: this.name,
          channelName: null,
          channelIndex: channelIndexFromAddress(channelAddress),
        }),
        stableId: child.stableId,
      })
      if (decision.kind === 'keep') continue
      await manager.setName.mutate({
        deviceId: child.id,
        name: decision.name,
        ...(decision.stampUserNamed ? {} : { stampUserNamed: false }),
      })
      this.ctx.logger.info('Homematic actuator child took its channel name', {
        tags: { deviceId: child.id },
        meta: { address: this.address, channel: channelAddress, name: decision.name },
      })
    }
  }

  // ── spec assembly ───────────────────────────────────────────────────────

  /** Wrap one {@link HmEntitySpec} into an accessory-child spec, stamping the
   *  CCU `address` + integration FK onto config and the container link
   *  + integration + type/role onto meta. */
  private childSpec(spec: HmEntitySpec, nameOverride?: string): AccessoryChildSpec {
    const role = spec.role !== null ? String(spec.role) : undefined
    const meta: AccessoryChildSpec['meta'] = {
      type: spec.deviceType,
      name: nameOverride ?? spec.name,
      linkDeviceId: this.id,
      integrationId: this.integrationId,
      ...(role !== undefined ? { role } : {}),
    }
    const config: Record<string, unknown> = {
      ...spec.config,
      address: this.address,
      integrationId: this.integrationId,
    }
    return {
      stableIdSuffix: spec.key,
      meta,
      config,
      factory: hmChildFactoryForSpec(spec),
    }
  }
}
