import {
  type CapCaller,
  DeviceType,
  EventCategory,
  type IEventBus,
  type IPersonalDeviceSelfProvider,
} from '@dominevo/types'
import { DOORBELL_ACCESS_REFRESH_MS, type DoorbellCallAccess } from './doorbell-call-access.js'
import type { DoorbellCallService } from './doorbell-call-service.js'
import type { DoorbellCallSettingsStore } from './doorbell-call-settings.js'

/**
 * What ties the doorbell call service to the rest of the addon (D1160): the camera a doorbell
 * opens, the gate in front of the app's answer, and the press subscription with its teardown.
 * Kept out of `addon.ts` so each of them has a spec.
 */

/** A device, as far as finding its camera needs. */
export interface CameraLookupDevice {
  readonly type: string
  readonly parentDeviceId: number | null
}

export type CameraDeviceLookup = (deviceId: number) => Promise<CameraLookupDevice | null>

/** The camera behind a doorbell: the device itself, or the camera it is a child of; else null. */
export async function cameraOf(
  getDevice: CameraDeviceLookup,
  deviceId: number,
): Promise<number | null> {
  const device = await getDevice(deviceId)
  if (device === null) return null
  if (device.type === DeviceType.Camera) return deviceId
  if (device.parentDeviceId === null) return null
  const parent = await getDevice(device.parentDeviceId)
  return parent?.type === DeviceType.Camera ? device.parentDeviceId : null
}

export interface CameraViewDeps {
  readonly getDevice: CameraDeviceLookup
  /** Which of `userIds` may open the device (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
}

/**
 * Whether the caller may open `cameraId`: it is a camera, and the caller is an administrator or
 * the hub's access rules let them see it.
 */
export async function callerCanView(
  deps: CameraViewDeps,
  caller: CapCaller,
  cameraId: number,
): Promise<boolean> {
  if ((await cameraOf(deps.getDevice, cameraId)) !== cameraId) return false
  if (caller.isAdmin) return true
  return (await deps.usersWhoSeeDevice(cameraId, [caller.userId])).includes(caller.userId)
}

/** Proves the caller owns the phone and runs as its installation; throws when it does not. */
export interface CallReplyGate {
  assertOwnInstallation(deviceId: number, installationId: string, caller: CapCaller): Promise<void>
}

export type CallReplyMethods = Pick<IPersonalDeviceSelfProvider, 'answerCall' | 'declineCall'>

/**
 * The app's answer and decline. The gate runs FIRST: an answer stops every other phone, so it
 * must come from the phone it names.
 */
export function buildCallReplies(
  gate: CallReplyGate,
  calls: Pick<DoorbellCallService, 'answer' | 'decline'>,
): CallReplyMethods {
  return {
    answerCall: async (input) => {
      await gate.assertOwnInstallation(input.deviceId, input.installationId, input.caller)
      return calls.answer(input.deviceId, input.callId)
    },
    declineCall: async (input) => {
      await gate.assertOwnInstallation(input.deviceId, input.installationId, input.caller)
      return calls.decline(input.deviceId, input.callId)
    },
  }
}

export interface DoorbellCallArming {
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  readonly calls: Pick<DoorbellCallService, 'onPressed' | 'dispose'>
  addDisposer(fn: () => void | Promise<void>): () => void
}

/**
 * Every doorbell press reaches the service, until the addon stops: then the subscription ends
 * and the service lets go of its calls.
 */
export function armDoorbellCalls(arming: DoorbellCallArming): void {
  arming.addDisposer(
    arming.eventBus.subscribe({ category: EventCategory.DoorbellOnPressed }, (event) => {
      void arming.calls.onPressed(event.data.deviceId)
    }),
  )
  arming.addDisposer(() => arming.calls.dispose())
}

export interface DoorbellAccessArming {
  readonly access: Pick<DoorbellCallAccess, 'refresh'>
  readonly lists: Pick<DoorbellCallSettingsStore, 'onChanged'>
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  /** Run `run` every `ms`; the answer stops it. */
  every(ms: number, run: () => void): () => void
  addDisposer(fn: () => void | Promise<void>): () => void
}

/**
 * What refreshes who may see each doorbell: a list loaded or saved, a device that changed (its
 * owner, its sharing), and a period, for the changes of a person's access that no event carries.
 */
export function armDoorbellAccess(arming: DoorbellAccessArming): void {
  const refresh = (): void => void arming.access.refresh()
  arming.lists.onChanged(refresh)
  arming.addDisposer(
    arming.eventBus.subscribe({ category: EventCategory.DeviceMetaChanged }, refresh),
  )
  arming.addDisposer(arming.every(DOORBELL_ACCESS_REFRESH_MS, refresh))
}

/** The persisted rows and the live phones, as far as knowing what is not restored needs. */
export interface PhoneRestoreReads {
  listRows(): Promise<
    readonly {
      readonly id: number
      readonly type: string
      readonly parentDeviceId: number | null
    }[]
  >
  isLive(deviceId: number): boolean
  /** The `userId` in the stored config of a phone. */
  registeredBy(deviceId: number): Promise<unknown>
}

/**
 * The persisted phones registered by `userId` that are not live: not restored yet, or never. A
 * phone with no owner written is nobody's. Rejects while the persisted rows cannot be read.
 */
export async function phonesNotBack(
  reads: PhoneRestoreReads,
  userId: string,
): Promise<readonly number[]> {
  const rows = await reads.listRows()
  const missing = rows.filter(
    (row) =>
      row.type === DeviceType.PersonalDevice &&
      row.parentDeviceId === null &&
      !reads.isLive(row.id),
  )
  const owners = await Promise.all(missing.map((row) => reads.registeredBy(row.id)))
  return missing.filter((_, index) => owners[index] === userId).map((row) => row.id)
}
