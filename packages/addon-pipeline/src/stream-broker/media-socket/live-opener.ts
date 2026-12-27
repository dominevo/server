import type {
  BrokerConsumerAttribution,
  CamProfile,
  IScopedLogger,
  ProfileSlot,
} from '@dominevo/types'
import type {
  LiveOpener,
  LiveOpening,
  LiveOpenRequest,
  OpenRefusal,
} from '../media-session/index.js'
import type {
  GopAttachHandle,
  GopAttachHandlers,
} from '../stream-broker/gop-attach/gop-attachment.js'
import type {
  JpegAdmission,
  JpegAdmissionInput,
} from '../stream-broker/egress-transcode-manager.js'
import { resolveTierSlot } from '../webrtc/resolve-tier-slot.js'
import { UNUSED_SOURCE_RELEASE_MS } from './limits.js'

/** A broker a live picture can be attached to. */
export interface AttachableBroker {
  attachFromCurrentGop(
    handlers: GopAttachHandlers,
    attribution: BrokerConsumerAttribution,
  ): GopAttachHandle
}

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
}

export interface LiveOpenerDeps {
  readonly sources: MediaLiveSources
  readonly logger: IScopedLogger
  /** Who is asking, for the list of consumers. */
  readonly attribution: BrokerConsumerAttribution
}

const refused = (refusal: OpenRefusal): LiveOpening => ({ ok: false, refusal })
const NO_SOURCE = refused({ reason: 'source-unavailable', fallback: true })

function refusalOf(admission: Extract<JpegAdmission, { admit: false }>): LiveOpening {
  const reason = admission.reason === 'no-source' ? 'source-unavailable' : admission.reason
  // The other transport asks the same camera the same thing, and gets the same answer.
  const asleep = reason === 'battery-asleep' ? { wakeable: true } : {}
  return refused({ reason, fallback: false, ...asleep })
}

const profilesOf = (slots: readonly ProfileSlot[]): readonly CamProfile[] =>
  slots.filter((slot) => slot.sourceCamStreamId !== null).map((slot) => slot.profile)

/** Opens the live picture of a camera as it is, in the quality asked or the nearest there is. */
export function createLiveOpener(deps: LiveOpenerDeps): LiveOpener {
  const { sources, logger, attribution } = deps

  const releaseLater = (deviceId: number, camStreamId: string): void => {
    // Another viewer may be on its way to the same source: what is in use by then stays.
    setTimeout(() => {
      sources.releaseUnused(deviceId, camStreamId).catch((err: unknown) => {
        logger.warn('media stream: an unused source was not released', {
          tags: { deviceId },
          meta: { camStreamId, error: err instanceof Error ? err.message : String(err) },
        })
      })
    }, UNUSED_SOURCE_RELEASE_MS).unref()
  }

  const open = async (
    request: LiveOpenRequest,
    onWaking: () => void,
    signal: AbortSignal,
  ): Promise<LiveOpening> => {
    const { camera: deviceId, profile } = request
    // Which quality fits is chosen with the codec table, and that is not here yet.
    if (profile === 'auto') return refused({ reason: 'command-unsupported', fallback: true })
    const slots = await sources.slots(deviceId)
    if (signal.aborted) return NO_SOURCE
    const hit = resolveTierSlot(slots, deviceId, profile)
    if (hit === null) return NO_SOURCE
    const { camStreamId } = hit
    const liveIntent = request.start.intent === 'play'
    const admission = await sources.admit({ deviceId, camStreamId, liveIntent, onWaking })
    if (signal.aborted) return NO_SOURCE
    if (!admission.admit) return refusalOf(admission)
    const release = (): void => releaseLater(deviceId, camStreamId)
    const broker = await sources.broker(deviceId, camStreamId).catch((err: unknown) => {
      release()
      throw err
    })
    if (broker === null || signal.aborted) {
      release()
      return NO_SOURCE
    }
    return {
      ok: true,
      opened: {
        profiles: [...profilesOf(slots)],
        served: hit.profile,
        codecPath: 'as-is',
        reduced: null,
        audio: false,
        talk: false,
        recorded: false,
      },
      attach: (handlers) => {
        try {
          return broker.attachFromCurrentGop(handlers, attribution)
        } catch (err) {
          release()
          throw err
        }
      },
      release,
    }
  }
  return { open }
}
