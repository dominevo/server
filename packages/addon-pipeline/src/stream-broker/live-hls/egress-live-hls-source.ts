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
import type { CamProfile, EgressTranscodeRequest, IScopedLogger } from '@dominevo/types'

import type {
  EgressCopyPreview,
  EgressFragmentHandle,
  EgressFragmentRequest,
} from '../stream-broker/egress-transcode-manager.js'
import type { LiveHlsSource, LiveHlsSourcePort } from './live-hls-producers.js'

/** The two manager methods this reads, so a spec can hand it a small fake. */
export interface LiveHlsEgressPort {
  acquireFragments(request: EgressFragmentRequest): Promise<EgressFragmentHandle>
  release(input: { pipelineKey: string }): Promise<unknown>
  /** What the manager WOULD decide for this request, before it spawns anything. */
  previewCopy(request: EgressTranscodeRequest): EgressCopyPreview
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
      const encode: EgressTranscodeRequest = {
        deviceId,
        source: { kind: 'profile', profile },
        encode: { video: { codec: 'source' }, audio: { codec: 'aac' } },
        tag: 'live-hls',
      }
      // Ask BEFORE the manager spawns: a source whose facts prove it cannot be copied is refused
      // without ever starting an encode child. Where a fact is unknown the manager's own decision
      // stays the judge (it encodes on any unknown), and the check after the acquire catches it.
      const preview = deps.egress.previewCopy(encode)
      if (!preview.copy && preview.factsKnown) {
        deps.logger.warn('live hls: the source cannot be copied — refused before any encode', {
          tags: { deviceId },
          meta: { profile, unsatisfied: preview.unsatisfied },
        })
        throw new LiveHlsTranscodeRequiredError(deviceId)
      }
      if (!preview.copy) {
        deps.logger.info(
          'live hls: the source facts are unknown — trying, will refuse if it encodes',
          {
            tags: { deviceId },
            meta: { profile, unsatisfied: preview.unsatisfied },
          },
        )
      }
      const handle = await deps.egress.acquireFragments({
        encode,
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
