import { z } from 'zod'
import {
  BaseDevice,
  buildDeviceAdminUrl,
  type ContainerFoldDeclaration,
  controlForms,
  deviceAdminLinkCapability,
  type DeviceForm,
  type InferNativeProvider,
  DeviceFeature,
  DeviceRole,
  DeviceType,
  errMsg,
  type AccessoryChildSpec,
  type DeviceContext,
  isWayIn,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import {
  boardFold,
  childKeys,
  classRoleOf,
  ESP_CONTROLS,
  type EspBoardParts,
  type EspControl,
  espControlSchema,
  knownMac,
  PARTS_RULE,
  readBoardParts,
  sameParts,
} from '../esphome-board-controls.js'
import { childConfigFor, childFactoryFor, deviceTypeOf, roleOf } from '../esphome-child-spec.js'
import { planBoard, type ChildPlan } from '../esphome-entity-spec.js'
import { espIrOverrides } from '../esphome-ir-overrides.js'
import { planIrServices, type IrServicePlan } from '../esphome-ir-plan.js'
import { espBoardIdentifiers } from '../esphome-identifiers.js'
import type { EspLink } from '../esphome-link.js'
import { espLinkHub } from '../esphome-link-hub.js'
import { actuatorFeatures, EspActuatorBehavior } from './esp-actuator-behavior.js'
import { EspEntityFeed } from './esp-entity-feed.js'
import { EspIrTransmitterDevice } from './esp-ir-transmitter-device.js'

/**
 * Persisted config of a board container. One board = one container; its
 * children are derived from the board's own entity list on every connect. Only its
 * controls are persisted: they are the forms it can take (planning#1462), and the
 * one it became has no child row to describe it.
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
  /** The controls of the last connect; absent until a board with one has connected. */
  controls: z.array(espControlSchema).optional(),
  /** What else made the board more than a single control on that connect. */
  otherMainParts: z.array(z.string()).optional(),
  /** The version of the rule that read them (`PARTS_RULE`); absent on a record of its first version. */
  partsRule: z.number().int().optional(),
  /** The MAC address of the board those controls were read from; empty when it told none. */
  macAddress: z.string().optional(),
})

export type EspContainerConfig = z.infer<typeof espContainerSchema>

/** The stored controls with the role and the names their children have now, and the board's own name. */
interface CalledNow {
  readonly controls: readonly EspControl[]
  readonly boardWayIn: boolean
}

/**
 * The device of one ESPHome board. As a container it owns no control cap itself; once
 * a fold was applied it IS one of its controls (planning#1462). Either way it
 * declares {@link getAccessoryChildren} and the kernel spawns and reconciles one
 * child per mapped entity (switch, light, sensor, power meter...). The children
 * come from the live link, so a container restored while the board is
 * unreachable spawns nothing and prunes nothing (see {@link onProbe}).
 */
export class EspContainerDevice extends BaseDevice<typeof espContainerSchema> {
  readonly features: readonly DeviceFeature[]

  private readonly brokerId: string
  private readonly integrationId: string | undefined
  /** The key of the control this board became, or null while it is a container. */
  private readonly foldedKey: string | null
  /** That control as the stored record describes it; null when the record has none. */
  private readonly absorbed: EspControl | null
  private readonly feed: EspEntityFeed | null = null
  /** Set by `removeDevice`: the kernel replaced or removed this instance; nothing may run on it. */
  private disposed = false
  private goneSaid = false
  /** False until the kernel has finished the registration reconcile (onActivate). */
  private registrationSettled = false
  /** A connect arrived while that reconcile was still spawning children. */
  private connectDuringRegistration = false
  /** Overlapping reconciles would register the same child twice. */
  private reconcileChain: Promise<void> = Promise.resolve()
  /** What the operator calls the board and its controls now; null until it was read. */
  private calledNow: CalledNow | null = null
  /** The last identity declaration sent, so a reconnect with the same board sends nothing. */
  private lastIdentityKey: string | null = null

  constructor(ctx: DeviceContext) {
    const cfg = espContainerSchema.parse(ctx.persistedConfig ?? {})
    // Once a fold was applied the device is built as that type, from the STORED fold and controls
    // only: a board that is away at boot comes back as what it was.
    const fold = ctx.deviceMeta.fold
    const applied = fold?.appliedAt !== undefined ? fold : undefined
    const absorbed = cfg.controls?.find((control) => control.key === applied?.primaryChildKey)
    // The core put the role the child had when the form was picked on the row; the stored one is as old
    // as the last connect.
    const onRow = z.enum(DeviceRole).safeParse(ctx.deviceMeta.role ?? undefined).data
    const role =
      absorbed === undefined ? undefined : (onRow ?? absorbed.role ?? classRoleOf(absorbed.child))
    super(ctx, espContainerSchema, {
      type: applied?.type ?? DeviceType.Container,
      ...(role !== undefined ? { role } : {}),
    })
    this.foldedKey = applied?.primaryChildKey ?? null
    this.absorbed = absorbed ?? null
    this.features = [
      DeviceFeature.Resyncable,
      ...(absorbed !== undefined ? actuatorFeatures(absorbed.child) : []),
    ]
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.ctx.registerNativeCap(deviceAdminLinkCapability, this.adminLinkProvider())
    this.brokerId = cfg.brokerId
    this.integrationId = cfg.integrationId
    this.online = espLinkHub.link(this.brokerId) !== null && !this.absorbedGone()
    void this.updateSourceInfo({ id: this.brokerId, system: 'esphome' })
    if (absorbed !== undefined) this.feed = this.driveControl(ctx, absorbed)
  }

  /** Give the board the caps, the state and the commands of the control it became. */
  private driveControl(ctx: DeviceContext, control: EspControl): EspEntityFeed {
    const feed = new EspEntityFeed({
      ctx,
      deviceId: this.id,
      brokerId: this.brokerId,
      ownedEntityIds: () => actuator.ownedEntityIds(),
      applyState: (state) => actuator.applyState(state),
      markOnline: () => this.markOnline(true),
      control,
    })
    const send: EspEntityFeed['send'] = (command) => {
      if (this.absorbedGone()) {
        throw new Error(`The control this board became is gone (broker ${this.brokerId})`)
      }
      feed.send(command)
    }
    const actuator = new EspActuatorBehavior(this, ctx, { send }, control.child)
    actuator.registerCaps()
    feed.attach()
    return feed
  }

  /** The board is connected and no longer lists the control it became. */
  private absorbedGone(): boolean {
    if (this.foldedKey === null) return false
    const link = espLinkHub.link(this.brokerId)
    if (link === null) return false
    const entityId = this.absorbed?.child.entityId
    return !link.entities().some((entity) => entity.id === entityId)
  }

  /** A board whose control is gone is not usable, however well its session does. */
  override markOnline(online: boolean): void {
    super.markOnline(online && !this.absorbedGone())
  }

  override async removeDevice(): Promise<void> {
    this.disposed = true
    this.feed?.detach()
  }

  /**
   * The form this board takes by itself: its only control, when it is nothing else. A form that was
   * applied is the stored one, frozen. A connected board must still agree with the stored controls; one
   * that is away answers from them. Two things come first: the parts were read by the rule of this
   * version, and the names were read again since this instance was built (the core folds as soon as it
   * is told, and a part may have been called a gate since the last connect). The kernel asks again right
   * after {@link onProbe}, which reads them.
   */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    if (stored?.appliedAt !== undefined) {
      return { type: stored.type, primaryChildKey: stored.primaryChildKey }
    }
    const parts = this.judgedParts()
    if (parts === null || this.calledNow === null) return null
    const live = this.liveParts()
    if (live !== null && !sameParts(parts, live)) return null
    const { controls, boardWayIn } = this.calledNow
    return boardFold({ ...parts, controls }, boardWayIn)
  }

  /** The forms the operator may pick (planning#1462): one per control, connected or not. */
  override getContainerForms(): readonly DeviceForm[] {
    return controlForms(
      this.storedParts()?.controls ?? [],
      ESP_CONTROLS.typeOf,
      (control) => control.name || control.key,
    )
  }

  private storedParts(): EspBoardParts | null {
    const { controls, otherMainParts } = this.config.values
    return controls === undefined ? null : { controls, otherMainParts: otherMainParts ?? [] }
  }

  /** The stored parts, when the rule of this version read them. */
  private judgedParts(): EspBoardParts | null {
    return this.config.values.partsRule === PARTS_RULE ? this.storedParts() : null
  }

  /** Read what the operator calls the board and its control, when a fold depends on it. */
  private async readNames(): Promise<void> {
    const parts = this.judgedParts()
    if (this.foldedKey !== null || parts === null || boardFold(parts, false) === null) return
    try {
      const [controls, meta] = await Promise.all([
        this.withChildFacts(parts.controls),
        this.ctx.api.deviceManager.loadMeta.query({ deviceId: this.id }),
      ])
      this.calledNow = { controls, boardWayIn: isWayIn(meta?.name ?? this.name) }
    } catch (err: unknown) {
      this.ctx.logger.warn('esphome: the names of the board were not read; its form waits', {
        tags: { deviceId: this.id },
        meta: { brokerId: this.brokerId, error: errMsg(err) },
      })
    }
  }

  /** What the connected board is made of now, or null while it is away. */
  private liveParts(): EspBoardParts | null {
    const link = espLinkHub.link(this.brokerId)
    if (link === null) return null
    return readBoardParts({
      link,
      brokerId: this.brokerId,
      irServices: espIrOverrides.get(this.id),
      stored: this.storedParts()?.controls ?? [],
      absorbedKey: this.foldedKey,
      sameBoard: this.otherBoard(link) === null,
    })
  }

  /** Why the board that answers may not be the one the stored controls are of; null when it is. */
  private otherBoard(link: EspLink): 'mac-unknown' | 'mac-changed' | null {
    const stored = knownMac(this.config.values.macAddress)
    const live = knownMac(link.info()?.macAddress)
    if (stored === null || live === null) return 'mac-unknown'
    return stored === live ? null : 'mac-changed'
  }

  /**
   * Store what the connected board is made of, only when it changed. The kernel asks a device for its
   * forms when it registers, and this write rebuilds the device, so nothing may run after it.
   */
  private async storeParts(): Promise<void> {
    if (this.disposed) return
    const link = espLinkHub.link(this.brokerId)
    const live = this.liveParts()
    if (link === null || live === null) return
    // Maybe another board: what it lists says nothing of the control this device is.
    if (this.absorbedGone() && this.otherBoard(link) !== null) {
      this.sayAbsorbedGone()
      return
    }
    try {
      const macAddress = knownMac(link.info()?.macAddress) ?? ''
      const next = { ...live, controls: await this.withChildFacts(live.controls) }
      const stored = this.storedParts()
      const unchanged =
        stored === null
          ? next.controls.length === 0
          : (this.foldedKey !== null || this.judgedParts() !== null) &&
            sameParts(stored, next) &&
            (macAddress === '' || macAddress === this.config.values.macAddress)
      if (this.disposed) return
      if (unchanged) {
        this.sayAbsorbedGone()
        return
      }
      this.ctx.logger.info('esphome: the controls of the board changed', {
        tags: { deviceId: this.id },
        meta: {
          brokerId: this.brokerId,
          controls: next.controls.map((control) => control.key),
          otherMainParts: next.otherMainParts,
        },
      })
      await this.ctx.devices.applyDerivedSpec(this.id, {
        config: { ...next, macAddress, partsRule: PARTS_RULE },
      })
    } catch (err: unknown) {
      this.ctx.logger.warn('esphome: the controls of the board were not stored', {
        tags: { deviceId: this.id },
        meta: { brokerId: this.brokerId, error: errMsg(err) },
      })
    }
  }

  /**
   * The role the operator gave each control's child, and whether the name or the room it has says a way
   * in. They decide whether a control may be taken by itself, so a read that fails stores nothing: the
   * next connect asks again. The rows are read, not the live children: a board that is away has spawned
   * none. The control the board became has no child, and keeps what was stored.
   */
  private async withChildFacts(controls: readonly EspControl[]): Promise<readonly EspControl[]> {
    const children = await this.ctx.api.deviceManager.getChildren.query({
      parentDeviceId: this.id,
    })
    return Promise.all(
      controls.map(async (control) => {
        const child = children.find((c) => c.stableId === `${this.stableId}-${control.key}`)
        if (child === undefined) return control
        const meta = await this.ctx.api.deviceManager.loadMeta.query({ deviceId: child.id })
        if (meta === null) return control
        const role = espControlSchema.shape.role.safeParse(meta.role ?? undefined).data
        const { role: _role, wayIn: _wayIn, ...rest } = control
        const called = [meta.name, meta.location].some((text) => text != null && isWayIn(text))
        return {
          ...rest,
          ...(role === undefined ? {} : { role }),
          ...(called && control.child.kind !== 'light' ? { wayIn: true as const } : {}),
        }
      }),
    )
  }

  private sayAbsorbedGone(): void {
    if (this.goneSaid || !this.absorbedGone()) return
    this.goneSaid = true
    const link = espLinkHub.link(this.brokerId)
    const reason = (link === null ? null : this.otherBoard(link)) ?? 'not-listed'
    this.ctx.logger.warn('esphome: the control this board became is gone; it stays unavailable', {
      tags: { deviceId: this.id },
      meta: { brokerId: this.brokerId, primaryChildKey: this.foldedKey, reason },
    })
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
   * The names are read either way: the kernel registers the device again after this.
   */
  override async onProbe(): Promise<void> {
    await this.readNames()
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
    if (this.connectDuringRegistration) {
      this.connectDuringRegistration = false
      await this.reconcileBoard()
      return
    }
    await this.enqueue(() => this.storeParts())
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
    return this.enqueue(async () => {
      if (this.disposed) return
      await this.reprobe()
      await this.storeParts()
    })
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const run = this.reconcileChain.then(work)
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
    const controls = new Map(
      (this.liveParts()?.controls ?? []).map((control) => [control.child.entityId, control]),
    )
    const keys = childKeys(link, this.storedParts()?.controls ?? [], this.foldedKey)
    const entityChildren = planBoard(link.entities())
      .map((plan) => {
        const control = controls.get(plan.entity?.id)
        return this.childSpec(plan, control?.key ?? keys.get(plan.key) ?? plan.key, control?.role)
      })
      .filter((spec) => spec.stableIdSuffix !== this.foldedKey)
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

  /** `key`: the plan's own, or the one it has had since before a rename. */
  private childSpec(
    plan: ChildPlan,
    key: string,
    ownRole: DeviceRole | undefined,
  ): AccessoryChildSpec {
    const config = childConfigFor(plan, this.brokerId)
    // The core fills a role only where there is none, so the operator's own stays.
    const role = ownRole ?? classRoleOf(config) ?? roleOf(plan.kind)
    const name = plan.name.length > 0 ? plan.name : this.name
    return {
      stableIdSuffix: key,
      meta: {
        type: deviceTypeOf(plan.kind),
        name,
        linkDeviceId: this.id,
        ...(this.integrationId !== undefined ? { integrationId: this.integrationId } : {}),
        ...(role !== undefined ? { role: String(role) } : {}),
      },
      config: { ...config },
      factory: childFactoryFor(plan.kind),
    }
  }
}
