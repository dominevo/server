/**
 * Frame admission — what runs BEFORE `processFrame`: the departure
 * confirmation look (a one-shot occupancy burst asked of the runner) and the
 * inference-result handler (runner attribution, delivery-lag fold, then the
 * hand-off to `processFrame`). Moved out of `pipeline-analytics/index.ts`
 * verbatim (Plan B, extraction 6): only the visibility of the two entry points
 * changed. Every dependency is read through the deps object.
 */
import {
  type AddonContext,
  type DetailStepAnnounce,
  type DetectionSource,
  type FrameHandle,
  type FrameResult,
  type InferenceOccasion,
  nodePin,
  toNodeId,
  type PipelineInferenceResultPayload,
} from '@dominevo/types'
import { type FrameLagObserver, isAlarmingLagReport, lagVerdict } from '../frame-lag-observer.js'
import type { ConfirmationLookReport } from '../pipeline/stationary/stationary-types.js'
import type { FrameState } from './frame-state.js'

/**
 * How long one call of a confirmation look (the attachment read, one node's
 * burst) may take. Two nodes plus the read stay inside the registry's window for
 * an unanswered look, so a node that never answers costs a bounded wait, never
 * a stuck ask.
 */
export const LOOK_CALL_TIMEOUT_MS = 4_000

function withCallTimeout<T>(call: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${what} timed out after ${String(LOOK_CALL_TIMEOUT_MS)} ms`))
    }, LOOK_CALL_TIMEOUT_MS)
    timer.unref?.()
    call.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/** The ask the stationary registry makes of {@link FrameAdmission.requestConfirmationLook}. */
export interface ConfirmationLookAsk {
  deviceId: number
  entryId: string
  afterMs: number
  frames: number
  /** Told once whether the runner answered, refused or could not be asked. */
  onSettled: (outcome: ConfirmationLookReport) => void
}

/** `processFrame`'s arguments, in order — the one thing admission hands on. */
export type ProcessFrameFn = (
  deviceId: number,
  frame: FrameResult,
  source: DetectionSource,
  rawFrameHandle?: FrameHandle,
  detailSteps?: readonly DetailStepAnnounce[],
  occasion?: InferenceOccasion,
  producerNodeId?: string,
  capturedAt?: number,
) => Promise<void>

/** What frame admission reads from the addon. */
export interface FrameAdmissionDeps {
  /** The addon context — throws outside the initialized window. */
  readonly ctx: () => AddonContext
  readonly frameState: FrameState
  readonly frameLag: FrameLagObserver
  readonly shuttingDown: () => boolean
  readonly processFrame: ProcessFrameFn
}

export class FrameAdmission {
  constructor(private readonly deps: FrameAdmissionDeps) {}

  private get ctx(): AddonContext {
    return this.deps.ctx()
  }

  private get frameState(): FrameState {
    return this.deps.frameState
  }

  /**
   * Ask the runner to look at a camera once more, shortly after a departure was
   * armed — see `StationaryRegistryDeps.requestConfirmationLook` for why, and
   * the cap's `requestOccupancyBurst` for the two numbers that shape the ask.
   *
   * WHERE the look goes is decided when it is DISPATCHED, not when it was asked
   * and not from a remembered node: the node the orchestrator has the camera
   * attached to NOW, then the node the last frames came from. A runner that does
   * not hold the camera (or is not watching it) refuses with a named reason and
   * the next candidate is asked once — two asks at most, no loop. 21 Dec: the
   * look went to a node the camera had left, was refused three times and the
   * departure was lost.
   *
   * Fire-and-forget by construction. This is an OPTIMISATION of a path that
   * already terminates on its own, so a failure here must cost nothing but a
   * log line — and the outcome it reports (`answered`, `refused`, `failed`) is
   * what lets the registry decide on the evidence instead of waiting for ever.
   */
  requestConfirmationLook(ask: ConfirmationLookAsk): void {
    const key = `${String(ask.deviceId)}:${ask.entryId}`
    // An entry that re-arms while a look is pending keeps the first timer: the
    // second would land inside the same window and be refused as already
    // bursting, and stacking them is how a quiet camera acquires a queue.
    if (this.frameState.pendingConfirmationLooks.has(key)) return
    const runnerApi = this.ctx.api.pipelineRunner
    if (!runnerApi?.requestOccupancyBurst) {
      // No runner to ask is a look that cannot answer: the registry must not
      // read the silence that follows as an empty spot.
      this.ctx.logger.debug('departure confirmation look not asked — no runner to ask', {
        tags: { deviceId: ask.deviceId },
        meta: { entryId: ask.entryId },
      })
      ask.onSettled('failed')
      return
    }
    const timer = setTimeout(() => {
      this.frameState.pendingConfirmationLooks.delete(key)
      if (this.deps.shuttingDown()) return
      void this.dispatchConfirmationLook(ask).then(
        (outcome) => ask.onSettled(outcome),
        (err: unknown) => {
          this.ctx.logger.debug('departure confirmation look failed', {
            tags: { deviceId: ask.deviceId },
            meta: { entryId: ask.entryId, error: String(err) },
          })
          ask.onSettled('failed')
        },
      )
    }, ask.afterMs)
    timer.unref?.()
    this.frameState.pendingConfirmationLooks.set(key, timer)
  }

  /** The nodes a look may go to, in order: attached now, then last seen. */
  private async lookCandidates(deviceId: number): Promise<readonly string[]> {
    const nodes: string[] = []
    const read = this.ctx.api.pipelineOrchestrator?.getPipelineAssignment?.query({ deviceId })
    const assignment = await (read === undefined
      ? Promise.resolve(null)
      : withCallTimeout(read, 'attachment read')
    ).catch((err: unknown) => {
      this.ctx.logger.debug(
        'departure confirmation look — attachment unknown, using the last runner',
        {
          tags: { deviceId },
          meta: { error: String(err) },
        },
      )
      return null
    })
    if (assignment) nodes.push(toNodeId(assignment.agentNodeId))
    const last = this.frameState.lastRunnerNodeByDevice.get(deviceId)
    if (last !== undefined && !nodes.includes(toNodeId(last))) nodes.push(toNodeId(last))
    return nodes
  }

  /**
   * Ask each candidate node once, in order, until one takes the look. A refusal
   * is NAMED by the runner, so it is logged as one: `not-attached` and
   * `not-watching` mean "another node may hold this camera" and move on;
   * `battery-asleep` is a protection and ends the search (D173); `already-bursting`
   * is a look already on its way, which is an answer.
   */
  private async dispatchConfirmationLook(
    ask: ConfirmationLookAsk,
  ): Promise<ConfirmationLookReport> {
    const runnerApi = this.ctx.api.pipelineRunner
    const nodes = await this.lookCandidates(ask.deviceId)
    if (nodes.length === 0 || !runnerApi?.requestOccupancyBurst) {
      this.ctx.logger.debug('departure confirmation look not asked — no node holds the camera', {
        tags: { deviceId: ask.deviceId },
        meta: { entryId: ask.entryId },
      })
      return 'failed'
    }
    let outcome: ConfirmationLookReport = 'failed'
    for (const nodeId of nodes) {
      try {
        const answer = await withCallTimeout(
          runnerApi.requestOccupancyBurst.mutate(
            { deviceId: ask.deviceId, frames: ask.frames, reason: 'stationary-departure-confirm' },
            nodePin(nodeId),
          ),
          `burst on ${nodeId}`,
        )
        if (answer.started || answer.refusedBecause === 'already-bursting') {
          this.ctx.logger.debug('departure confirmation look answered', {
            tags: { deviceId: ask.deviceId },
            meta: { entryId: ask.entryId, nodeId, refusedBecause: answer.refusedBecause },
          })
          return 'answered'
        }
        outcome = 'refused'
        this.ctx.logger.debug('departure confirmation look refused', {
          tags: { deviceId: ask.deviceId },
          meta: { entryId: ask.entryId, nodeId, refusedBecause: answer.refusedBecause },
        })
        if (answer.refusedBecause === 'battery-asleep') return outcome
      } catch (err: unknown) {
        this.ctx.logger.debug('departure confirmation look failed', {
          tags: { deviceId: ask.deviceId },
          meta: { entryId: ask.entryId, nodeId, error: String(err) },
        })
      }
    }
    return outcome
  }

  async handleInferenceResult(data: PipelineInferenceResultPayload): Promise<void> {
    if (this.deps.shuttingDown()) return
    const { deviceId, frame } = data
    // WHICH runner is analysing this camera. Taken from the frames themselves
    // rather than from a placement read: the payload already names its producer,
    // and a camera this node never hears from is one it must not pin a call at.
    if (data.nodeId.length > 0) this.frameState.lastRunnerNodeByDevice.set(deviceId, data.nodeId)
    // Delivery lag, before a single line of analysis runs. This process — ONE
    // process for every camera — goes silent for 10+ s about three times an
    // hour (measured 2026-09-09), and a silence followed by a burst-drain is
    // produced identically by two different mechanisms:
    //
    //   busLagMs ~ 13 000  → STARVED: the runner or hub-main delivered late.
    //                        Analytics is innocent; the fix is upstream.
    //   busLagMs ~ 0 while positions still land 13 s late
    //                      → WAITING: the stall is inside `processFrame`, and
    //                        `RawGlobalStoreMirror.resolve()` — the one
    //                        cross-camera serializer on this path — is the
    //                        first place to look.
    //
    // Read the DELTA against a camera's own baseline, never the absolute:
    // `emittedAt` is stamped on the runner's node and this clock is ours.
    // `frame-lag-observer.ts` carries the full reasoning, the throttle (one
    // aggregate line per device per 30 s, worst-case preserved) and why an
    // absent stamp is `unknown` and never 0 (D8).
    const lag = this.deps.frameLag.observe(deviceId, Date.now(), data.emittedAt, data.capturedAt)
    if (lag !== null) {
      const verdict = lagVerdict(lag)
      const line = isAlarmingLagReport(lag)
        ? this.ctx.logger.warn.bind(this.ctx.logger)
        : this.ctx.logger.info.bind(this.ctx.logger)
      line('pipeline-analytics frame lag', {
        tags: { deviceId },
        meta: {
          verdict,
          frames: lag.frames,
          windowMs: lag.windowMs,
          busLagMaxMs: lag.busLagMaxMs,
          busLagMinMs: lag.busLagMinMs,
          busLagUnknownFrames: lag.busLagUnknownFrames,
          captureLagMaxMs: lag.captureLagMaxMs,
          captureLagUnknownFrames: lag.captureLagUnknownFrames,
        },
      })
    }
    // WHICH root detector produced these boxes. Absent is `'pipeline'` — a
    // runner older than the field emits nothing else. The camera-native plane
    // arrives HERE now, on this payload, instead of through a door of its own:
    // that is what gives an onboard-born track the `detailSteps` announce and
    // the frame handle it needs for a face, a plate or an embedding.
    await this.deps.processFrame(
      deviceId,
      frame,
      data.source ?? 'pipeline',
      data.frameHandle,
      data.detailSteps,
      // Absent is `'session'` — a runner older than the field only ever told us
      // about session frames, which is exactly why the ledger's burst tallies
      // read zero on the whole fleet.
      data.occasion ?? 'session',
      // WHICH node ran it — the runner's own id on the payload. With the
      // frame's `rootDeviceKey` / `rootModelId` it is where a track opened and
      // closed (`trackPlacementOf`).
      data.nodeId,
      // WHEN its picture was decoded, on the clock of the node that decoded
      // it. Passed on to the tracked-frame event unchanged; absent stays absent.
      data.capturedAt,
    )
  }
}
