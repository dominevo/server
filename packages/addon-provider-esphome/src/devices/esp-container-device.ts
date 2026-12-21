import { z } from 'zod'
import {
  BaseDevice,
  buildDeviceAdminUrl,
  deviceAdminLinkCapability,
  type InferNativeProvider,
  DeviceFeature,
  DeviceRole,
  DeviceType,
  errMsg,
  type AccessoryChildSpec,
  type DeviceContext,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { childConfigFor, childFactoryFor, deviceTypeOf, roleOf } from '../esphome-child-spec.js'
import { planBoard, type ChildPlan } from '../esphome-entity-spec.js'
import { espIrOverrides } from '../esphome-ir-overrides.js'
import { planIrServices, type IrServicePlan } from '../esphome-ir-plan.js'
import { espBoardIdentifiers } from '../esphome-identifiers.js'
import { espLinkHub } from '../esphome-link-hub.js'
import { EspIrTransmitterDevice } from './esp-ir-transmitter-device.js'

/**
 * Persisted config of a board container. One board = one container; its
 * children are derived from the board's own entity list on every connect, so
 * nothing about them is persisted here.
 */
export const espContainerSchema = z.object({
  brokerId: z.string().min(1),
  integrationId: z.string().optional(),
  /** Adoption provenance, read by the offline filter and the cascade-remove. */
  system: z.literal('esphome').optional(),
  /** The board's own name, for the candidate list and the resync check. */
  boardName: z.string().optional(),
  /**
   * The board row (esphome-integration-boards) is the source of truth for the
   * address; these copies only serve the offline Web UI link and may lag it.
   * `lastAddress` is the address the last live session used.
   */
  lastAddress: z.string().optional(),
  /** The `web_server` port the board reported on its last connect; 0 when it runs none. */
  webServerPort: z.number().int().min(0).optional(),
  /** The board's `.local` name, from its node name. */
  mdnsName: z.string().optional(),
})

export type EspContainerConfig = z.infer<typeof espContainerSchema>

/**
 * The parent device of one ESPHome board. It owns no control cap itself: it
 * declares {@link getAccessoryChildren} and the kernel spawns and reconciles one
 * child per mapped entity (switch, light, sensor, power meter...). The children
 * come from the live link, so a container restored while the board is
 * unreachable spawns nothing and prunes nothing (see {@link onProbe}).
 */
export class EspContainerDevice extends BaseDevice<typeof espContainerSchema> {
  readonly features: readonly DeviceFeature[] = [DeviceFeature.Resyncable]

  private readonly brokerId: string
  private readonly integrationId: string | undefined
  /** False until the kernel has finished the registration reconcile (onActivate). */
  private registrationSettled = false
  /** A connect arrived while that reconcile was still spawning children. */
  private connectDuringRegistration = false
  /** Overlapping reconciles would register the same child twice. */
  private reconcileChain: Promise<void> = Promise.resolve()
  /** The last identity declaration sent, so a reconnect with the same board sends nothing. */
  private lastIdentityKey: string | null = null

  constructor(ctx: DeviceContext) {
    const cfg = espContainerSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, espContainerSchema, { type: DeviceType.Container })
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.ctx.registerNativeCap(deviceAdminLinkCapability, this.adminLinkProvider())
    this.brokerId = cfg.brokerId
    this.integrationId = cfg.integrationId
    this.online = espLinkHub.link(this.brokerId) !== null
    void this.updateSourceInfo({ id: this.brokerId, system: 'esphome' })
  }

  /**
   * The board's own web page. The host is the one the native-API session was
   * opened against, but the port is NOT the API port (6053): it is the
   * `web_server` port the board reports in its DeviceInfo, and 0 means the
   * board runs no web server. The URL carries no credentials (`noisePsk` and
   * the web_server login stay out of it; see `buildDeviceAdminUrl`).
   */
  private adminLinkProvider(): InferNativeProvider<typeof deviceAdminLinkCapability> {
    return {
      getAdminLink: async ({ deviceId }) => {
        if (deviceId !== this.id) {
          throw new Error(
            `EspContainerDevice: deviceId mismatch, expected ${this.id}, got ${deviceId}`,
          )
        }
        const info = this.knownEndpoint()
        if (info === null) {
          this.ctx.logger.debug('esphome admin link unavailable', {
            tags: { deviceId: this.id },
            meta: { reason: 'board-not-connected' },
          })
          return null
        }
        if (info.webserverPort <= 0) {
          this.ctx.logger.debug('esphome admin link unavailable', {
            tags: { deviceId: this.id },
            meta: { reason: 'board-has-no-web-server' },
          })
          return null
        }
        const built = buildDeviceAdminUrl({
          host: info.host,
          port: info.webserverPort === 80 ? null : info.webserverPort,
          scheme: 'http',
          path: '/',
        })
        if (!built.ok) {
          this.ctx.logger.debug('esphome admin link unavailable', {
            tags: { deviceId: this.id },
            meta: { reason: built.reason },
          })
          return null
        }
        return {
          url: built.url,
          label: 'Web UI',
          target: 'device' as const,
          host: info.host,
        }
      },
    }
  }

  /** The live session's address and web_server port, else the last ones a connect stored. */
  private knownEndpoint(): { readonly host: string; readonly webserverPort: number } | null {
    const live = espLinkHub.link(this.brokerId)?.info() ?? null
    if (live !== null) return { host: live.host, webserverPort: live.webserverPort }
    const host = this.config.get('lastAddress')
    if (host === undefined || host.length === 0) return null
    return { host, webserverPort: this.config.get('webServerPort') ?? 0 }
  }

  /** Remember what an offline link needs, only when it changed. */
  private async rememberEndpoint(): Promise<void> {
    const info = espLinkHub.link(this.brokerId)?.info() ?? null
    if (info === null) return
    const mdnsName = info.name.trim().length > 0 ? `${info.name.trim()}.local` : undefined
    const next = {
      lastAddress: info.host,
      webServerPort: info.webserverPort,
      ...(mdnsName !== undefined ? { mdnsName } : {}),
    }
    if (
      this.config.get('lastAddress') === next.lastAddress &&
      this.config.get('webServerPort') === next.webServerPort &&
      this.config.get('mdnsName') === mdnsName
    ) {
      return
    }
    await this.config.setAll(next)
  }

  /**
   * Stamp `feature-probe.lastProbedAt` only while the board is reachable. An
   * empty child list together with a stamped probe is how the kernel prunes
   * orphaned accessory children: a restore that races an unreachable board
   * would otherwise delete every child. Leaving the probe unstamped keeps that
   * gate closed; {@link onBoardConnected} completes it once registration has settled.
   */
  override async onProbe(): Promise<void> {
    if (espLinkHub.link(this.brokerId) === null) return
    await super.onProbe()
  }

  /**
   * The kernel calls this after its own registration reconcile. A connect that
   * landed during that reconcile is run now, so it cannot register the same
   * child a second time while the first spawn is still in flight.
   */
  override async onActivate(): Promise<void> {
    this.registrationSettled = true
    void this.declareBoardIdentity()
    if (!this.connectDuringRegistration) return
    this.connectDuringRegistration = false
    await this.reconcileBoard()
  }

  /** The board session connected. Deferred while registration is still spawning. */
  onBoardConnected(): void {
    void this.declareBoardIdentity()
    void this.rememberEndpoint().catch((err: unknown) => {
      this.ctx.logger.warn('esphome: storing the board address failed', {
        tags: { deviceId: this.id },
        meta: { brokerId: this.brokerId, error: errMsg(err) },
      })
    })
    if (!this.registrationSettled) {
      this.connectDuringRegistration = true
      return
    }
    void this.reconcileBoard().catch((err: unknown) => {
      this.ctx.logger.warn('esphome: board reconcile failed', {
        tags: { deviceId: this.id },
        meta: { brokerId: this.brokerId, error: errMsg(err) },
      })
    })
  }

  /** Re-read the live board and reconcile its children, after any reconcile already running. */
  reconcileBoard(): Promise<void> {
    if (!this.registrationSettled) {
      this.connectDuringRegistration = true
      return Promise.resolve()
    }
    const run = this.reconcileChain.then(() => this.reprobe())
    this.reconcileChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * Declare the MAC and node name the connected board reports (D1059). A board that is
   * not connected declares nothing; an unchanged declaration is not re-sent.
   */
  private async declareBoardIdentity(): Promise<void> {
    const declaration = espBoardIdentifiers(espLinkHub.link(this.brokerId)?.info() ?? null)
    if (declaration === null) return
    const key = JSON.stringify(declaration)
    if (key === this.lastIdentityKey) return
    this.lastIdentityKey = key
    const result = await this.declareIdentifiers(declaration.identifiers, {
      unread: declaration.unread,
    })
    if (result.outcome !== 'declared') this.lastIdentityKey = null
  }

  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const link = espLinkHub.link(this.brokerId)
    if (link === null) {
      this.ctx.logger.debug('esphome: board not connected; no children yet', {
        tags: { deviceId: this.id },
        meta: { brokerId: this.brokerId },
      })
      return []
    }
    const entityChildren = planBoard(link.entities()).map((plan) => this.childSpec(plan))
    const transmitters = planIrServices(link.listServices(), espIrOverrides.get(this.id)).map(
      (plan) => this.irChildSpec(plan),
    )
    return this.oneSpecPerSuffix([...entityChildren, ...transmitters])
  }

  /** One child per suffix. A repeated entity (the list answered twice) is not a second device. */
  private oneSpecPerSuffix(specs: readonly AccessoryChildSpec[]): readonly AccessoryChildSpec[] {
    const seen = new Set<string>()
    const unique: AccessoryChildSpec[] = []
    for (const spec of specs) {
      if (seen.has(spec.stableIdSuffix)) {
        this.ctx.logger.warn('esphome: board entity repeated; the second child is not registered', {
          tags: { deviceId: this.id },
          meta: {
            brokerId: this.brokerId,
            stableIdSuffix: spec.stableIdSuffix,
          },
        })
        continue
      }
      seen.add(spec.stableIdSuffix)
      unique.push(spec)
    }
    return unique
  }

  /** One `ir-transmitter` child per API service the board exposes as a transmitter. */
  private irChildSpec(plan: IrServicePlan): AccessoryChildSpec {
    return {
      stableIdSuffix: `svc:${plan.name}`,
      meta: {
        type: DeviceType.Generic,
        name: plan.name,
        linkDeviceId: this.id,
        ...(this.integrationId !== undefined ? { integrationId: this.integrationId } : {}),
        role: String(DeviceRole.IrTransmitter),
      },
      config: {
        brokerId: this.brokerId,
        service: plan.name,
        timingsArg: plan.timingsArg,
        ...(plan.carrierArg !== undefined ? { carrierArg: plan.carrierArg } : {}),
        media: [...plan.media],
      },
      factory: (ctx) => new EspIrTransmitterDevice(ctx),
    }
  }

  private childSpec(plan: ChildPlan): AccessoryChildSpec {
    const role = roleOf(plan.kind)
    const name = plan.name.length > 0 ? plan.name : this.name
    return {
      stableIdSuffix: plan.key,
      meta: {
        type: deviceTypeOf(plan.kind),
        name,
        linkDeviceId: this.id,
        ...(this.integrationId !== undefined ? { integrationId: this.integrationId } : {}),
        ...(role !== undefined ? { role: String(role) } : {}),
      },
      config: { ...childConfigFor(plan, this.brokerId) },
      factory: childFactoryFor(plan.kind),
    }
  }
}
