import type { HubMessage, MediaAccept, MediaAutoState } from '@dominevo/types'
import type { GopAttachReport } from '../stream-broker/gop-attach/gop-attachment.js'
import {
  ADAPTIVE_CONFIG,
  ADAPTIVE_DELIVERY_CONFIG,
  ADAPTIVE_TICK_MS,
} from '../webrtc/adaptive-config.js'
import {
  AdaptiveController,
  type AdaptiveControllerConfig,
  type LadderDecision,
  type Tier,
} from '../webrtc/adaptive-controller.js'
import { capacityBarKbps } from '../webrtc/climb-capacity.js'
import { describeClimbHold, HoldLogGate } from '../webrtc/climb-hold.js'
import { deliveryWindowMs } from '../webrtc/delivery-meter.js'
import { buildStallSample } from '../webrtc/stall-tracker.js'
import type { SessionLog } from './line-budget.js'
import type { LinkProbe } from './link-probe.js'
import type { QualityStep, QualitySteps, ServedPicture, StepRefusal } from './live-source.js'
import type { LiveStream, StartVerdict } from './live-stream.js'
import type { AckMessage, MediaStream, StreamCommand } from './media-stream.js'
import type { SessionClock } from './session-clock.js'

/**
 * The ladder of the WebRTC view, with one other number: the link must have confirmed 1.5 times what
 * the next quality needs. There a queue that builds up loses packets and the picture goes on; here
 * nothing is lost, so a link without room to spare makes the picture stand still.
 */
export const AUTO_CONFIG: AdaptiveControllerConfig = {
  ...ADAPTIVE_CONFIG,
  climbCapacityMargin: 1.5,
}

/** What the link proved is believed for so long. */
const PROVEN_FOR_MS = 10_000
/** A step that could not be had is left out for so long. */
const STEP_AGAIN_MS = 30_000
/** The source of a step may have to be dialled, or its conversion started. */
const STEP_WAIT_MS = 15_000
/** Then a keyframe is waited for: one GOP as it was measured, and never longer than this. */
const KEYFRAME_WAIT_MAX_MS = 30_000
/** A keyframe is not on the dot. */
const GOP_SLACK_MS = 1_000
/** A start that keeps the link busy for longer waits for a keyframe instead. */
const START_MAX_MS = 400
/** The lowest quality was never measured: more than it takes, and little for a link that carries video. */
const LOWEST_NEEDS_KBPS = 800
/** The start of a GOP weighs more than its average: over this much of it, by a quarter at most. */
const START_TELLS_MS = 1_000
const START_WEIGHS_MORE = 1.25
/** A reason for not climbing is written again after this. */
const HOLD_LOG_QUIET_MS = 60_000

export interface AutoStreamContext {
  readonly stream: number
  readonly deviceId: number
  readonly live: LiveStream
  readonly steps: QualitySteps
  /** What the page was told in `opened`. */
  readonly served: ServedPicture
  readonly probe: LinkProbe
  /** What the other streams of the connection need. */
  readonly othersKbps: () => number
  readonly clock: SessionClock
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
}

/** A change that is on its way. */
interface Move {
  readonly step: QualityStep
  readonly abort: AbortController
}

interface Proof {
  readonly kbps: number
  readonly at: number
}

/**
 * "Automatic" on a live stream (D1316): the pictures are {@link LiveStream}'s, the steps those of the
 * WebRTC view, decided by the same {@link AdaptiveController}. This class feeds it what the connection
 * confirmed, probes the link before a climb, and carries the changes out: the old quality flows until
 * the new one has a keyframe, and a step that cannot be had leaves the picture as it is.
 */
export class AutoStream implements MediaStream {
  private readonly controller: AdaptiveController
  private readonly holdLog = new HoldLogGate(HOLD_LOG_QUIET_MS)
  /** Steps left out, and until when. */
  private readonly withheld = new Map<QualityStep, number>()
  private shown: QualityStep
  private served: ServedPicture
  /** Why the picture is the one it is... */
  private placed: MediaAutoState
  /** ...or, for as long as that lasts, what is in the way of another one. */
  private told: MediaAutoState
  /** Codecs the page was told to ask its device about, and the steps that wait for the answer. */
  private readonly unasked = new Map<string, readonly QualityStep[]>()
  /** One answer is taken for each of them. */
  private readonly answered = new Set<string>()
  /** Waits for the brake of the conversions to let go. */
  private busy: AbortController | null = null
  private move: Move | null = null
  private proof: Proof | null = null
  private cancelProbe: (() => void) | null = null
  /** What was measured until then was too much to believe. */
  private doubtedAt = -Infinity
  private dueBefore = 0
  private ups = 0
  private downs = 0
  /** `false` until the first pictures are out and nothing else changes them. */
  private climbing = false
  private closed = false
  private cancelTick: () => void

  constructor(private readonly context: AutoStreamContext) {
    const { steps, served, clock } = context
    this.shown = steps.start
    this.served = served
    this.placed = { step: steps.start, why: 'start' }
    this.told = this.placed
    this.controller = new AdaptiveController({
      initialTier: steps.start,
      config: AUTO_CONFIG,
      provenCapacityOnly: true,
      withoutMtuStep: true,
      tiers: () => this.tiers(),
      expectedTierKbps: (tier) => this.needs(tier),
      onSwitchTier: (tier, decision) => this.decided(tier, decision),
      onReduceMtu: () => {},
      onTranscodeDown: (decision) => this.decided('smallest', decision),
      onTranscodeUp: (decision) => this.leaveSmallest(decision),
    })
    this.cancelTick = clock.after(ADAPTIVE_TICK_MS, () => this.tick())
  }

  /** Where it stands, for the messages that others write about this stream. */
  get state(): MediaAutoState {
    return this.told
  }

  get liveState(): 'loading' | 'live' {
    return this.context.live.liveState
  }

  /** The first pictures are out, and they are the ones to begin with: the link may be asked now. */
  begin(served: ServedPicture = this.served): void {
    if (this.closed || this.climbing) return
    this.served = served
    this.climbing = true
    this.controller.settleOn(this.controller.currentTier, this.now)
    const best = this.tiers()[0]
    if (best !== undefined && isAbove(best, this.shown))
      this.probe(best, (kbps) => this.place(kbps))
  }

  ack(message: AckMessage): void {
    this.context.live.ack(message)
  }

  command(message: StreamCommand): boolean {
    if (message.t !== 'accept') return this.context.live.command(message)
    this.takeAnswer({ yes: message.yes, no: message.no })
    return true
  }

  /** An answer counts for a codec that was named, and once: nothing else opens a step again. */
  private takeAnswer(accept: MediaAccept): void {
    const said = new Set([...accept.yes, ...accept.no].map((codec) => codec.toLowerCase()))
    const now = [...this.unasked].filter(([codec]) => said.has(codec))
    if (now.length === 0) return
    this.context.steps.answered(accept)
    for (const [codec, steps] of now) {
      this.unasked.delete(codec)
      this.answered.add(codec)
      for (const step of steps) this.withheld.delete(step)
    }
    this.context.probe.repeatNow()
    if (said.has(this.told.codec?.toLowerCase() ?? '')) this.tell(this.placed)
  }

  needsKbps(): number {
    const now = this.context.live.needsKbps()
    return Math.max(now, this.needs(this.move?.step ?? this.shown) ?? 0)
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.cancelTick()
    this.cancelProbe?.()
    this.busy?.abort()
    this.move?.abort.abort()
    // Whatever its source answers now, nothing follows from it.
    this.move = null
    const { shown: step, ups, downs } = this
    return { ...this.context.live.close(), auto: { step, ups, downs } }
  }

  private get now(): number {
    return this.context.clock.now()
  }

  /** The qualities that may be shown now, the best first. */
  private tiers(): readonly Tier[] {
    const now = this.now
    return this.context.steps.tiers.filter((tier) => (this.withheld.get(tier) ?? 0) <= now)
  }

  private needs(step: QualityStep): number | null {
    const measured = this.context.steps.kbps(step)
    if (measured !== null) return measured
    return step === this.context.steps.tiers.at(-1) ? LOWEST_NEEDS_KBPS : null
  }

  private barOf(tier: Tier): number {
    return capacityBarKbps(tier, this.needs(tier), AUTO_CONFIG.climbCapacityMargin)
  }

  private tick(): void {
    if (this.closed) return
    this.cancelTick = this.context.clock.after(ADAPTIVE_TICK_MS, () => this.tick())
    const now = this.now
    if (!this.climbing) return this.controller.suspend(now)
    this.feed(now)
    this.controller.tick(now)
    this.probeWhenDue(now)
    this.writeHold(now)
  }

  private feed(now: number): void {
    const { delivery } = this.context.live
    const { due, lost } = delivery.totals
    const windowMs = deliveryWindowMs(delivery.gopMs, ADAPTIVE_DELIVERY_CONFIG)
    this.controller.onThroughput(
      buildStallSample({
        delivery: delivery.over(windowMs, now),
        recent: delivery.over(ADAPTIVE_DELIVERY_CONFIG.clientSampleSpanMs, now),
        // The connection confirms what it carries: there is always somebody who reports.
        clientReporting: true,
        serverSending: due > this.dueBefore,
        adaptiveSessionsOnDevice: 1,
      }),
      now,
    )
    // A camera that sends nothing says nothing about the link.
    if (due > this.dueBefore)
      this.controller.onLoss({ packetsLost: lost, highestSequence: due }, now)
    this.dueBefore = due
    this.tellCapacity(now)
  }

  private tellCapacity(now: number): void {
    const { proof } = this
    this.controller.onCapacity({
      rembKbps: null,
      probeKbps: proof?.kbps ?? null,
      // While a step is on its way nothing above it is wanted.
      probeFresh: this.move === null && proof !== null && now - proof.at <= PROVEN_FOR_MS,
    })
  }

  /** Asks the link when nothing but its speed is missing, so that the climb is not later for it. */
  private probeWhenDue(now: number): void {
    const hold = this.controller.climbHold
    if (hold === null || this.move !== null || this.cancelProbe !== null) return
    if (this.proof !== null && now - this.proof.at <= PROVEN_FOR_MS / 2) return
    const soon = (hold.requiredHealthyMs ?? 0) - (hold.healthyForMs ?? 0) <= ADAPTIVE_TICK_MS
    const waits = hold.code === 'capacity' || hold.code === 'cooldown' || hold.code === 'warming'
    if (!waits || !soon || this.takeMeasured(now)) return
    const { probe } = this.context
    if (probe.mayRepeat) this.probe(hold.nextTier, () => this.climbIfProven())
  }

  /** What another stream found out about the link is as good as an own probe. */
  private takeMeasured(now: number): boolean {
    const { measured } = this.context.probe
    if (measured === null || now - measured.at > PROVEN_FOR_MS) return false
    if (measured.at <= Math.max(this.proof?.at ?? -Infinity, this.doubtedAt)) return false
    this.proven(measured)
    this.climbIfProven()
    return true
  }

  /** @returns what is left for this stream. */
  private proven({ kbps, at }: Proof): number {
    const room = Math.max(1, kbps - this.context.othersKbps())
    this.proof = { kbps: room, at }
    this.tellCapacity(this.now)
    return room
  }

  /** The step over the lowest quality, where the WebRTC view goes from here too. */
  private get aboveLowest(): Tier | null {
    return this.tiers().at(-2) ?? null
  }

  /** Two steps up when the link proved that much, else to the lowest quality as the camera sends it. */
  private leaveSmallest(decision: LadderDecision): void {
    const above = this.aboveLowest
    if (above === null || (this.proof?.kbps ?? 0) < this.barOf(above)) {
      return this.decided(this.controller.currentTier, decision)
    }
    this.controller.settleOn(above, this.now)
    this.decided(above, decision)
  }

  private climbIfProven(): void {
    if (this.controller.climbHold?.code === 'capacity') this.controller.tick(this.now)
  }

  private probe(tier: Tier, then: (roomKbps: number) => void): void {
    const above = this.shown === 'smallest' ? this.aboveLowest : null
    const wantedKbps = this.barOf(above ?? tier) + this.context.othersKbps()
    this.cancelProbe = this.context.probe.ask({
      stream: this.context.stream,
      wantedKbps,
      done: (kbps) => {
        this.cancelProbe = null
        if (this.closed) return
        const room = this.proven({ kbps, at: this.now })
        this.context.probe.judged(room >= this.barOf(tier))
        then(room)
      },
    })
  }

  /** The best quality the link proved, at once: what the probe of the WebRTC view does too. */
  private place(roomKbps: number): void {
    const pick = this.tiers().find((tier) => this.barOf(tier) <= roomKbps)
    if (pick === undefined || !isAbove(pick, this.shown)) return
    this.controller.settleOn(pick, this.now)
    this.go(pick, 'link-proven', () => this.place(roomKbps))
  }

  private decided(step: QualityStep, decision: LadderDecision): void {
    const why = decision.cause === 'healthy' ? 'link-proven' : 'link-behind'
    if (why === 'link-behind') {
      this.proof = null
      this.doubtedAt = this.now
    }
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality wants another step', {
      tags: { deviceId },
      meta: {
        stream,
        from: this.shown,
        step,
        reason: decision.cause,
        lossRatio: Number(decision.lossRatio.toFixed(4)),
        deliveryRatio: decision.stall.deliveryRatio,
        stalledForMs: decision.stall.stalledForMs,
        provenKbps: this.proof === null ? null : Math.round(this.proof.kbps),
      },
    })
    if (why === 'link-proven' || isAbove(this.shown, step)) return this.go(step, why, null)
    // The ladder came down from a step that is not shown yet: that one is not wanted any more.
    this.go(this.shown, why, null)
    this.goOn(this.shown, why, null)
  }

  /** @param otherwise what to try when a climb cannot be had; a step down tries the next lower one. */
  private go(
    step: QualityStep,
    why: 'link-proven' | 'link-behind',
    otherwise: (() => void) | null,
  ): void {
    this.move?.abort.abort()
    this.move = null
    this.context.live.keepPictures()
    if (step === this.shown) return
    // It was refused a moment ago: nobody is asked again, and nothing is said again.
    if ((this.withheld.get(step) ?? 0) > this.now) return this.goOn(step, why, otherwise)
    const move: Move = { step, abort: new AbortController() }
    this.move = move
    let cancelWait = (): void => {}
    const waitFor = (ms: number): void => {
      cancelWait()
      cancelWait = this.context.clock.after(ms, () => refuse({ why: 'unavailable' }))
    }
    waitFor(STEP_WAIT_MS)
    const over = (): boolean => {
      if (this.move !== move) return false
      cancelWait()
      this.move = null
      return true
    }
    const refuse = (refusal: StepRefusal): void => {
      if (!over()) return
      move.abort.abort()
      this.context.live.keepPictures()
      this.refused(step, refusal, why, otherwise)
    }
    move.abort.signal.addEventListener('abort', () => cancelWait())
    this.context.steps
      .open(step, move.abort.signal)
      .then((opening) => {
        if (move.abort.signal.aborted) return opening.ok ? opening.pictures.release() : undefined
        if (!opening.ok) return refuse(opening.refusal)
        const climbs = why === 'link-proven'
        if (climbs && !this.isProven(step)) {
          opening.pictures.release()
          return refuse({ why: 'unavailable' })
        }
        waitFor(this.keyframeWaitMs)
        this.context.live.changeTo((handlers) => opening.pictures.attach(handlers), {
          judge: (report) => {
            const verdict = climbs ? this.judgeStart(step, report) : 'now'
            // Its source works: that the next keyframe comes is only a matter of time.
            if (verdict === 'at-keyframe') waitFor(KEYFRAME_WAIT_MAX_MS)
            return verdict
          },
          changed: () => {
            if (over()) this.changed(step, opening.served, why)
          },
          failed: () => refuse({ why: 'unavailable' }),
        })
      })
      .catch((err: unknown) => {
        const { deviceId, logger, stream } = this.context
        const error = err instanceof Error ? err.message : String(err)
        logger.warn('media stream: a quality could not be opened', {
          tags: { deviceId },
          meta: { stream, step, error },
        })
        refuse({ why: 'unavailable' })
      })
  }

  /** For a source that gave nothing yet: its GOP is taken to be as long as that of the one shown. */
  private get keyframeWaitMs(): number {
    const gopMs = this.context.live.delivery.gopMs ?? 0
    return Math.min(KEYFRAME_WAIT_MAX_MS, Math.max(STEP_WAIT_MS, gopMs + GOP_SLACK_MS))
  }

  /** What the step needs may be known only now that it is open. */
  private isProven(step: QualityStep): boolean {
    if (step === 'smallest') return true
    return this.proof !== null && this.proof.kbps >= this.barOf(step)
  }

  /** The start of a source is the first that is known of one that nobody measured. */
  private judgeStart(step: QualityStep, { burstBytes, burstMs }: GopAttachReport): StartVerdict {
    const kbps = this.proof?.kbps ?? 0
    const isTooMuch =
      this.context.steps.kbps(step) === null &&
      burstMs >= START_TELLS_MS &&
      ((burstBytes * 8) / burstMs / START_WEIGHS_MORE) * AUTO_CONFIG.climbCapacityMargin > kbps
    if (isTooMuch) return 'never'
    return (burstBytes * 8) / kbps > START_MAX_MS ? 'at-keyframe' : 'now'
  }

  private changed(
    step: QualityStep,
    served: ServedPicture,
    why: 'link-proven' | 'link-behind',
  ): void {
    if (isAbove(step, this.shown)) this.ups += 1
    else this.downs += 1
    this.shown = step
    this.served = served
    this.busy?.abort()
    this.busy = null
    this.placed = { step, why }
    this.tell(this.placed)
  }

  private refused(
    step: QualityStep,
    refusal: StepRefusal,
    why: 'link-proven' | 'link-behind',
    otherwise: (() => void) | null,
  ): void {
    const forGood = refusal.why === 'not-taken' || refusal.why === 'codec-unasked'
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality stays, the step cannot be had', {
      tags: { deviceId },
      meta: { stream, step, stays: this.shown, reason: refusal.why },
    })
    this.withheld.set(step, forGood ? Infinity : this.now + STEP_AGAIN_MS)
    if (refusal.why === 'detection-busy') {
      this.tell({ step: this.shown, why: refusal.why })
    }
    if (refusal.why === 'codec-unasked') {
      const codec = refusal.codec.toLowerCase()
      if (!this.answered.has(codec)) {
        this.unasked.set(codec, [...(this.unasked.get(codec) ?? []), step])
      }
      this.tell({ step: this.shown, why: refusal.why, codec: refusal.codec })
    }
    // The carrier may break at any message, and then this stream is closed by now.
    if (this.closed) return
    if (refusal.why === 'detection-busy') this.waitForBrake(step)
    this.goOn(step, why, otherwise)
  }

  /** The page was told that detection is slow: it hears too when that is over, and the step is free. */
  private waitForBrake(step: QualityStep): void {
    this.busy?.abort()
    const busy = new AbortController()
    this.busy = busy
    this.context.steps
      .untilNotBusy(busy.signal)
      .then((isOver) => {
        if (!isOver || busy.signal.aborted) return
        this.busy = null
        if (this.withheld.get(step) !== Infinity) this.withheld.delete(step)
        if (this.told.why === 'detection-busy') this.tell(this.placed)
      })
      .catch((err: unknown) => {
        const { deviceId, logger, stream } = this.context
        const error = err instanceof Error ? err.message : String(err)
        logger.warn('media stream: the end of the slow detection is not known', {
          tags: { deviceId },
          meta: { stream, step, error },
        })
      })
  }

  /** From a step that cannot be had: down to the next one, or the picture stays as it is. */
  private goOn(
    step: QualityStep,
    why: 'link-proven' | 'link-behind',
    otherwise: (() => void) | null,
  ): void {
    if (why === 'link-behind') {
      const lower = this.tiers().find((tier) => isAbove(step, tier) && isAbove(this.shown, tier))
      if (step !== this.shown && lower !== undefined) {
        this.controller.settleOn(lower, this.now)
        return this.go(lower, why, null)
      }
    }
    const { tiers, start } = this.context.steps
    const plain = this.shown === 'smallest' ? (tiers.at(-1) ?? start) : this.shown
    this.controller.settleOn(plain, this.now, this.shown === 'smallest')
    otherwise?.()
  }

  /** What the page sees, each time it changes. */
  private tell(auto: MediaAutoState): void {
    const { step, why, codec } = this.told
    if (auto.step === step && auto.why === why && auto.codec === codec) return
    this.told = auto
    this.context.say({ t: 'profile', stream: this.context.stream, ...this.served, auto })
  }

  private writeHold(now: number): void {
    const hold = this.controller.climbHold
    // The first ticks after a change have nothing to judge yet, on every stream.
    if (hold === null || hold.code === 'no-evidence') return
    if (!this.holdLog.shouldLog(hold.code, now)) return
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality does not climb', {
      tags: { deviceId },
      meta: { stream, step: this.shown, code: hold.code, summary: describeClimbHold(hold) },
    })
  }
}

const ORDER: readonly QualityStep[] = ['high', 'mid', 'low', 'smallest']
const isAbove = (step: QualityStep, than: QualityStep): boolean =>
  ORDER.indexOf(step) < ORDER.indexOf(than)
