import {
  type EgressTranscode,
  type EgressTranscodeRequest,
  type IScopedLogger,
  makeSourceBrokerId,
} from '@dominevo/types'
import type { DetectionBrake } from './detection-brake.js'
import type { EgressTranscodeManager } from './egress-transcode-manager.js'
import type { AttachableBroker } from './gop-attach/attachable-broker.js'

/** What a viewer gets while the brake is on. */
export type ReducedStart = 'lower-stream' | 'small-conversion'

/** The pictures of a conversion that runs, and the reference that keeps it running. */
export interface RunningConversion {
  readonly broker: AttachableBroker
  /** Once per conversion; safe to call again. */
  release(): void
}

/**
 * The conversions of live pictures for a person who watches, the same for both transports (D1293).
 * Equal requests share one child, whoever asks. The brake holds only for one that would start now.
 */
export interface ViewConversions {
  acquire(request: EgressTranscodeRequest): Promise<EgressTranscode>
  release(input: { readonly pipelineKey: string }): Promise<unknown>
  /** Acquires, and finds the pictures. Throws when either cannot be done; nothing is kept then. */
  open(request: EgressTranscodeRequest): Promise<RunningConversion>
  /** It gives pictures already: joining it costs nothing and no time. */
  isRunning(request: EgressTranscodeRequest): boolean
  /** Detection is slow, and this one neither runs nor is starting. */
  startsReduced(request: EgressTranscodeRequest): boolean
  /** One line for each start that was reduced. */
  startedReduced(request: EgressTranscodeRequest, instead: ReducedStart): void
  /** A stream of this node, by the id of its broker. */
  brokerOf(brokerId: string): AttachableBroker | undefined
  /** `true` once full conversions may start again, `false` when `signal` ended the wait. */
  untilFull(signal: AbortSignal): Promise<boolean>
}

export interface ViewConversionsDeps {
  /** Asked for each time: it is made at the first use. */
  readonly egress: () => EgressTranscodeManager
  readonly brake: Pick<DetectionBrake, 'on' | 'untilOff'>
  readonly brokerOf: (brokerId: string) => AttachableBroker | undefined
  readonly logger: IScopedLogger
}

export function createViewConversions(deps: ViewConversionsDeps): ViewConversions {
  const { egress, brake, brokerOf, logger } = deps
  const open = async (request: EgressTranscodeRequest): Promise<RunningConversion> => {
    const { deviceId } = request
    const { pipelineKey, camStreamId } = await egress().acquire(request)
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      egress()
        .release({ pipelineKey })
        .catch((err: unknown) => {
          logger.warn('a live conversion was not released', {
            tags: { deviceId },
            meta: { pipelineKey, error: err instanceof Error ? err.message : String(err) },
          })
        })
    }
    const broker =
      camStreamId === null ? undefined : brokerOf(makeSourceBrokerId(deviceId, camStreamId))
    if (broker === undefined) {
      release()
      throw new Error('the conversion runs, but its pictures are published nowhere on this node')
    }
    return { broker, release }
  }
  return {
    acquire: (request) => egress().acquire(request),
    release: (input) => egress().release(input),
    open,
    isRunning: (request) => egress().stateOf(request) === 'running',
    startsReduced: (request) => brake.on && egress().stateOf(request) === 'none',
    startedReduced: ({ deviceId, tag }, instead) => {
      logger.info('live conversion starts reduced: detection is slower than normal', {
        tags: { deviceId },
        meta: { instead, tag },
      })
    },
    brokerOf,
    untilFull: (signal) => brake.untilOff(signal),
  }
}
