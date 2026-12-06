import type { IScopedLogger } from '@dominevo/types'
import type { HmDevice, Homematic } from 'nodehomematic'

/** How often the descriptor is re-read while a firmware image is being delivered or flashed. */
export const FIRMWARE_POLL_INTERVAL_MS = 15_000

/** The longest one transfer-and-flash is followed; after that the poll stops and the next seed decides. */
export const FIRMWARE_POLL_MAX_MS = 20 * 60_000

/** The CCU radio duty cycle, in percent, at or above which a firmware install is refused. */
export const FIRMWARE_INSTALL_MAX_DUTY_CYCLE_PERCENT = 80

/** The version the CCU reports when it holds no firmware file for the device. */
const NO_FIRMWARE_FILE_VERSION = '0.0.0'

/** `0.0.0` means "no firmware file on the CCU": unknown, never a version. */
export function firmwareVersionOrNull(version: string | undefined): string | null {
  if (version === undefined || version === '' || version === NO_FIRMWARE_FILE_VERSION) return null
  return version
}

/** What a provider-verbatim firmware state means for the install lifecycle. */
export interface FirmwarePhase {
  /** The image is being delivered to the device: not yet flashing, not installable again. */
  readonly transferring: boolean
  /** The device is flashing. */
  readonly inProgress: boolean
}

/**
 * The explicit HmIP firmware state machine. NEW_FIRMWARE_AVAILABLE and
 * READY_FOR_UPDATE are installable and idle; DELIVER_FIRMWARE_IMAGE is a
 * transfer (not in progress); PERFORMING_UPDATE is in progress; UP_TO_DATE,
 * IDLE, UNKNOWN, empty and any state not named here are idle.
 */
export function firmwarePhase(state: string | null | undefined): FirmwarePhase {
  switch ((state ?? '').toUpperCase()) {
    case 'DELIVER_FIRMWARE_IMAGE':
      return { transferring: true, inProgress: false }
    case 'PERFORMING_UPDATE':
      return { transferring: false, inProgress: true }
    default:
      return { transferring: false, inProgress: false }
  }
}

/** A state the poll keeps following: the update is moving, not settled. */
export function isFirmwareMoving(state: string | null | undefined): boolean {
  const phase = firmwarePhase(state)
  return phase.transferring || phase.inProgress
}

export type FirmwareRefusalReason = 'install-in-progress' | 'duty-cycle-high' | 'no-integration'

/** An install the addon refuses before it reaches the CCU; `reason` names why. */
export class FirmwareInstallRefusedError extends Error {
  readonly reason: FirmwareRefusalReason
  constructor(reason: FirmwareRefusalReason, message: string) {
    super(message)
    this.name = 'FirmwareInstallRefusedError'
    this.reason = reason
  }
}

/** What the guard reads off the CCU session. */
export type FirmwareGuardFacade = Pick<Homematic, 'devices' | 'listInterfaces'>

/**
 * Installs this addon triggered per CCU (`integrationId`) that the descriptor may
 * not show yet (the CCU answers `installFirmware` before the state moves). An
 * entry is dropped when the device settles or is disposed; the expiry after
 * FIRMWARE_POLL_MAX_MS is only the backstop for an install that never moved.
 */
const triggeredInstalls: Map<string, { address: string; at: number }> = new Map()

/** Remember that an install was just triggered on this CCU. */
export function noteFirmwareInstallTriggered(
  integrationId: string,
  address: string,
  now: number,
): void {
  triggeredInstalls.set(integrationId, { address, at: now })
}

/** Drop this device's triggered install: it settled, or the device is gone. Another device's entry stays. */
export function clearFirmwareInstallTriggered(
  integrationId: string | undefined,
  address: string,
): void {
  if (integrationId === undefined) return
  if (triggeredInstalls.get(integrationId)?.address === address) {
    triggeredInstalls.delete(integrationId)
  }
}

/** Forget every triggered install (tests, shutdown). */
export function clearTriggeredFirmwareInstalls(): void {
  triggeredInstalls.clear()
}

function otherInstallAddress(
  integrationId: string,
  address: string,
  devices: readonly HmDevice[],
  now: number,
): string | null {
  const triggered = triggeredInstalls.get(integrationId)
  if (triggered !== undefined && now - triggered.at >= FIRMWARE_POLL_MAX_MS) {
    triggeredInstalls.delete(integrationId)
  } else if (triggered !== undefined && triggered.address !== address) {
    return triggered.address
  }
  const moving = devices.find(
    (device) => device.address !== address && isFirmwareMoving(device.firmwareUpdateState),
  )
  return moving?.address ?? null
}

/** The highest duty cycle the CCU reports across its interfaces and gateways, or null when none does. */
async function readDutyCycle(facade: FirmwareGuardFacade): Promise<number | null> {
  const interfaces = await facade.listInterfaces()
  let highest: number | null = null
  for (const entry of interfaces) {
    const readings = [entry.dutyCycle, ...entry.gateways.map((gateway) => gateway.dutyCycle)]
    for (const reading of readings) {
      if (typeof reading === 'number' && (highest === null || reading > highest)) {
        highest = reading
      }
    }
  }
  return highest
}

export interface FirmwareGuardInput {
  readonly facade: FirmwareGuardFacade
  readonly integrationId: string | undefined
  readonly address: string
  readonly deviceId: number
  readonly logger: IScopedLogger
  readonly now: number
}

/**
 * Refuse an install the CCU would not survive: another device of the same CCU is
 * already receiving or flashing firmware, or the radio duty cycle is at or above
 * the limit. An unreadable duty cycle allows the install and says so.
 */
export async function assertFirmwareInstallAllowed(input: FirmwareGuardInput): Promise<void> {
  const { facade, integrationId, address, deviceId, logger, now } = input
  if (integrationId === undefined) {
    logger.warn('homematic firmware install refused: the device has no integration', {
      tags: { deviceId },
      meta: { address },
    })
    throw new FirmwareInstallRefusedError(
      'no-integration',
      'This device is not attached to a CCU connection; remove and re-adopt it',
    )
  }
  const other = otherInstallAddress(integrationId, address, facade.devices(), now)
  if (other !== null) {
    logger.warn('homematic firmware install refused: another install is in progress on this CCU', {
      tags: { deviceId },
      meta: { address, other },
    })
    throw new FirmwareInstallRefusedError(
      'install-in-progress',
      `Another firmware install is in progress on this CCU (${other}); wait for it to finish`,
    )
  }
  let dutyCycle: number | null = null
  try {
    dutyCycle = await readDutyCycle(facade)
  } catch (err) {
    logger.warn('homematic firmware install: duty cycle unreadable, install allowed', {
      tags: { deviceId },
      meta: {
        address,
        error: err instanceof Error ? err.message : String(err),
      },
    })
    return
  }
  if (dutyCycle === null) {
    logger.info('homematic firmware install: CCU reports no duty cycle, install allowed', {
      tags: { deviceId },
      meta: { address },
    })
    return
  }
  if (dutyCycle >= FIRMWARE_INSTALL_MAX_DUTY_CYCLE_PERCENT) {
    logger.warn('homematic firmware install refused: CCU duty cycle too high', {
      tags: { deviceId },
      meta: {
        address,
        dutyCycle,
        limit: FIRMWARE_INSTALL_MAX_DUTY_CYCLE_PERCENT,
      },
    })
    throw new FirmwareInstallRefusedError(
      'duty-cycle-high',
      `The CCU radio duty cycle is ${dutyCycle}% (limit ${FIRMWARE_INSTALL_MAX_DUTY_CYCLE_PERCENT}%); try again later`,
    )
  }
}
