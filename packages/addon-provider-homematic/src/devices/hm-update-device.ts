import {
  hasFirmwareUpdate,
  updateCapability,
  type DeviceContext,
  type InferNativeProvider,
  type UpdateStatus,
} from '@dominevo/types'
import type { HmDevice, Homematic } from 'nodehomematic'
import { HmChildDevice, hmChildSchema } from './hm-child-device.js'
import {
  assertFirmwareInstallAllowed,
  clearFirmwareInstallTriggered,
  FIRMWARE_POLL_INTERVAL_MS,
  FIRMWARE_POLL_MAX_MS,
  firmwarePhase,
  firmwareVersionOrNull,
  isFirmwareMoving,
  noteFirmwareInstallTriggered,
} from './hm-firmware.js'

/** Update child config: just the device address + integration (no channel). */
export const hmUpdateSchema = hmChildSchema

/** Cold-start update status before the descriptor resolves. */
const COLD_UPDATE: UpdateStatus = {
  currentVersion: null,
  availableVersion: null,
  updatable: false,
  updateAvailable: false,
  state: null,
  inProgress: false,
}

/** Read the live `update` status off the device's firmware descriptor fields.
 *  `state` stays provider-verbatim; `0.0.0` (no firmware file) is unknown. */
function readUpdateStatus(device: HmDevice | null): UpdateStatus {
  if (!device) return COLD_UPDATE
  const currentVersion = firmwareVersionOrNull(device.firmware)
  const availableVersion = firmwareVersionOrNull(device.availableFirmware)
  return {
    currentVersion,
    availableVersion,
    updatable: device.updatable ?? false,
    updateAvailable: hasFirmwareUpdate({ currentVersion, availableVersion }),
    state: device.firmwareUpdateState ?? null,
    inProgress: firmwarePhase(device.firmwareUpdateState).inProgress,
  }
}

/**
 * One Homematic firmware Update accessory child (DeviceType.Update). The
 * `update` cap reads its status LIVE off the device's CCU descriptor fields
 * (`firmware` / `availableFirmware` / `updatable` / `firmwareUpdateState`) each
 * call — read-mostly is fine, the CCU descriptor is the source of truth.
 * `installUpdate` triggers the CCU update via the facade `installFirmware`,
 * after the install guard (one install per CCU, duty cycle below the limit).
 */
export class HmUpdateDevice extends HmChildDevice<typeof hmUpdateSchema> {
  /** Unsubscribes for the firmware re-read triggers (`ready` / `connection`). */
  private firmwareTriggerUnsubs: ReadonlyArray<() => void> = []
  /** The library those triggers listen on. */
  private firmwareFacade: Homematic | null = null

  /** The bounded poll that follows a moving firmware update; null when idle. */
  private firmwarePollTimer: ReturnType<typeof setInterval> | null = null
  private firmwarePollStartedAt = 0
  private disposed = false
  /** Whether the descriptor showed this device moving since the install this addon triggered. */
  private sawMovingSinceInstall = false

  constructor(ctx: DeviceContext) {
    super(ctx, hmUpdateSchema)
    this.registerUpdateCap()
    this.attachFirmwareRefresh()
  }

  private registerUpdateCap(): void {
    const provider: InferNativeProvider<typeof updateCapability> = {
      getStatus: async () => readUpdateStatus(this.resolveHmDevice()),
      installUpdate: async () => {
        const facade = this.requireFacade()
        await assertFirmwareInstallAllowed({
          facade,
          integrationId: this.integrationId,
          address: this.address,
          deviceId: this.id,
          logger: this.ctx.logger,
          now: Date.now(),
        })
        await facade.installFirmware(this.address)
        if (this.integrationId !== undefined) {
          noteFirmwareInstallTriggered(this.integrationId, this.address, Date.now())
        }
        this.sawMovingSinceInstall = false
        this.refreshFirmwareSlice()
      },
    }
    this.ctx.registerNativeCap(updateCapability, provider)
    // Seed the runtime-state slice so the device row + hero card (which subscribe
    // to `state.update`) render immediately, then keep it fresh on reconnect /
    // post-seed (see attachFirmwareRefresh) and while an update is moving.
    this.seedFirmwareSlice()
  }

  /** Write the live firmware descriptor into the `update` runtime-state slice. */
  private seedFirmwareSlice(): void {
    const device = this.resolveHmDevice()
    if (device === null) {
      // No descriptor to read (CCU away): keep the last known state, write the
      // cold one only when there is none (D49), and stop following a ghost.
      if (this.runtimeState.getCapState<UpdateStatus>('update') === undefined) {
        this.runtimeState.setCapState('update', COLD_UPDATE)
      }
      this.stopFirmwarePoll('device-gone')
      clearFirmwareInstallTriggered(this.integrationId, this.address)
      return
    }
    this.applyDescriptor(device)
  }

  /** Write a descriptor into the slice and start or stop the poll to match its state. */
  private applyDescriptor(device: HmDevice | null): void {
    this.runtimeState.setCapState('update', readUpdateStatus(device))
    this.syncFirmwarePoll(device)
  }

  /**
   * Re-read the descriptor into the slice. A read that finds no device (CCU
   * disconnected) changes nothing: the last known state stays (D49).
   */
  private refreshFirmwareSlice(): void {
    const device = this.resolveHmDevice()
    if (device === null) {
      this.ctx.logger.debug('homematic firmware refresh: device not readable, slice unchanged', {
        tags: { deviceId: this.id },
        meta: { address: this.address },
      })
      this.stopFirmwarePoll('device-gone')
      clearFirmwareInstallTriggered(this.integrationId, this.address)
      return
    }
    this.applyDescriptor(device)
  }

  /**
   * Follow a moving update (DELIVER_FIRMWARE_IMAGE / PERFORMING_UPDATE) on a
   * bounded interval; stop on a settled state, after FIRMWARE_POLL_MAX_MS, or on
   * dispose. The CCU pushes no event for these transitions.
   */
  private syncFirmwarePoll(device: HmDevice | null): void {
    if (device === null) return
    if (!isFirmwareMoving(device.firmwareUpdateState)) {
      if (this.sawMovingSinceInstall || device.firmwareUpdateState === 'UP_TO_DATE') {
        clearFirmwareInstallTriggered(this.integrationId, this.address)
        this.sawMovingSinceInstall = false
      }
      this.stopFirmwarePoll('settled')
      return
    }
    this.sawMovingSinceInstall = true
    if (this.firmwarePollTimer !== null || this.disposed) return
    this.firmwarePollStartedAt = Date.now()
    this.ctx.logger.info('homematic firmware update moving, polling its state', {
      tags: { deviceId: this.id },
      meta: { address: this.address, state: device.firmwareUpdateState },
    })
    this.firmwarePollTimer = setInterval(() => {
      if (Date.now() - this.firmwarePollStartedAt >= FIRMWARE_POLL_MAX_MS) {
        this.stopFirmwarePoll('max-duration')
        return
      }
      this.refreshFirmwareSlice()
    }, FIRMWARE_POLL_INTERVAL_MS)
  }

  private stopFirmwarePoll(why: string): void {
    if (this.firmwarePollTimer === null) return
    clearInterval(this.firmwarePollTimer)
    this.firmwarePollTimer = null
    this.ctx.logger.info('homematic firmware poll stopped', {
      tags: { deviceId: this.id },
      meta: { address: this.address, why },
    })
  }

  /**
   * The CCU doesn't broadcast firmware-descriptor changes via `valueChanged`, so
   * re-read the descriptor into the slice whenever the library finishes initial
   * seeding (`ready`) or reconnects (`connection`) — mirrors how the channel-
   * bound children replay current values.
   */
  private attachFirmwareRefresh(): void {
    const facade = this.facade
    if (facade === this.firmwareFacade) return
    this.detachFirmwareRefresh()
    if (!facade) return
    this.firmwareFacade = facade
    this.firmwareTriggerUnsubs = [
      facade.on('ready', () => this.seedFirmwareSlice()),
      facade.on('connection', () => this.seedFirmwareSlice()),
      // A CCU `updateDevice` re-discovery: the old HmDevice object is stale, the
      // snapshot is the new descriptor. The poll below stays as a bounded fallback.
      facade.on('deviceUpdated', (event) => {
        if (event.device !== this.address) return
        this.applyDescriptor(event.snapshot)
      }),
    ]
  }

  /** The library of the session changed: listen on the new one and read the firmware from it. */
  protected override followLibrary(): void {
    const before = this.firmwareFacade
    this.attachFirmwareRefresh()
    if (this.firmwareFacade !== null && this.firmwareFacade !== before) this.refreshFirmwareSlice()
  }

  private detachFirmwareRefresh(): void {
    for (const unsub of this.firmwareTriggerUnsubs) {
      try {
        unsub()
      } catch {
        // best-effort — device is being torn down regardless
      }
    }
    this.firmwareTriggerUnsubs = []
    this.firmwareFacade = null
  }

  override async removeDevice(): Promise<void> {
    this.disposed = true
    this.stopFirmwarePoll('disposed')
    clearFirmwareInstallTriggered(this.integrationId, this.address)
    this.detachFirmwareRefresh()
    await super.removeDevice()
  }
}
