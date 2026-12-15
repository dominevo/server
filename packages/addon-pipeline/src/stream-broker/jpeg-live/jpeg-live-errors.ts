/**
 * Why a JPEG live picture could not be produced. Typed, so the HTTP edge can
 * answer a client with the real reason instead of a flat 500, and so a log line
 * names the cause per camera.
 */
export type JpegLiveRefusalReason =
  /** A sleeping battery camera, and the link carries no live intent: never woken. */
  | 'battery-asleep'
  /** The wake was asked for and the camera did not come up in time. */
  | 'battery-unavailable'
  /** The device has no assigned slot to read a picture from. */
  | 'no-source'
  /** The slot is assigned but its source is not dialled here. */
  | 'source-unavailable'
  /** The pinned ffmpeg is missing or the child could not start. */
  | 'producer-failed'
  /** The per-camera or per-node ffmpeg budget is spent. */
  | 'capacity'

export class JpegLiveRefusedError extends Error {
  readonly reason: JpegLiveRefusalReason
  readonly deviceId: number

  constructor(deviceId: number, reason: JpegLiveRefusalReason, detail: string) {
    super(`jpeg live for device ${String(deviceId)} refused (${reason}): ${detail}`)
    this.name = 'JpegLiveRefusedError'
    this.reason = reason
    this.deviceId = deviceId
  }
}
