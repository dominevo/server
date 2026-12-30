import type { BrokerConsumerAttribution, IScopedLogger } from '@dominevo/types'
import type { LivePictures } from '../media-session/index.js'
import type { AttachableBroker } from '../stream-broker/gop-attach/attachable-broker.js'
import type { ResolvedTierSlot } from '../webrtc/resolve-tier-slot.js'
import { UNUSED_SOURCE_RELEASE_MS } from './limits.js'
import type { MediaLiveSources } from './live-sources.js'
import { readSourceCodec, type SourceCodec } from './source-codec.js'

/** A stream of a camera that is dialled, and what its pictures are. */
export interface HeldSource {
  readonly slot: ResolvedTierSlot
  readonly codec: SourceCodec | null
  /** Its pictures, for the one who asked. */
  pictures(attribution: BrokerConsumerAttribution): LivePictures
  /** It is not shown after all. */
  release(): void
}

interface Hold {
  attached(): void
  release(): void
}

/** Attaches a page, and lets go of what was held for it when that is done or fails. */
function picturesOf(
  broker: AttachableBroker,
  attribution: BrokerConsumerAttribution,
  held: Hold,
): LivePictures {
  return {
    attach: (handlers) => {
      try {
        const handle = broker.attachFromCurrentGop(handlers, attribution)
        held.attached()
        return handle
      } catch (err) {
        held.release()
        throw err
      }
    },
    release: () => held.release(),
  }
}

export interface SourceHolder {
  /** A source that was asked for is not used: it goes after a while, unless somebody uses it. */
  letGoLater(deviceId: number, camStreamId: string): void
  /** `null`: there cannot be one, or nobody waits any more. */
  hold(deviceId: number, slot: ResolvedTierSlot, signal: AbortSignal): Promise<HeldSource | null>
}

export function createSourceHolder(
  sources: Pick<MediaLiveSources, 'broker' | 'releaseUnused'>,
  logger: IScopedLogger,
): SourceHolder {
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

  return {
    letGoLater: releaseLater,
    hold: async (deviceId, slot, signal) => {
      const letGo = (): void => releaseLater(deviceId, slot.camStreamId)
      try {
        const broker = await sources.broker(deviceId, slot.camStreamId)
        if (broker === null || signal.aborted) {
          letGo()
          return null
        }
        const reading = await readSourceCodec(broker, signal)
        const release = (): void => {
          reading.release()
          letGo()
        }
        if (signal.aborted) {
          release()
          return null
        }
        return {
          slot,
          codec: reading.codec,
          pictures: (attribution) =>
            picturesOf(broker, attribution, { attached: () => reading.release(), release }),
          release,
        }
      } catch (err) {
        letGo()
        throw err
      }
    },
  }
}
