import {
  type AccessoryChildrenAnswer,
  type AccessoryChildSpec,
  accessoryChildrenComplete,
  accessoryChildrenUnknown,
  type AcknowledgeFaultResult,
  BaseDevice,
  buildDeviceAdminUrl,
  type DeviceContext,
  type DeviceFeature,
  DeviceType,
  deviceAdminLinkCapability,
  errMsg,
  type ErrorStatus,
  type InferNativeProvider,
} from '@dominevo/types'
import { clearWatchdogVariable, resolveWatchdogVariable } from '../ccu/ccu-fault-writes.js'
import { homematicGatewayDeviceSchema } from '../config.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  faultListReading,
  gatewayFaultTypes,
  isWatchdogKey,
  mergeFaultReadings,
  RADIO_SILENT_FAULT,
  RADIO_UNREACHABLE_FAULT,
  ruleReading,
  unknownReading,
  watchdogFaultReading,
} from '../homematic-fault-mapping.js'
import {
  alarmFaultCandidates,
  type DeviceNames,
  deviceNames,
  type MessageFaultChange,
  MessageFaultTracker,
  messageFaultCandidates,
} from '../homematic-message-faults.js'
import type { HmSysVar } from 'nodehomematic'
import {
  pickedSysVars,
  sysVarCatalog,
  sysVarKind,
  sysVarStableSuffix,
} from '../ccu/ccu-system-variables.js'
import { HmSystemVariableDevice } from './hm-system-variable-device.js'
import type { ServiceMessage } from '../ccu/ccu-schemas.js'
import { radioUnreachableReading } from '../homematic-radio-unreachable.js'
import { gatewayMetadataPatch } from '../homematic-gateway-metadata.js'
import { registerHomematicStateRefresh } from '../homematic-state-refresh.js'

/**
 * The physical CCU3 / RaspberryMatic box, as a {@link DeviceType.Gateway}. Its
 * connection and password live on the INTEGRATION; this device follows whether
 * the session is up, carries the box's host as metadata and offers the one
 * action the library really supports through an existing cap:
 *
 * - `device-admin-link`, the CCU's own WebUI.
 *
 * - `error`, the merge of every fault source (`homematic-fault-mapping.ts`): the
 *   CCU's built-in WatchDog alarm variables, several HmIP-RF devices unreachable
 *   together, and radio silence. Read by the core's `device-state-refresh` (D1062), because
 *   the CCU pushes no event for them.
 *
 * There is no `reboot` and no `update`: nodehomematic has no call that restarts
 * the CCU, and its firmware call installs an update on a radio DEVICE by its
 * address, never on the box, so neither is advertised.
 *
 * Products are NOT children of the gateway; they are adopted as their own
 * top-level devices of the same integration. The one thing that IS a child is a
 * CCU system variable the operator picked (planning#970, read-only): one sensor
 * per picked variable, spawned and pruned by the kernel's accessory reconcile
 * from {@link HomematicGatewayDevice.getAccessoryChildren}.
 */
export class HomematicGatewayDevice extends BaseDevice<typeof homematicGatewayDeviceSchema> {
  readonly features: readonly DeviceFeature[] = []

  private readonly integrationId: string
  private snapshotUnsub: (() => void) | null = null
  /** The last metadata written, so a state change that altered nothing writes nothing. */
  private lastMetadataKey = ''
  private polling = false
  /** The read holding `polling`, so a post-write refresh can wait for it instead of skipping. */
  private inFlight: Promise<void> | null = null
  private refresherUnsub: (() => void) | null = null
  private warnedReadFailure = false
  private readonly warnedSources = new Set<string>()
  private readonly seenUnmatchedWatchdog = new Set<string>()
  private readonly messageFaults = new MessageFaultTracker()
  private readonly alarmFaults = new MessageFaultTracker()
  private sawAlarmVariable = false
  /** What the last reconcile of the system-variable children was asked for; null = never. */
  private sysVarKey: string | null = null

  constructor(ctx: DeviceContext) {
    const cfg = homematicGatewayDeviceSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, homematicGatewayDeviceSchema, { type: DeviceType.Gateway })
    this.integrationId = cfg.integrationId
    this.online = this.sessionUp()
    this.registerAdminLinkCap()
    this.declareFaultTypes(gatewayFaultTypes())
    this.registerErrorCap()
    registerHomematicStateRefresh({
      ctx,
      integrationId: cfg.integrationId,
      readFaults: () => this.refreshFaults(),
    })
    void this.updateSourceInfo({ id: cfg.nativeId, system: 'homematic' })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.snapshotUnsub = homematicFacades.onSnapshot(this.integrationId, () => {
      void this.sync()
      this.reconcileSystemVariables()
      if (this.sessionUp()) void this.pollFaults()
    })
    this.refresherUnsub = homematicFacades.setGatewayRefresher(this.integrationId, () =>
      this.refreshAfterWrite(),
    )
    await this.sync()
    await this.pollFaults()
  }

  /**
   * A CCU write changed a fault source: wait for any read already in flight (it
   * may predate the write), then read again, so the caller's next read of the
   * published faults sees the write. Never skipped by the `polling` guard.
   */
  async refreshAfterWrite(): Promise<void> {
    while (this.inFlight !== null) {
      await this.inFlight.catch(() => undefined)
    }
    await this.pollFaults()
  }

  /** Run one read as THE read in flight. */
  private async guarded(read: () => Promise<void>): Promise<void> {
    this.polling = true
    const run = read().finally(() => {
      this.polling = false
      this.inFlight = null
    })
    this.inFlight = run
    await run
  }

  /**
   * `error.acknowledgeFault`: a WatchDog alarm is acknowledged on the CCU
   * (`AlReceipt`, the same call the CCU page's reset makes); a fault derived from
   * radio behaviour has nothing on the CCU to clear, so it is `unsupported`.
   * An alarm that is not on right now is `not-active`, and nothing is written.
   */
  protected override async acknowledgeFault(faultCode: string): Promise<AcknowledgeFaultResult> {
    if (!isWatchdogKey(faultCode)) return { outcome: 'unsupported' }
    const facade = homematicFacades.get(this.integrationId)
    if (!this.sessionUp() || facade === null) {
      throw new Error(`Homematic CCU not connected (integration ${this.integrationId})`)
    }
    const current = watchdogFaultReading(facade.systemVariables(), Date.now())
    if (!(current.faults ?? []).some((fault) => fault.code === faultCode)) {
      return { outcome: 'not-active' }
    }
    const variable = resolveWatchdogVariable(facade, faultCode)
    try {
      await clearWatchdogVariable(facade, variable)
    } catch (err: unknown) {
      this.ctx.logger.warn('Homematic gateway: WatchDog alarm could not be acknowledged', {
        tags: { deviceId: this.id },
        meta: { variable, error: errMsg(err) },
      })
      throw err
    }
    this.ctx.logger.info('Homematic gateway: WatchDog alarm acknowledged', {
      tags: { deviceId: this.id },
      meta: { variable },
    })
    await this.refreshAfterWrite()
    return { outcome: 'acknowledged' }
  }

  override async removeDevice(): Promise<void> {
    this.snapshotUnsub?.()
    this.snapshotUnsub = null
    this.refresherUnsub?.()
    this.refresherUnsub = null
    await super.removeDevice()
  }

  private sessionUp(): boolean {
    return homematicFacades.getSession(this.integrationId)?.getInfo().status === 'connected'
  }

  /**
   * The core's read (D1062): the CCU's WatchDog system variables, published as
   * faults. It THROWS when the session is down or the CCU does not answer, so
   * the core backs the cadence off; the previous reading stands meanwhile. It
   * shares the `polling` guard with `pollFaults`: a read already in flight
   * publishes the same reading, so a second one is not started.
   */
  private async refreshFaults(): Promise<void> {
    if (this.polling) return
    const facade = homematicFacades.get(this.integrationId)
    if (!this.sessionUp() || facade === null) {
      throw new Error(`Homematic CCU not connected (integration ${this.integrationId})`)
    }
    await this.guarded(() => this.readFaultsFrom(facade))
  }

  private async readFaultsFrom(
    facade: NonNullable<ReturnType<typeof homematicFacades.get>>,
  ): Promise<void> {
    await facade.refreshHub()
    const now = Date.now()
    this.publishSystemVariables(facade.systemVariables())
    const watchdog = watchdogFaultReading(facade.systemVariables(), now, (name) =>
      this.noteUnmatchedWatchdog(name),
    )
    const messages = await this.readMessages(facade)
    const unreachable = this.readRadioUnreachable(facade, messages, now)
    const silent = this.readRadioSilent(facade, now)
    const held = await this.readMessageFaults(messages, () => deviceNames(facade.devices()), now)
    const alarms = this.readAlarmFaults(facade.systemVariables(), now)
    const reading = mergeFaultReadings([watchdog, unreachable, silent, held, alarms], now)
    if (reading.active === null) {
      this.ctx.logger.debug(
        'Homematic gateway: no WatchDog system variable and no other fault source readable, faults stay unknown',
        { tags: { deviceId: this.id } },
      )
    }
    // Unknown is published as unknown: the overview must not keep showing a stale answer.
    homematicFacades.setGatewayFaults(
      this.integrationId,
      reading.active === null ? null : (reading.faults ?? []),
    )
    this.warnedReadFailure = false
    await this.publishError(reading)
  }

  /**
   * The hub read ANSWERED: hand its variables to the picked-variable devices and
   * offer the names the form may pick from. One CCU read serves them all.
   */
  private publishSystemVariables(vars: readonly HmSysVar[]): void {
    homematicFacades.setSystemVariables(this.integrationId, vars)
    homematicFacades.offerSysVarCatalog(this.integrationId, sysVarCatalog(vars))
    this.reconcileSystemVariables()
  }

  // ── system variables as children (planning#970, read-only) ───────────────

  /**
   * The picked system variables as accessory children. Only a connected session
   * that answered a read, with the pick list read, gives a COMPLETE list (the
   * only answer the kernel may prune against, and then only after a second
   * agreeing read on a later probe). Anything else is unknown and removes
   * nothing, and a CCU that listed no variable at all while some are picked is
   * a read that said nothing (D49).
   */
  override getAccessoryChildren(): AccessoryChildrenAnswer {
    const picks = homematicFacades.sysVarPicks(this.integrationId)
    if (picks === null) return accessoryChildrenUnknown('system variable picks not read yet')
    const vars = homematicFacades.systemVariables(this.integrationId)
    if (!this.sessionUp() || vars === null) {
      return accessoryChildrenUnknown('CCU system variables not read yet')
    }
    if (picks.length > 0 && vars.length === 0) {
      return accessoryChildrenUnknown('CCU listed no system variable')
    }
    return accessoryChildrenComplete(
      pickedSysVars(vars, picks).map((variable) => this.sysVarChildSpec(variable)),
    )
  }

  private sysVarChildSpec(variable: HmSysVar): AccessoryChildSpec {
    const kind = sysVarKind(variable)
    if (kind === null)
      throw new Error(`Homematic system variable ${variable.name} has no device kind`)
    return {
      stableIdSuffix: sysVarStableSuffix(variable),
      meta: {
        type: DeviceType.Sensor,
        name: variable.name,
        linkDeviceId: this.id,
        integrationId: this.integrationId,
      },
      config: {
        integrationId: this.integrationId,
        system: 'homematic',
        sysVarId: variable.id,
        sysVarName: variable.name,
        kind,
        ...(variable.unit !== undefined && variable.unit !== '' ? { unit: variable.unit } : {}),
        ...(variable.min !== undefined ? { min: variable.min } : {}),
        ...(variable.max !== undefined ? { max: variable.max } : {}),
        ...(variable.valueList !== undefined ? { valueList: [...variable.valueList] } : {}),
      },
      factory: (ctx) => new HmSystemVariableDevice(ctx),
    }
  }

  /**
   * Ask the kernel to reconcile the children again when what they should be
   * changed, and while a child no longer wanted is still there (a removal needs
   * a second agreeing read on a LATER probe, so one reconcile is not enough).
   */
  private reconcileSystemVariables(): void {
    const picks = homematicFacades.sysVarPicks(this.integrationId)
    const vars = homematicFacades.systemVariables(this.integrationId)
    if (picks === null || vars === null || !this.sessionUp()) return
    const wanted = pickedSysVars(vars, picks).map((variable) => sysVarStableSuffix(variable))
    const key = JSON.stringify([picks.toSorted(), wanted.toSorted()])
    const changed = key !== this.sysVarKey
    this.sysVarKey = key
    void (changed ? Promise.resolve(true) : this.sysVarChildrenOutdated(wanted))
      .then(async (needed) => {
        if (needed) await this.reprobe()
      })
      .catch((err: unknown) => {
        this.sysVarKey = null
        this.ctx.logger.warn('Homematic gateway: system variable devices could not be reconciled', {
          tags: { deviceId: this.id },
          meta: { error: errMsg(err) },
        })
      })
  }

  /** A system-variable child exists that the picks no longer name. */
  private async sysVarChildrenOutdated(wanted: readonly string[]): Promise<boolean> {
    const children = await this.ctx.devices.getChildren(this.id)
    const marker = '-sysvar-'
    return children.some((child) => {
      const at = child.stableId.lastIndexOf(marker)
      return at >= 0 && !wanted.includes(child.stableId.slice(at + 1))
    })
  }

  /** A WatchDog variable no rule knows: logged once per name so the real names get learned. */
  private noteUnmatchedWatchdog(name: string): void {
    if (this.seenUnmatchedWatchdog.has(name)) return
    this.seenUnmatchedWatchdog.add(name)
    this.ctx.logger.debug('Homematic gateway: WatchDog variable matches no fault rule', {
      tags: { deviceId: this.id },
      meta: { variable: name },
    })
  }

  /** A source that cannot be read is unknown; the first failure is a warning, the repeats debug. */
  private noteSourceFailure(source: string, error: string): void {
    const log = this.warnedSources.has(source) ? this.ctx.logger.debug : this.ctx.logger.warn
    this.warnedSources.add(source)
    log.call(
      this.ctx.logger,
      `Homematic gateway: ${source} unreadable, that source stays unknown`,
      { tags: { deviceId: this.id }, meta: { error } },
    )
  }

  /** The CCU's service and alarm messages; `null` when the read failed (D49: that changes nothing). */
  private async readMessages(
    facade: NonNullable<ReturnType<typeof homematicFacades.get>>,
  ): Promise<readonly ServiceMessage[] | null> {
    try {
      return await facade.serviceMessages()
    } catch (err) {
      this.noteSourceFailure('service messages', errMsg(err))
      return null
    }
  }

  /** Several HmIP-RF devices unreachable together; needs the service messages for the start times. */
  private readRadioUnreachable(
    facade: NonNullable<ReturnType<typeof homematicFacades.get>>,
    messages: readonly ServiceMessage[] | null,
    now: number,
  ): ErrorStatus {
    if (messages === null) return ruleReading(RADIO_UNREACHABLE_FAULT, null, now)
    return radioUnreachableReading(facade.devices(), messages, now)
  }

  /**
   * Service messages of devices that are not adopted, and CCU-level ones,
   * after the hold. A read that did not answer leaves the open faults as they
   * are; before any read answered the source is unknown.
   */
  private async readMessageFaults(
    messages: readonly ServiceMessage[] | null,
    names: () => DeviceNames,
    now: number,
  ): Promise<ErrorStatus> {
    let adopted: ReadonlySet<string> | null = null
    if (messages !== null) {
      try {
        adopted = await homematicFacades.adoptedAddresses(this.integrationId)
      } catch (err) {
        this.noteSourceFailure('adopted devices', errMsg(err))
      }
    }
    if (messages !== null && adopted !== null) {
      this.logChange(
        this.messageFaults.observe(messageFaultCandidates(messages, adopted, names()), now),
      )
    }
    if (!this.messageFaults.answered) return unknownReading(now)
    return faultListReading(this.messageFaults.open(), now)
  }

  /** ALARM system variables that are on, after the hold; `refreshHub` already answered by now. */
  private readAlarmFaults(vars: readonly HmSysVar[], now: number): ErrorStatus {
    this.logChange(this.alarmFaults.observe(alarmFaultCandidates(vars), now))
    // A CCU that lists no ALARM variable at all says nothing about alarms: unknown, never "fine".
    if (vars.some((variable) => variable.type === 'ALARM')) this.sawAlarmVariable = true
    if (!this.sawAlarmVariable) return unknownReading(now)
    return faultListReading(this.alarmFaults.open(), now)
  }

  private logChange(change: MessageFaultChange): void {
    const tags = { deviceId: this.id }
    for (const fault of change.raised) {
      this.ctx.logger.info('Homematic gateway: CCU message fault raised', {
        tags,
        meta: {
          code: fault.code,
          severity: fault.severity,
          label: fault.label,
        },
      })
    }
    for (const fault of change.resolved) {
      this.ctx.logger.info('Homematic gateway: CCU message fault resolved', {
        tags,
        meta: { code: fault.code, label: fault.label },
      })
    }
  }

  /** No real radio event for too long, from the stamps the registry's event listener keeps. */
  private readRadioSilent(
    facade: NonNullable<ReturnType<typeof homematicFacades.get>>,
    now: number,
  ): ErrorStatus {
    const tracker = homematicFacades.radioActivity(this.integrationId)
    if (tracker === null) return ruleReading(RADIO_SILENT_FAULT, null, now)
    try {
      return tracker.reading(facade.devices(), now)
    } catch (err) {
      this.noteSourceFailure('radio silence check', errMsg(err))
      return ruleReading(RADIO_SILENT_FAULT, null, now)
    }
  }

  /**
   * Read the faults when the CCU announced a new snapshot (it just reconnected
   * or changed). A read that fails changes nothing (the previous reading
   * stands), and every branch that publishes nothing leaves a line on the device.
   */
  async pollFaults(): Promise<void> {
    if (this.polling) return
    const tags = { deviceId: this.id }
    const facade = homematicFacades.get(this.integrationId)
    if (!this.sessionUp() || facade === null) {
      this.ctx.logger.debug('Homematic gateway: fault read skipped, session not connected', {
        tags,
      })
      return
    }
    await this.guarded(async () => {
      try {
        await this.readFaultsFrom(facade)
      } catch (err) {
        const log = this.warnedReadFailure ? this.ctx.logger.debug : this.ctx.logger.warn
        this.warnedReadFailure = true
        log.call(
          this.ctx.logger,
          'Homematic gateway: fault read failed, the previous reading stands',
          {
            tags,
            meta: { error: errMsg(err) },
          },
        )
      }
    })
  }

  /** Follow the session: online state, and the box's host as device metadata. */
  private async sync(): Promise<void> {
    const up = this.sessionUp()
    if (this.online !== up) {
      this.markOnline(up)
      this.ctx.logger.info('Homematic gateway ' + (up ? 'online' : 'offline'), {
        tags: { deviceId: this.id },
      })
    }
    const session = homematicFacades.getSession(this.integrationId)
    if (session === null) return
    const patch = gatewayMetadataPatch({ host: session.getConnection().host })
    const key = JSON.stringify(patch)
    if (key === this.lastMetadataKey) return
    await this.declareIdentifiers({ host: session.getConnection().host })
    const action = this.ctx.api.deviceManager?.setMetadata
    if (action === undefined) return
    try {
      await action.mutate({ deviceId: this.id, patch })
      this.lastMetadataKey = key
    } catch (err) {
      this.ctx.logger.warn('Homematic gateway: metadata write failed', {
        tags: { deviceId: this.id },
        meta: { error: errMsg(err) },
      })
    }
  }

  /** The CCU WebUI, on the CCU's own address and over TLS when the integration uses it. The password is NOT placed in the URL. */
  private registerAdminLinkCap(): void {
    const provider: InferNativeProvider<typeof deviceAdminLinkCapability> = {
      getAdminLink: async ({ deviceId }) => {
        if (deviceId !== this.id) {
          throw new Error(
            `HomematicGatewayDevice: deviceId mismatch, expected ${this.id}, got ${deviceId}`,
          )
        }
        const connection = homematicFacades.getSession(this.integrationId)?.getConnection()
        if (connection === undefined) {
          this.ctx.logger.debug('homematic admin link unavailable: integration not running', {
            tags: { deviceId: this.id },
          })
          return null
        }
        const built = buildDeviceAdminUrl({
          host: connection.host,
          port: null,
          scheme: connection.tls ? 'https' : 'http',
          path: '/',
        })
        if (!built.ok) {
          this.ctx.logger.debug('homematic admin link unavailable', {
            tags: { deviceId: this.id },
            meta: { reason: built.reason },
          })
          return null
        }
        return {
          url: built.url,
          label: 'CCU WebUI',
          target: 'integration' as const,
          host: connection.host,
        }
      },
    }
    this.ctx.registerNativeCap(deviceAdminLinkCapability, provider)
  }
}
