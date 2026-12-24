import {
  BaseDevice,
  DeviceFeature,
  DeviceRole,
  DeviceType,
  NETWORK_LINK_UNKNOWN,
  type AccessoryChildSpec,
  type BatteryStatus,
  type ConfigUISchemaWithValues,
  type DeviceContext,
  type InferNativeProvider,
  type LocationStatus,
  type NetworkLinkStatus,
  type PersonalDeviceKind,
  type PersonalDeviceRegisterInput,
  type PersonalDeviceReportInput,
  batteryCapability,
  emptyLocationStatus,
  locationCapability,
  networkLinkCapability,
} from '@dominevo/types'
import { personalDeviceSchema } from '../config.js'
import type {
  PersonalDeviceHandle,
  PersonalDeviceSnapshot,
  PersonalReportOutcome,
  TrailOutcome,
} from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import {
  planLocationBatch,
  batteryStatusOf,
  networkLinkStatusOf,
  newReadings,
  readingValue,
  readingsCarriedBy,
} from '../personal-device-state.js'
import { personalReadingChildren } from './personal-reading-children.js'
import { positionAccessSections } from './position-access-section.js'

const LOCATION_CAP = locationCapability.name
const BATTERY_CAP = batteryCapability.name
const NETWORK_CAP = networkLinkCapability.name

/**
 * Refusals that say "not now", not "never": the newest stored point could not be read, or the
 * history has not learnt this device's type yet (a personal device always has a real one).
 */
const TEMPORARY_REFUSALS: ReadonlySet<string> = new Set(['unverifiable', 'not-a-real-device'])

/**
 * How long a history that cannot take the trail holds the live position back. Past it the phone
 * moves on the map without its trail: a position hours old is worse than a gap in the past.
 */
export const TRAIL_FAILURE_GRACE_MS: number = 3 * 60_000

const BATTERY_UNKNOWN: BatteryStatus = {
  level: null,
  charging: 'unknown',
  sleeping: false,
  lastUpdated: 0,
}

const KIND_ROLES: Readonly<Record<PersonalDeviceKind, DeviceRole>> = {
  phone: DeviceRole.PersonalPhone,
  tablet: DeviceRole.PersonalTablet,
  'e-reader': DeviceRole.PersonalEReader,
  watch: DeviceRole.PersonalWatch,
  other: DeviceRole.PersonalOther,
}

/** The device role a kind stands for (the kind is the role, D1080). */
export function roleOfKind(kind: PersonalDeviceKind): DeviceRole {
  return KIND_ROLES[kind]
}

/**
 * A phone, tablet, e-reader or watch that the app registered for its signed-in user. Everything
 * on it is what the app last REPORTED: the position, the battery and the network link, plus an
 * accessory child per optional reading the app has ever sent. Nothing is polled, and a slice the
 * app never filled stays unknown, never 0 (D393).
 */
export class PersonalDevice
  extends BaseDevice<typeof personalDeviceSchema>
  implements PersonalDeviceHandle
{
  readonly features: readonly DeviceFeature[] = []
  /** Since when the history takes no trail of this phone; null = it took the last one. */
  private trailFailingSince: number | null = null
  private trailLossLogged = false

  constructor(ctx: DeviceContext) {
    const cfg = personalDeviceSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, personalDeviceSchema, {
      type: DeviceType.PersonalDevice,
      role: roleOfKind(cfg.kind),
    })
    void this.updateSourceInfo({ id: cfg.installationId, system: 'personal-device' })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.registerCaps()
    personalDeviceRegistry.addDevice(this)
  }

  override async removeDevice(): Promise<void> {
    personalDeviceRegistry.removeDevice(this.id)
    await super.removeDevice()
  }

  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    return personalReadingChildren(
      { name: this.name, deviceId: this.id },
      this.config.get('readings'),
    )
  }

  get deviceId(): number {
    return this.id
  }

  snapshot(): PersonalDeviceSnapshot {
    return {
      installationId: this.config.get('installationId'),
      userId: this.config.get('userId'),
      name: this.name,
      kind: this.config.get('kind'),
      model: this.config.get('model'),
      appVersion: this.config.get('appVersion'),
      lastReportAt: this.config.get('lastReportAt'),
      pairedWith: this.config.get('pairedWith'),
      positionAccess: this.config.get('positionAccess'),
    }
  }

  /** Read-only: what the phone said of itself. Nothing on it is saved from the page. */
  override getSettingsUISchema(): ConfigUISchemaWithValues {
    return {
      sections: positionAccessSections(this.config.get('kind'), this.config.get('positionAccess')),
    }
  }

  async refreshInfo(input: PersonalDeviceRegisterInput): Promise<void> {
    await this.config.setAll({
      kind: input.kind,
      model: input.model,
      osName: input.osName,
      osVersion: input.osVersion,
      appVersion: input.appVersion,
    })
  }

  async pairWith(phoneId: number, installationId: string): Promise<void> {
    await this.config.setAll({ installationId, pairedWith: phoneId, lastReportAt: null })
    void this.updateSourceInfo({ id: installationId })
  }

  /** The phone this watch is paired with is now another record of the same phone (planning#1301). */
  async repointPairedWith(phoneId: number): Promise<void> {
    await this.config.setAll({ pairedWith: phoneId })
  }

  async rebind(installationId: string): Promise<void> {
    await this.config.setAll({ installationId, lastReportAt: null })
    void this.updateSourceInfo({ id: installationId })
  }

  async applyReport(
    report: PersonalDeviceReportInput,
    now: number,
  ): Promise<PersonalReportOutcome> {
    const trail = await this.applyLocations(report.locations, now)
    if (report.battery !== undefined) {
      this.runtimeState.setCapState(BATTERY_CAP, batteryStatusOf(report.battery, now))
    }
    if (report.network !== undefined) {
      this.runtimeState.setCapState(NETWORK_CAP, networkLinkStatusOf(report.network, now))
    }

    const carried = readingsCarriedBy(report)
    const seen = this.config.get('readings')
    const fresh = newReadings(seen, carried)
    await this.config.setAll({
      lastReportAt: now,
      ...(fresh.length > 0 ? { readings: [...seen, ...fresh] } : {}),
      ...(report.positionAccess !== undefined ? { positionAccess: report.positionAccess } : {}),
    })
    // The accessory list follows the stored readings: re-run the reconcile once, on the first sight.
    if (fresh.length > 0) await this.reprobe()
    this.pushReadings(report, carried, now)
    return { ...trail, newReadings: fresh }
  }

  /**
   * The trail goes to the device history FIRST, each fix at its own `fixAt`; then the live state
   * moves once, to the newest fix. In the other order the live change (stamped at report time)
   * would be the newest point of the series and the older fixes would be refused as out of order.
   * A history that cannot take the trail NOW stops the live position too: moved, it would make the
   * same fixes stale and the phone's next report could not bring them back (planning#1317). That
   * holds for {@link TRAIL_FAILURE_GRACE_MS}; past it the position moves and those fixes are lost.
   */
  private async applyLocations(
    locations: PersonalDeviceReportInput['locations'],
    now: number,
  ): Promise<Omit<PersonalReportOutcome, 'newReadings'>> {
    if (locations === undefined) {
      return {
        trail: 'none',
        locationsIgnored: null,
        locationsApplied: 0,
        locationsSorted: false,
      }
    }
    const plan = planLocationBatch(
      locations,
      this.runtimeState.getCapState<LocationStatus>(LOCATION_CAP),
      now,
    )
    const newest = plan.applied[plan.applied.length - 1]
    const trail =
      newest === undefined
        ? 'none'
        : this.boundedOutcome(await this.recordTrail(plan.applied, now), now)
    if (newest !== undefined && trail !== 'not-recorded') {
      this.runtimeState.setCapState(LOCATION_CAP, { ...newest, lastFetchedAt: now })
    }
    return {
      trail,
      locationsIgnored:
        plan.stale + plan.future > 0 ? { stale: plan.stale, future: plan.future } : null,
      locationsApplied: trail === 'not-recorded' ? 0 : plan.applied.length,
      locationsSorted: plan.sorted,
    }
  }

  /** `not-recorded` for a bounded time only: after it the fixes are given up, and that is said once. */
  private boundedOutcome(trail: TrailOutcome, now: number): TrailOutcome {
    if (trail !== 'not-recorded') {
      this.trailFailingSince = null
      this.trailLossLogged = false
      return trail
    }
    const since = this.trailFailingSince ?? now
    this.trailFailingSince = since
    if (now - since < TRAIL_FAILURE_GRACE_MS) return trail
    if (!this.trailLossLogged) {
      this.trailLossLogged = true
      this.ctx.logger.warn(
        'personal device location trail is losing points: the history takes none, the live position moves without it',
        { tags: { deviceId: this.id }, meta: { failingForMs: now - since } },
      )
    }
    return 'refused'
  }

  private async recordTrail(fixes: readonly LocationStatus[], now: number): Promise<TrailOutcome> {
    const samples = fixes.flatMap((fix) =>
      fix.fixAt === null ? [] : [{ at: fix.fixAt, slice: { ...fix, lastFetchedAt: now } }],
    )
    if (samples.length === 0) return 'none'
    try {
      const result = await this.ctx.api.deviceHistory.recordCapSamples.mutate({
        deviceId: this.id,
        capName: LOCATION_CAP,
        samples,
      })
      if (result.refused.length > 0 || result.accepted < samples.length) {
        const byReason: Record<string, number> = {}
        for (const refusal of result.refused) {
          byReason[refusal.reason] = (byReason[refusal.reason] ?? 0) + refusal.count
        }
        this.ctx.logger.warn('personal device location trail refused by the history', {
          tags: { deviceId: this.id },
          meta: { sent: samples.length, accepted: result.accepted, refused: byReason },
        })
      }
      if (result.accepted > 0 || result.refused.length === 0) return 'recorded'
      return result.refused.some((refusal) => TEMPORARY_REFUSALS.has(refusal.reason))
        ? 'not-recorded'
        : 'refused'
    } catch (err: unknown) {
      this.ctx.logger.warn('personal device location trail not recorded in the history', {
        tags: { deviceId: this.id },
        meta: { fixes: samples.length, error: err instanceof Error ? err.message : String(err) },
      })
      return 'not-recorded'
    }
  }

  private pushReadings(
    report: PersonalDeviceReportInput,
    carried: ReturnType<typeof readingsCarriedBy>,
    now: number,
  ): void {
    for (const kind of carried) {
      const value = readingValue(report, kind)
      if (value === undefined) continue
      const sink = personalDeviceRegistry.reading(this.id, kind)
      if (sink === null) {
        this.ctx.logger.warn('personal device reading dropped: its accessory is not there', {
          tags: { deviceId: this.id },
          meta: { reading: kind },
        })
        continue
      }
      sink.write(value, now)
    }
  }

  private seed<T extends Record<string, unknown>>(cap: string, cold: T): void {
    // The caps are restored across a restart: seed only a slice nothing has written yet.
    if (this.runtimeState.getCapState<T>(cap) === undefined) {
      this.runtimeState.setCapState(cap, cold)
    }
  }

  private registerCaps(): void {
    const location: InferNativeProvider<typeof locationCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<LocationStatus>(LOCATION_CAP) ?? emptyLocationStatus(),
    }
    this.ctx.registerNativeCap(locationCapability, location)
    this.seed(LOCATION_CAP, { ...emptyLocationStatus(), lastFetchedAt: 0 })

    const battery: InferNativeProvider<typeof batteryCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<BatteryStatus>(BATTERY_CAP) ?? BATTERY_UNKNOWN,
    }
    this.ctx.registerNativeCap(batteryCapability, battery)
    this.seed(BATTERY_CAP, BATTERY_UNKNOWN)

    const network: InferNativeProvider<typeof networkLinkCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<NetworkLinkStatus>(NETWORK_CAP) ?? NETWORK_LINK_UNKNOWN,
    }
    this.ctx.registerNativeCap(networkLinkCapability, network)
    this.seed(NETWORK_CAP, NETWORK_LINK_UNKNOWN)
  }
}
