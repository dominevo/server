import {
  type AddonInitResult,
  BaseDeviceProvider,
  integrationInstancesCapability,
  type ConfigUISchema,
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
  normaliseIdentifiers,
} from '@dominevo/types'
import { chromecastDeviceConfigSchema } from './config.js'
import { ChromecastPlayerDevice } from './devices/chromecast-player-device.js'
import { castDiscoveryModes, classifyCastHits } from './discovery.js'
import { type ReadReceiverMac, readReceiverMac, receiverIdentity } from './identity.js'
import {
  buildChromecastInstances,
  chromecastConnectionsEntryKind,
  chromecastRecordKinds,
} from './instances.js'

/**
 * Cast-receiver device-provider addon. Receivers are found over mDNS (the scan engine browses, this
 * addon classifies the hits) and each adopted receiver is one `MediaPlayer` device. The stable id is
 * the receiver's own id, so adopting the same receiver twice returns the device it already has.
 */
export class ChromecastProviderAddon extends BaseDeviceProvider {
  protected readonly addonId = 'provider-chromecast'
  protected readonly providerName = 'Chromecast'
  protected override readonly findsOnNetwork: readonly DiscoverySubject[] = ['video-player']
  private instances: ReturnType<typeof buildChromecastInstances> | undefined
  /** The announced name of a receiver being adopted, read once by `onCreateDevice`. */
  private readonly pendingNames = new Map<string, string>()
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.MediaPlayer]: ChromecastPlayerDevice,
  }

  /** The MAC of each receiver that told it. It never changes, and receivers announce themselves often. */
  private readonly macs = new Map<string, string>()

  constructor(private readonly readMac: ReadReceiverMac = readReceiverMac) {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult> {
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())
    const records = this.ctx.records
    if (records === undefined)
      throw new Error('provider-chromecast: ctx.records is required (hub-only addon)')
    await records.declare(chromecastRecordKinds)
    this.instances = buildChromecastInstances(records)
    this.declareRegistrySwitch({
      kind: chromecastConnectionsEntryKind,
      initialBody: (name) => ({ name }),
    })
    return {
      providers: [
        ...regs,
        {
          capability: integrationInstancesCapability,
          provider: this.instances.toProvider(),
        },
      ],
    }
  }

  // ── Discovery: one mDNS browse; the engine hands back the hits ──────────

  override async supportsDiscovery(): Promise<boolean> {
    return true
  }

  override async getDiscoveryModes(): Promise<readonly DiscoveryMode[]> {
    return castDiscoveryModes()
  }

  override async classifyDiscoveryHits(input: {
    hits: readonly DiscoveryHit[]
    params?: Record<string, unknown>
  }): Promise<readonly DiscoveryCandidate[]> {
    const candidates = classifyCastHits(input.hits, this.ctx.logger)
    await this.refreshKnownReceivers(candidates)
    return Promise.all(candidates.map((candidate) => this.identified(candidate)))
  }

  private async identified(candidate: DiscoveryCandidate): Promise<DiscoveryCandidate> {
    const config = chromecastDeviceConfigSchema.parse(candidate.prefilledConfig)
    const { identifiers } = normaliseIdentifiers(
      receiverIdentity(config, await this.macOf(config.castId, config.host)),
    )
    return { ...candidate, identifiers }
  }

  private async macOf(castId: string, host: string): Promise<string | null> {
    const told = this.macs.get(castId)
    if (told !== undefined) return told
    try {
      const mac = await this.readMac(host)
      if (mac !== null) this.macs.set(castId, mac)
      return mac
    } catch (err) {
      this.ctx.logger.info('cast receiver found without its MAC', {
        meta: { castId, host, error: errMsg(err) },
      })
      return null
    }
  }

  /** A receiver already adopted that shows up at a new address keeps its device and gets the address. */
  private async refreshKnownReceivers(candidates: readonly DiscoveryCandidate[]): Promise<void> {
    const devices = (await this.ctx.kernel.devices?.getAll()) ?? []
    for (const candidate of candidates) {
      const known = devices.find((d) => d.stableId === candidate.stableId)
      if (!(known instanceof ChromecastPlayerDevice)) {
        if (known !== undefined) {
          this.ctx.logger.debug('cast sighting skipped: the device is not a cast player', {
            tags: { deviceId: known.id },
          })
        }
        continue
      }
      const seen = chromecastDeviceConfigSchema.safeParse(candidate.prefilledConfig)
      if (!seen.success) {
        this.ctx.logger.debug('cast sighting skipped: config does not parse', {
          tags: { deviceId: known.id },
        })
        continue
      }
      try {
        await known.updateReceiverAddress(seen.data)
      } catch (err) {
        this.ctx.logger.warn('cast receiver address not updated', {
          tags: { deviceId: known.id },
          meta: { err: err instanceof Error ? err.message : String(err) },
        })
      }
    }
  }

  /** The receiver's id is its identity, so one receiver is one device whatever its address. */
  protected override generateStableId(_type: DeviceType, config?: Record<string, unknown>): string {
    const castId = config?.['castId']
    if (typeof castId !== 'string' || castId.length === 0) {
      throw new Error('provider-chromecast: a receiver needs a castId')
    }
    return `cast:${castId}`
  }

  override async adoptDiscoveredDevice(input: {
    candidate: DiscoveryCandidate
  }): Promise<DeviceSummary> {
    const config = chromecastDeviceConfigSchema.parse(input.candidate.prefilledConfig)
    const stableId = this.generateStableId(DeviceType.MediaPlayer, config)
    const existing = (await this.ctx.kernel.devices?.getAll())?.find((d) => d.stableId === stableId)
    if (existing !== undefined) {
      this.ctx.logger.info('cast receiver already adopted', {
        tags: { deviceId: existing.id },
        meta: { castId: config.castId },
      })
      return this.toSummary(existing)
    }
    this.pendingNames.set(config.castId, input.candidate.suggestedName)
    try {
      return await this.createDevice({ type: DeviceType.MediaPlayer, config })
    } finally {
      this.pendingNames.delete(config.castId)
    }
  }

  // ── Manual creation: not offered — a receiver is found by the scan ──────

  override async supportsManualCreation(): Promise<boolean> {
    return false
  }

  protected async onGetCreationSchema(): Promise<ConfigUISchema | null> {
    return null
  }

  protected async onCreateDevice(
    type: DeviceType,
    config: Record<string, unknown>,
  ): Promise<CreateDeviceSpec> {
    if (type !== DeviceType.MediaPlayer) {
      throw new Error(`provider-chromecast: cannot create a "${type}" device`)
    }
    const parsed = chromecastDeviceConfigSchema.parse(config)
    return {
      meta: {
        type: DeviceType.MediaPlayer,
        name: this.pendingNames.get(parsed.castId) ?? parsed.model ?? 'Chromecast',
      },
      config: parsed,
    }
  }
}
