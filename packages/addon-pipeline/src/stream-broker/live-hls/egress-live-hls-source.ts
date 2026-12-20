/**
 * The real {@link LiveHlsSourcePort}: a part-cut `fragments` acquisition on the node's egress
 * manager (planning#1359).
 *
 * The request is the narrowest one the manager can answer by COPY: the video codec is `source`
 * (whatever the stream speaks, resolved by the manager), nothing else is constrained, and the
 * audio is AAC in-band (the manager's fragment transport carries every audio codec as AAC, which
 * is what a G.711 or Opus camera needs to be heard through HLS).
 *
 * There is no transcode leg. A child that came back transcoded (the source's codec or geometry
 * could not be proven, so the manager chose to encode) is released and refused: an LL-HLS viewer
 * must not silently become an encode on the hub.
 */
import type { CamProfile, IScopedLogger } from '@dominevo/types'

import type {
  EgressFragmentHandle,
  EgressFragmentRequest,
} from '../stream-broker/egress-transcode-manager.js'
import type { LiveHlsSource, LiveHlsSourcePort } from './live-hls-producers.js'

/** The two manager methods this reads, so a spec can hand it a small fake. */
export interface LiveHlsEgressPort {
  acquireFragments(request: EgressFragmentRequest): Promise<EgressFragmentHandle>
  release(input: { pipelineKey: string }): Promise<unknown>
}

/** The source was reachable but would have to be re-encoded. */
export class LiveHlsTranscodeRequiredError extends Error {
  constructor(readonly deviceId: number) {
    super(`live hls: device ${String(deviceId)} cannot be remuxed by copy`)
    this.name = 'LiveHlsTranscodeRequiredError'
  }
}

export function createEgressLiveHlsSource(deps: {
  readonly logger: IScopedLogger
  readonly egress: LiveHlsEgressPort
  /** The part cadence handed to the muxer (`LIVE_HLS_PART_TARGET_MS`). */
  readonly partTargetMs: number
}): LiveHlsSourcePort {
  return {
    async open(deviceId: number, profile: CamProfile): Promise<LiveHlsSource> {
      const handle = await deps.egress.acquireFragments({
        encode: {
          deviceId,
          source: { kind: 'profile', profile },
          encode: { video: { codec: 'source' }, audio: { codec: 'aac' } },
          tag: 'live-hls',
        },
        fragmentMs: deps.partTargetMs,
        cut: 'part',
      })
      // `fragmentLengthEnforced` is "the child encodes": false exactly on the copy branch.
      if (handle.fragmentLengthEnforced) {
        deps.logger.warn('live hls: the source cannot be copied — refusing, no transcode leg', {
          tags: { deviceId },
          meta: { profile, pipelineKey: handle.pipelineKey },
        })
        await deps.egress.release({ pipelineKey: handle.pipelineKey })
        throw new LiveHlsTranscodeRequiredError(deviceId)
      }
      return {
        plane: handle.plane,
        stop: async () => {
          await deps.egress.release({ pipelineKey: handle.pipelineKey })
        },
      }
    },
  }
}
