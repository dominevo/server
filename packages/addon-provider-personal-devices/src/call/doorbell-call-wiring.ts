import {
  type CapCaller,
  DeviceType,
  EventCategory,
  type IEventBus,
  type IPersonalDeviceAppProvider,
} from '@dominevo/types'
import type { DoorbellCallService } from './doorbell-call-service.js'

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

/** Proves the caller owns the phone and runs as its installation; throws when it does not. */
export interface CallReplyGate {
  assertOwnInstallation(deviceId: number, installationId: string, caller: CapCaller): Promise<void>
}

export type CallReplyMethods = Pick<IPersonalDeviceAppProvider, 'answerCall' | 'declineCall'>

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
