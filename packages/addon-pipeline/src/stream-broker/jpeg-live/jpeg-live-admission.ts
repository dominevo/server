/**
 * May a JPEG live child START for this camera now?
 *
 * A camera that SLEEPS is woken only when the request carries live intent (a
 * link minted for an event): a link that leaked, or a poller with no event
 * behind it, must never cost a battery camera a wake. Anything else (mains,
 * awake) is admitted. A sleeper whose state cannot be read is treated as
 * asleep: the only unsafe answer here is "probably awake".
 *
 * A function of its collaborators, so the policy is specified without a broker.
 */
import type {
  JpegAdmission,
  JpegAdmissionInput,
} from '../stream-broker/egress-transcode-manager.js'

export interface JpegAdmissionPorts {
  /** The device is switched off by the operator. */
  isDisabled(deviceId: number): boolean
  /** `true` sleeps, `false` mains, `null` unknown. */
  isSleeper(deviceId: number): Promise<boolean | null>
  /** `sleeping` as last reported, or `null` when never read. */
  readSleeping(deviceId: number): Promise<boolean | null>
  /**
   * Wake the camera and wait for its stream. Resolves `null` on success, or
   * the reason it could not be had.
   */
  wake(deviceId: number, camStreamId: string): Promise<string | null>
  info(message: string, deviceId: number, meta: Record<string, unknown>): void
}

export async function decideJpegAdmission(
  ports: JpegAdmissionPorts,
  input: JpegAdmissionInput,
): Promise<JpegAdmission> {
  const { deviceId, camStreamId, liveIntent } = input
  if (ports.isDisabled(deviceId)) {
    return { admit: false, reason: 'source-unavailable', detail: 'the device is switched off' }
  }
  if ((await ports.isSleeper(deviceId)) !== true) return { admit: true }
  const sleeping = await ports.readSleeping(deviceId)
  if (sleeping === false) return { admit: true }
  if (!liveIntent) {
    ports.info('jpeg live: a sleeping battery camera is NOT woken — no live intent', deviceId, {
      stateKnown: sleeping !== null,
    })
    return {
      admit: false,
      reason: 'battery-asleep',
      detail: sleeping === null ? 'sleep state unknown' : 'the camera is asleep',
    }
  }
  input.onWaking?.()
  const failure = await ports.wake(deviceId, camStreamId)
  if (failure !== null) return { admit: false, reason: 'battery-unavailable', detail: failure }
  return { admit: true }
}
