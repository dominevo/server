import {
  DOORBELL_CALL_RING_MS,
  type CapCaller,
  type IScopedLogger,
  type PersonalDeviceSendSelfTestCallInput,
  type PersonalDeviceSendSelfTestCallResult,
} from '@dominevo/types'
import type { CallDropReason } from './call-push-sender.js'
import type { SelfTestGate, SelfTestOwnerCheck } from '../push/personal-push-service.js'
import type { DoorbellCallService } from './doorbell-call-service.js'

/**
 * The owner's test call (planning#1236): a phone rings ITSELF through the ring path of a real
 * doorbell press. This class only decides WHO may ring WHAT; the ring, its timeout and its
 * cancel are `DoorbellCallService`'s, so a test proves the path a press takes.
 */

export interface SelfTestCallPorts {
  readonly logger: IScopedLogger
  /** The caller owns the phone, as the installation the app names; spends nothing. */
  checkOwner(
    deviceId: number,
    caller: CapCaller,
    installationId?: string,
  ): Promise<SelfTestOwnerCheck>
  /** Spend one slot of the same rate limit as the test push. */
  admit(deviceId: number, caller: CapCaller): SelfTestGate
  /** Why a call push to this phone cannot leave right now; null when it can. */
  ringRefusal(phoneDeviceId: number): Promise<CallDropReason | null>
  /** The camera of each doorbell with a call list, in doorbell id order. */
  doorbellCameras(): readonly number[]
  /** Whether `cameraId` is a camera the caller may open. */
  canView(caller: CapCaller, cameraId: number): Promise<boolean>
  /** Every camera, in id order. */
  allCameras(): Promise<readonly number[]>
  readonly calls: Pick<DoorbellCallService, 'startTestCall'>
}

type SelfTestCallInput = PersonalDeviceSendSelfTestCallInput & {
  readonly caller: CapCaller
}

export class SelfTestCallService {
  constructor(private readonly ports: SelfTestCallPorts) {}

  async send(input: SelfTestCallInput): Promise<PersonalDeviceSendSelfTestCallResult> {
    const tags = { deviceId: input.deviceId }
    const owner = await this.ports.checkOwner(input.deviceId, input.caller, input.installationId)
    if (owner !== 'owner') return { status: 'refused', reason: owner }
    // Everything that can never ring is refused BEFORE the rate limit is spent.
    const cameraId = await this.cameraOf(input)
    if (cameraId === 'not-visible') {
      this.ports.logger.warn('doorbell test call refused: the camera is not the caller’s to see', {
        tags,
        meta: { reason: 'camera-not-visible', cameraId: input.cameraId },
      })
      return { status: 'refused', reason: 'camera-not-visible' }
    }
    if (cameraId === 'none') {
      this.ports.logger.warn('doorbell test call refused: the caller sees no camera', {
        tags,
        meta: { reason: 'no-camera' },
      })
      return { status: 'refused', reason: 'no-camera' }
    }
    const refusal = await this.ports.ringRefusal(input.deviceId)
    if (refusal !== null) {
      this.ports.logger.warn(`doorbell test call refused: ${refusal}`, {
        tags,
        meta: { reason: refusal, cameraId },
      })
      return refusal === 'no-call-token'
        ? { status: 'refused', reason: 'no-call-token' }
        : { status: 'refused', reason: 'not-ringable', detail: refusal }
    }
    const gate = this.ports.admit(input.deviceId, input.caller)
    if (gate.kind === 'rate-limited') {
      return { status: 'refused', reason: 'rate-limited', retryAfter: gate.retryAfter }
    }
    const ringSeconds = input.ringSeconds ?? DOORBELL_CALL_RING_MS / 1000
    const started = await this.ports.calls.startTestCall({
      phoneDeviceId: input.deviceId,
      cameraId,
      logDeviceId: cameraId,
      ringMs: ringSeconds * 1000,
      delayMs: (input.delaySeconds ?? 0) * 1000,
      ...(input.end === undefined
        ? {}
        : {
            end: {
              kind: input.end.kind,
              afterMs: input.end.afterSeconds * 1000,
            },
          }),
    })
    if (started.status === 'refused') {
      return {
        status: 'refused',
        reason: started.reason,
        ...(started.detail === undefined ? {} : { detail: started.detail }),
      }
    }
    const end = input.end === undefined ? {} : { end: input.end }
    if (started.status === 'scheduled') {
      return {
        status: 'scheduled',
        callId: started.callId,
        cameraId,
        ringSeconds,
        startsAtMs: started.startsAtMs,
        ...end,
      }
    }
    return {
      status: 'sent',
      callId: started.callId,
      cameraId,
      ringSeconds,
      ...end,
    }
  }

  /** The camera asked for (it must be the caller's to see), else the first one that is. */
  private async cameraOf(input: SelfTestCallInput): Promise<number | 'none' | 'not-visible'> {
    if (input.cameraId !== undefined) {
      return (await this.ports.canView(input.caller, input.cameraId))
        ? input.cameraId
        : 'not-visible'
    }
    for (const cameraId of [...this.ports.doorbellCameras(), ...(await this.ports.allCameras())]) {
      if (await this.ports.canView(input.caller, cameraId)) return cameraId
    }
    return 'none'
  }
}
