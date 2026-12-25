import type {
  DeviceRepointInput,
  DeviceRepointReport,
  IScopedLogger,
  PersonalDeviceKind,
  PersonalDevicePositionAccess,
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
  /** The app version of the last registration; empty when it never reported one. */
  readonly appVersion: string
  readonly lastReportAt: number | null
  /** A watch: the phone it is paired with. */
  readonly pairedWith: number | null
  /** What the phone last said about its position in the background; null = it never said. */
  readonly positionAccess: PersonalDevicePositionAccess | null
}

/** How many fixes of a batch were left out, and why: older than the stored one, or ahead of the hub clock. */
export interface LocationsIgnored {
  readonly stale: number
  readonly future: number
}

/**
 * What the device history did with the trail of a report:
 *  - `none`: the report brought no fix to record;
 *  - `recorded`: it took the fixes (a fix the capture rules skip counts as taken);
 *  - `refused`: it will never take them (recording off for the device, older than the stored ones),
 *    or it has not answered for longer than the bound: the live position moved and they are lost;
 *  - `not-recorded`: it cannot take them NOW; the live position was not moved, so the same fixes
 *    can come again.
 */
export type TrailOutcome = 'none' | 'recorded' | 'refused' | 'not-recorded'

/** What applying one report did on the device. */
export interface PersonalReportOutcome {
  readonly trail: TrailOutcome
  /** Set when a fix of the report was not applied. */
  readonly locationsIgnored: LocationsIgnored | null
  /** Fixes applied (and handed to the device history at their own time). */
  readonly locationsApplied: number
  /** The phone's fixes were not in ascending order; the hub sorted them. */
  readonly locationsSorted: boolean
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
  /** A watch paired again: its installation and the phone it is paired with now (it never reported as them). */
  pairWith(phoneId: number, installationId: string): Promise<void>
  /** A watch whose phone was folded into another record of the same phone: it follows the survivor. */
  repointPairedWith(phoneId: number): Promise<void>
  /**
   * Empty the live position when it is from before the present owner had the device (D1250); true
   * when it was. Decided from the stored fix, so asking again is free. Never throws: an owner that
   * cannot be read changes nothing and is logged.
   */
  dropFormerOwnerPosition(): Promise<boolean>
  /** Write the report's slices; `now` is the hub clock. */
  applyReport(report: PersonalDeviceReportInput, now: number): Promise<PersonalReportOutcome>
}

/**
 * What device-manager says of a device's owner. `unknown` (row missing, not hydrated yet) is NOT
 * `unowned`: only a row that is present with no owner is unowned.
 */
export type OwnerState =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'unowned' }
  | { readonly kind: 'owned'; readonly userId: string }

/** What moving the push registration of a duplicate onto the survivor did. */
export type PushMoveOutcome = 'none' | 'already-moved' | 'moved' | 'kept-survivor'

/** What folding a duplicate phone record into the survivor needs of the kernel (planning#1301). */
export interface PersonalDeviceMergePorts {
  /** Every owner's re-point of the references to a device (device-manager's, dry run or real). */
  repoint(input: DeviceRepointInput): Promise<DeviceRepointReport>
  /** The addon ids installed on the hub (the roster, not the capability list); a failure throws. */
  installedAddons(): Promise<ReadonlySet<string>>
  /** Give the survivor the duplicate's live push registration; the duplicate's row stays. */
  movePush(from: number, to: number): Promise<PushMoveOutcome>
  /** The references moved: drop the duplicate's push row without revoking the relay device the survivor uses. */
  finishPushMove(from: number, to: number): Promise<void>
}

/** Everything the service needs from the kernel; the addon wires the real ones. */
export interface PersonalDevicePorts {
  readonly logger: IScopedLogger
  handles(): readonly PersonalDeviceHandle[]
  handle(deviceId: number): PersonalDeviceHandle | null
  /** Create the device for a registration (not yet owned). */
  createDevice(
    input: PersonalDeviceRegisterInput,
    userId: string,
    pairedWith?: number,
  ): Promise<PersonalDeviceHandle>
  /** The history took the trail of a report: the stays are computed later, off the report. */
  trailRecorded(deviceId: number): void
  /** The owner device-manager holds for a device; null = unowned or unknown. */
  ownerOf(deviceId: number): Promise<string | null>
  /** The owner as device-manager answers it, keeping a missing row apart from an unowned one. */
  ownerState(deviceId: number): Promise<OwnerState>
  /** Wait; the owner sweep confirms an unowned device after a pause. */
  delay(ms: number): Promise<void>
  setOwner(deviceId: number, userId: string): Promise<void>
  /** Remove through device-manager: its tombstone and the removal hooks follow. */
  removeDevice(deviceId: number): Promise<void>
  now(): number
  readonly merge: PersonalDeviceMergePorts
}
