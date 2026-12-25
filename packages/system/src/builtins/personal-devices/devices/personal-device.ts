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
import { ownerSinceInChain } from '../../../auth/position-owner-since.js'
import { personalDeviceSchema } from '../config.js'
import type {
  PersonalDeviceHandle,
  PersonalDeviceSnapshot,
  PersonalReportOutcome,
} from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import {
  batteryStatusOf,
  networkLinkStatusOf,
  newReadings,
  readingValue,
  readingsCarriedBy,
} from '../personal-device-state.js'
import { LivePosition } from './live-position.js'
import { personalReadingChildren } from './personal-reading-children.js'
import { positionAccessSections } from './position-access-section.js'

const LOCATION_CAP = locationCapability.name
const BATTERY_CAP = batteryCapability.name
const NETWORK_CAP = networkLinkCapability.name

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
  private readonly position: LivePosition

  constructor(ctx: DeviceContext) {
    const cfg = personalDeviceSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, personalDeviceSchema, {
      type: DeviceType.PersonalDevice,
      role: roleOfKind(cfg.kind),
    })
    void this.updateSourceInfo({ id: cfg.installationId, system: 'personal-device' })
    this.position = new LivePosition({
      deviceId: this.id,
      logger: this.ctx.logger,
      read: () => this.runtimeState.getCapState<LocationStatus>(LOCATION_CAP),
      write: (status, now) =>
        this.runtimeState.setCapState(LOCATION_CAP, { ...status, lastFetchedAt: now }),
      record: (samples) =>
        this.ctx.api.deviceHistory.recordCapSamples.mutate({
          deviceId: this.id,
          capName: LOCATION_CAP,
          samples: [...samples],
        }),
      ownerSince: () =>
        ownerSinceInChain(
          (deviceId) => this.ctx.api.deviceManager.getDevice.query({ deviceId }),
          this.id,
        ),
      dropNetworkNameBefore: (since) => this.dropNetworkNameBefore(since),
      trailRecorded: () => personalDeviceRegistry.trailRecorded(this.id),
    })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.registerCaps()
    personalDeviceRegistry.addDevice(this)
    // The owner may have changed while this process was down.
    void this.dropFormerOwnerPosition()
  }

  /** Also the shutdown of the provider: it decommissions every device through here. */
  override async removeDevice(): Promise<void> {
    this.position.dispose()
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

  dropFormerOwnerPosition(): Promise<boolean> {
    return this.position.dropFormerOwner()
  }

  /**
   * The name of a Wi-Fi says where the phone was. Only the name goes: a `type` that went to
   * `unknown` and back would read as a change of link to an automation.
   */
  private dropNetworkNameBefore(since: number): void {
    const link = this.runtimeState.getCapState<NetworkLinkStatus>(NETWORK_CAP)
    if (link?.ssid === undefined || link.lastUpdated >= since) return
    const { ssid: _forgotten, ...rest } = link
    this.runtimeState.setCapState(NETWORK_CAP, rest)
    this.ctx.logger.info("personal device Wi-Fi name forgotten: it was a former owner's", {
      tags: { deviceId: this.id },
    })
  }

  async applyReport(
    report: PersonalDeviceReportInput,
    now: number,
  ): Promise<PersonalReportOutcome> {
    const trail = await this.position.apply(report.locations, now)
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
