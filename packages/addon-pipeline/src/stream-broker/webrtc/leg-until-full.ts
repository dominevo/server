import {
  type BrokerConsumerAttribution,
  type EncodedPacket,
  errMsg,
  type IScopedLogger,
} from '@dominevo/types'
import type { AttachableBroker } from '../stream-broker/gop-attach/attachable-broker.js'
import { convertH264ToAnnexB, isH264IdrAccessUnit } from './h264-utils.js'
import type { TranscodeEgressLeg } from './transcode-egress-leg.js'

/** A lower stream of the camera that the client takes as it is, in the place of a conversion. */
export interface LowerStream {
  readonly camStreamId: string
  readonly broker: AttachableBroker
  readonly attribution: BrokerConsumerAttribution
  /** Lets go of what held the stream until it was attached. */
  readonly release: () => void
}

/** From the keyframe of the GOP its broker holds, parameter sets included. */
export function lowerStreamLeg(lower: LowerStream): TranscodeEgressLeg {
  return {
    camStreamId: lower.camStreamId,
    pipelineKey: `lower-stream:${lower.camStreamId}`,
    encoder: 'copy',
    decodeHwAccel: null,
    attachVideo: (onPacket) => {
      const handle = lower.broker.attachFromCurrentGop(
        {
          onStart: () => {},
          onUnit: ({ data, keyframe, mediaMs }) => {
            onPacket({ type: 'video', data, keyframe, pts: mediaMs, dts: mediaMs, codec: 'h264' })
          },
        },
        lower.attribution,
      )
      lower.release()
      return () => handle.close()
    },
    release: async () => lower.release(),
  }
}

export interface LegUntilFullDeps {
  readonly deviceId: number
  readonly logger: IScopedLogger
  /** What is shown meanwhile. */
  readonly first: TranscodeEgressLeg
  /** The full conversion, when it may start. `null`: `signal` ended the wait. */
  readonly full: (signal: AbortSignal) => Promise<TranscodeEgressLeg | null>
}

/**
 * The transcode leg of a session that starts reduced (D1293): it goes over to the full conversion at
 * a keyframe, by itself. The session sees one leg.
 */
export class LegUntilFull implements TranscodeEgressLeg {
  readonly camStreamId: string
  readonly pipelineKey: string
  readonly encoder: string
  readonly decodeHwAccel: string | null
  private readonly over = new AbortController()
  private detachFirst: (() => void) | null = null
  private detachFull: (() => void) | null = null
  /** The ones to release at the end: the first until it is replaced, then the full one. */
  private held: readonly TranscodeEgressLeg[]

  constructor(private readonly deps: LegUntilFullDeps) {
    const { first } = deps
    this.camStreamId = first.camStreamId
    this.pipelineKey = first.pipelineKey
    this.encoder = first.encoder
    this.decodeHwAccel = first.decodeHwAccel
    this.held = [first]
  }

  attachVideo(onPacket: (packet: EncodedPacket) => void): () => void {
    this.detachFirst = this.deps.first.attachVideo(onPacket)
    void this.goOver(onPacket)
    return () => {
      this.over.abort()
      this.detachFirst?.()
      this.detachFull?.()
    }
  }

  async release(): Promise<void> {
    this.over.abort()
    const held = this.held
    this.held = []
    await Promise.all(held.map((leg) => leg.release()))
  }

  private async goOver(onPacket: (packet: EncodedPacket) => void): Promise<void> {
    const { signal } = this.over
    const { deviceId, logger, first } = this.deps
    try {
      const full = await this.deps.full(signal)
      if (full === null) return
      if (signal.aborted) return await full.release()
      this.held = [...this.held, full]
      let began = false
      this.detachFull = full.attachVideo((packet) => {
        if (signal.aborted) return
        if (!began) {
          if (!isH264IdrAccessUnit(convertH264ToAnnexB(packet.data))) return
          began = true
          this.detachFirst?.()
          this.detachFirst = null
          this.held = this.held.filter((leg) => leg !== first)
          first.release().catch((err: unknown) => this.notReleased(err))
          logger.info('WebRTC: the full conversion replaces the reduced picture', {
            tags: { deviceId },
            meta: { from: this.pipelineKey, to: full.pipelineKey },
          })
        }
        onPacket(packet)
      })
    } catch (err) {
      logger.warn('WebRTC: the full conversion does not come, the reduced picture stays', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
    }
  }

  private notReleased(err: unknown): void {
    this.deps.logger.warn('WebRTC: the reduced picture was not released', {
      tags: { deviceId: this.deps.deviceId },
      meta: { pipelineKey: this.pipelineKey, error: errMsg(err) },
    })
  }
}
