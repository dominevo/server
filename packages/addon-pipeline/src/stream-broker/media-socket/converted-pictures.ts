import type { BrokerConsumerAttribution, EgressTranscodeRequest } from '@dominevo/types'
import type { LivePictures } from '../media-session/index.js'
import type {
  GopAttachHandle,
  GopAttachHandlers,
} from '../stream-broker/gop-attach/gop-attachment.js'
import type { RunningConversion } from '../stream-broker/view-conversions.js'
import { reduceProfileForTranscodeDown } from '../webrtc/broker-webrtc-server.js'
import { buildTranscodeEgressRequest } from '../webrtc/transcode-egress-leg.js'
import type { MediaLiveSources } from './live-sources.js'

export interface ViewRequests {
  readonly full: EgressTranscodeRequest
  /** The bottom step of the WebRTC view: 360 lines, 400 kbit/s. */
  readonly small: EgressTranscodeRequest
}

export interface ViewedStream {
  readonly deviceId: number
  readonly camStreamId: string
  /** Who asks, for the log. */
  readonly viewer: string
}

/** The requests the WebRTC view makes for this stream: equal requests share one child. */
export function viewRequestsOf(
  sources: Pick<MediaLiveSources, 'viewProfile'>,
  { deviceId, camStreamId, viewer }: ViewedStream,
): ViewRequests {
  const profile = sources.viewProfile(deviceId, camStreamId)
  const requestFor = (wanted: typeof profile): EgressTranscodeRequest => ({
    ...buildTranscodeEgressRequest({ deviceId, camStreamId, profile: wanted, sessionId: viewer }),
    tag: `media-socket/${viewer}`,
  })
  return { full: requestFor(profile), small: requestFor(reduceProfileForTranscodeDown(profile)) }
}

/** The pictures of a conversion. It is released with the attach, whoever ends that. */
export function convertedPictures(
  conversion: RunningConversion,
  attribution: BrokerConsumerAttribution,
): LivePictures {
  const attach = (handlers: GopAttachHandlers): GopAttachHandle => {
    let handle: GopAttachHandle
    try {
      handle = conversion.broker.attachFromCurrentGop(
        {
          onStart: (start, own) => handlers.onStart(start, releasing(own)),
          onUnit: (unit, own) => handlers.onUnit(unit, releasing(own)),
          onAttached: (report) => handlers.onAttached?.(report),
          onReordering: (own) => handlers.onReordering?.(releasing(own)),
          onClosed: (reason) => {
            conversion.release()
            handlers.onClosed?.(reason)
          },
        },
        attribution,
      )
    } catch (err) {
      conversion.release()
      throw err
    }
    if (handle.phase === 'closed') conversion.release()
    return releasing(handle)
  }
  const releasing = (handle: GopAttachHandle): GopAttachHandle => ({
    get phase() {
      return handle.phase
    },
    close: () => {
      handle.close()
      conversion.release()
    },
  })
  return { attach, release: () => conversion.release() }
}
