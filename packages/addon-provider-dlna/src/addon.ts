import {
  type AddonInitResult,
  BaseDeviceProvider,
  type ConfigUISchema,
  type CreateDeviceOrigin,
  type CreateDeviceSpec,
  type DeviceConstructor,
  type DeviceSummary,
  DeviceType,
  type DiscoveryCandidate,
  type DiscoveryHit,
  type DiscoveryMode,
  type DiscoverySubject,
  errMsg,
  type IDevice,
  integrationInstancesCapability,
} from '@dominevo/types'
import { dlnaDeviceConfigSchema } from './config.js'
import { DlnaPlayerDevice } from './devices/dlna-player-device.js'
import {
  dlnaDiscoveryModes,
  readSightings,
  type SeenRenderer,
  sightingsOf,
  stableIdOf,
} from './discovery.js'
import { buildDlnaInstances, dlnaConnectionsEntryKind, dlnaRecordKinds } from './instances.js'
import { descriptionUrl } from './upnp/address.js'
import { normalizeUdn } from './upnp/description.js'

/**
 * DLNA device-provider addon. Renderers are found over SSDP (the scan engine searches and listens,
 * this addon reads who answered) and each adopted one is a `MediaPlayer` device. The stable id is the
 * renderer's own id (UDN), so a TV that changes address stays the device it is.
 */
export class DlnaProviderAddon extends BaseDeviceProvider {
  protected readonly addonId = 'provider-dlna'
  protected readonly providerName = 'DLNA'
  protected override readonly findsOnNetwork: readonly DiscoverySubject[] = ['video-player']
  private instances: ReturnType<typeof buildDlnaInstances> | undefined
  /** The announced name of a renderer being adopted, read once by `onCreateDevice`. */
  private readonly pendingNames = new Map<string, string>()
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.MediaPlayer]: DlnaPlayerDevice,
  }

  constructor() {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult> {
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())
    const records = this.ctx.records
    if (records === undefined)
      throw new Error('provider-dlna: ctx.records is required (hub-only addon)')
    await records.declare(dlnaRecordKinds)
    this.instances = buildDlnaInstances(records)
    this.declareRegistrySwitch({
      kind: dlnaConnectionsEntryKind,
      initialBody: (name) => ({ name }),
    })
    return {
      providers: [
        ...regs,
        { capability: integrationInstancesCapability, provider: this.instances.toProvider() },
      ],
    }
  }

  // ── Discovery: the engine searches and listens; this reads who it heard ─

  override async supportsDiscovery(): Promise<boolean> {
    return true
  }

  override async getDiscoveryModes(): Promise<readonly DiscoveryMode[]> {
    return dlnaDiscoveryModes()
  }

  override async classifyDiscoveryHits(input: {
    hits: readonly DiscoveryHit[]
    params?: Record<string, unknown>
  }): Promise<readonly DiscoveryCandidate[]> {
    const devices = (await this.ctx.kernel.devices?.getAll()) ?? []
    const known = new Map(devices.map((d) => [d.stableId, d]))
    const seen = await readSightings(
      sightingsOf(input.hits, this.ctx.logger),
      (udn) => known.has(stableIdOf(udn)),
      this.ctx.logger,
    )
    // One renderer heard at two addresses is one candidate, at the address heard last.
    const byId = new Map<string, readonly SeenRenderer[]>()
    for (const one of seen)
      byId.set(one.candidate.stableId, [...(byId.get(one.candidate.stableId) ?? []), one])
    return Promise.all(
      [...byId.entries()].flatMap(([stableId, sightings]) => {
        const last = sightings.at(-1)
        if (last === undefined) return []
        const device = known.get(stableId)
        return [device === undefined ? last.candidate : this.reportKnown(device, sightings, last)]
      }),
    )
  }

  /** A renderer already adopted keeps its device, gets the address, and is not proposed again. */
  private async reportKnown(
    device: IDevice,
    sightings: readonly SeenRenderer[],
    last: SeenRenderer,
  ): Promise<DiscoveryCandidate> {
    if (device instanceof DlnaPlayerDevice) {
      const { location } = device.config.values
      const isPresent = (one: SeenRenderer): boolean => one.config.location === location
      try {
        // The present address first: another one counts only when that one is dead.
        for (const one of [
          ...sightings.filter(isPresent),
          ...sightings.filter((s) => !isPresent(s)),
        ])
          await device.seenAt(one.config)
      } catch (err) {
        this.ctx.logger.warn('dlna renderer address not updated', {
          tags: { deviceId: device.id },
          meta: { error: errMsg(err) },
        })
      }
    }
    return {
      ...last.candidate,
      alreadyOnboarded: true,
      onboardedDeviceId: device.id,
      onboardedName: device.name,
    }
  }

  /** The renderer's id is its identity, so one renderer is one device whatever its address. */
  protected override generateStableId(_type: DeviceType, config?: Record<string, unknown>): string {
    const udn = config?.['udn']
    if (typeof udn !== 'string' || normalizeUdn(udn) === '')
      throw new Error('provider-dlna: a renderer needs a udn')
    return stableIdOf(normalizeUdn(udn))
  }

  override async adoptDiscoveredDevice(input: {
    candidate: DiscoveryCandidate
    integrationId?: string
  }): Promise<DeviceSummary> {
    const config = dlnaDeviceConfigSchema.parse(input.candidate.prefilledConfig)
    if (descriptionUrl(config.location, config.host) === null)
      throw new Error('provider-dlna: the description must be plain HTTP on the renderer itself')
    const stableId = this.generateStableId(DeviceType.MediaPlayer, config)
    const existing = (await this.ctx.kernel.devices?.getAll())?.find((d) => d.stableId === stableId)
    if (existing !== undefined) {
      this.ctx.logger.info('dlna renderer already adopted', { tags: { deviceId: existing.id } })
      return this.toSummary(existing)
    }
    this.pendingNames.set(config.udn, input.candidate.suggestedName)
    try {
      return await this.createDevice({
        type: DeviceType.MediaPlayer,
        config,
        ...(input.integrationId !== undefined ? { integrationId: input.integrationId } : {}),
      })
    } finally {
      this.pendingNames.delete(config.udn)
    }
  }

  // ── Manual creation: not offered — a renderer is found by the scan ──────

  override async supportsManualCreation(): Promise<boolean> {
    return false
  }

  protected async onGetCreationSchema(): Promise<ConfigUISchema | null> {
    return null
  }

  protected async onCreateDevice(
    type: DeviceType,
    config: Record<string, unknown>,
    origin: CreateDeviceOrigin = {},
  ): Promise<CreateDeviceSpec> {
    if (type !== DeviceType.MediaPlayer)
      throw new Error(`provider-dlna: cannot create a "${type}" device`)
    const parsed = dlnaDeviceConfigSchema.parse(config)
    return {
      meta: {
        type: DeviceType.MediaPlayer,
        name: this.pendingNames.get(parsed.udn) ?? parsed.model ?? 'DLNA',
        // With none given the device is registered without an owner: which one it gets is the hub's.
        ...(origin.integrationId !== undefined ? { integrationId: origin.integrationId } : {}),
      },
      config: parsed,
    }
  }
}
