import type {
  IScopedLogger,
  PersonalDeviceKind,
  PersonalDeviceRegisterInput,
  PersonalDeviceReportInput,
} from '@dominevo/types'
import type { PersonalReadingKind } from './config.js'

/** What the service reads of a device's persisted config. */
export interface PersonalDeviceSnapshot {
  readonly installationId: string
  readonly userId: string
  readonly name: string
  readonly kind: PersonalDeviceKind
  readonly model: string
  readonly lastReportAt: number | null
}

/** Why a reported fix was not applied: older than the stored one, or dated ahead of the hub clock. */
export type LocationIgnored =
  | { readonly reason: 'stale'; readonly storedFixAt: number; readonly reportedFixAt: number }
  | { readonly reason: 'future'; readonly hubNow: number; readonly reportedFixAt: number }

/** What applying one report did on the device. */
export interface PersonalReportOutcome {
  /** Set when the reported location fix was older than the stored one and was not applied. */
  readonly locationIgnored: LocationIgnored | null
  /** Readings that appeared for the first time; their accessory children were created. */
  readonly newReadings: readonly PersonalReadingKind[]
}

/** The live device, as the service drives it. */
export interface PersonalDeviceHandle {
  readonly deviceId: number
  snapshot(): PersonalDeviceSnapshot
  /** Refresh the descriptive fields a re-registration carries. */
  refreshInfo(input: PersonalDeviceRegisterInput): Promise<void>
  /** Point the record at the installation the app runs as now. */
  rebind(installationId: string): Promise<void>
  /** Write the report's slices; `now` is the hub clock. */
  applyReport(report: PersonalDeviceReportInput, now: number): Promise<PersonalReportOutcome>
}

/** Everything the service needs from the kernel; the addon wires the real ones. */
export interface PersonalDevicePorts {
  readonly logger: IScopedLogger
  handles(): readonly PersonalDeviceHandle[]
  handle(deviceId: number): PersonalDeviceHandle | null
  /** Create the device for a registration (not yet owned). */
  createDevice(input: PersonalDeviceRegisterInput, userId: string): Promise<PersonalDeviceHandle>
  /** The owner device-manager holds for a device; null = unowned or unknown. */
  ownerOf(deviceId: number): Promise<string | null>
  setOwner(deviceId: number, userId: string): Promise<void>
  /** Remove through device-manager: its tombstone and the removal hooks follow. */
  removeDevice(deviceId: number): Promise<void>
  now(): number
}
