import type { EncodeProfile, ProfileSlot } from '@dominevo/types'
import type { CameraSoundSources } from '../camera-sound/camera-sounds.js'
import type {
  JpegAdmission,
  JpegAdmissionInput,
} from '../stream-broker/egress-transcode-manager.js'
import type { AttachableBroker } from '../stream-broker/gop-attach/attachable-broker.js'
import type { ViewConversions } from '../stream-broker/view-conversions.js'

/** What the opener needs of the broker manager. */
export interface MediaLiveSources {
  /** The qualities of a camera, read where its source is held. */
  slots(deviceId: number): Promise<readonly ProfileSlot[]>
  /** May its source be opened now: a camera switched off, or asleep and not asked for by a person. */
  admit(input: JpegAdmissionInput): Promise<JpegAdmission>
  /** The broker of this stream, made if there is none; `null` when there cannot be one. */
  broker(deviceId: number, camStreamId: string): Promise<AttachableBroker | null>
  /** Lets go of a source on another node that was prepared and has no consumer. */
  releaseUnused(deviceId: number, camStreamId: string): Promise<void>
  /** What a stream is converted to for a person who chose it: the shape of the WebRTC view. */
  viewProfile(deviceId: number, camStreamId: string): EncodeProfile
  /** What a stream takes, in kbit/s, as this node measured it; `null` when it did not. */
  rungKbps(deviceId: number, camStreamId: string): number | null
  readonly conversions: ViewConversions
  readonly sounds: CameraSoundSources
}
