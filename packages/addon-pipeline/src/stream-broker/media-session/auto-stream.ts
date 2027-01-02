import type { HubMessage, MediaAccept, MediaAutoState } from '@dominevo/types'
import type { GopAttachReport } from '../stream-broker/gop-attach/gop-attachment.js'
import { ADAPTIVE_DELIVERY_CONFIG, ADAPTIVE_TICK_MS } from '../webrtc/adaptive-config.js'
import {
  AdaptiveController,
  type LadderDecision,
  type Tier,
} from '../webrtc/adaptive-controller.js'
import { capacityBarKbps } from '../webrtc/climb-capacity.js'
import { describeClimbHold, HoldLogGate } from '../webrtc/climb-hold.js'
import { deliveryWindowMs } from '../webrtc/delivery-meter.js'
import { buildStallSample } from '../webrtc/stall-tracker.js'
import { AutoHold } from './auto-hold.js'
import { AUTO_CONFIG, HOLD_LOG_QUIET_MS, STEP_AGAIN_MS } from './auto-rule.js'
import { LIVE_UNCONFIRMED_MAX_MS } from './limits.js'
import type { SessionLog } from './line-budget.js'
import type { LinkProbe } from './link-probe.js'
import { LinkProof } from './link-proof.js'
import type { QualityStep, QualitySteps, ServedPicture, StepRefusal } from './live-source.js'
import type { LiveStream, StartVerdict } from './live-stream.js'
import type { AckMessage, MediaStream, StreamCommand } from './media-stream.js'
import type { SessionClock } from './session-clock.js'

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

/**
 * "Automatic" on a live stream (D1316): the pictures are {@link LiveStream}'s, the steps those of the
 * WebRTC view, decided by the same {@link AdaptiveController}. This class feeds it what the connection
 * confirmed, probes the link before a climb, and carries the changes out: the old quality flows until
 * the new one has a keyframe, and a step that cannot be had leaves the picture as it is.
 */
export class AutoStream implements MediaStream {
  private readonly controller: AdaptiveController
  private readonly proof: LinkProof
  private readonly holdLog = new HoldLogGate(HOLD_LOG_QUIET_MS)
  /** Steps left out, and until when. */
  private readonly withheld = new Map<QualityStep, number>()
  /** The speed that the last keyframe of a step asked for, where it was too heavy for what was proven. */
  private readonly keyframeKbps = new Map<QualityStep, number>()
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
  private dueBefore = 0
  private ups = 0
  private downs = 0
  /** `false` until the first pictures are out and nothing else changes them. */
  private climbing = false
  private closed = false
  /** The page asked that nothing changes for a while. */
  private readonly hold: AutoHold
  private heldAtClose = false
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
    const { stream, probe, othersKbps } = context
    this.proof = new LinkProof({
      ...{ stream, controller: this.controller, probe, othersKbps, clock },
      isMoving: () => this.move !== null,
    })
    this.hold = new AutoHold(clock, () => this.letGo('its time is over', true))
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
    this.askForTheBest()
  }

  /** The link is asked for the best quality at once; while it is held it is not asked. */
  private askForTheBest(): void {
    const best = this.tiers()[0]
    if (!this.hold.on && best !== undefined && isAbove(best, this.shown))
      this.probe(best, (kbps) => this.place(kbps))
  }

  ack(message: AckMessage): void {
    this.context.live.ack(message)
  }

  command(message: StreamCommand): boolean {
    if (message.t === 'setAutoHold') {
      if (message.on) this.holdStill()
      else this.letGo('the page asked')
      return true
    }
    if (message.t !== 'accept') return this.context.live.command(message)
    this.takeAnswer({ yes: message.yes, no: message.no })
    return true
  }

  /** Whether it was held when it was closed: a stream that goes on without it says so. */
  get wasHeldAtClose(): boolean {
    return this.heldAtClose
  }

  /**
   * The quality stays where it stands, up and down, until the page lets go or the time is over:
   * a step on its way is given up, and the link is not asked.
   */
  private holdStill(): void {
    const { stream, deviceId, logger, say } = this.context
    const again = this.hold.on
    const forMs = this.hold.start()
    this.proof.close()
    this.stay()
    say({ t: 'autoHold', stream, on: true, forMs })
    if (again) return
    logger.info('media stream: automatic quality is held', {
      tags: { deviceId },
      meta: { stream, step: this.shown, forMs },
    })
  }

  /** Judged again from here, and the link is asked at once for what it carries now. */
  private letGo(why: string, was = this.hold.end()): void {
    const { stream, deviceId, logger, say } = this.context
    say({ t: 'autoHold', stream, on: false })
    if (!was || this.closed) return
    logger.info('media stream: automatic quality is not held any more', {
      tags: { deviceId },
      meta: { stream, step: this.shown, why },
    })
    // The ladder stood where the picture is all the while, with nothing measured kept against it.
    if (this.climbing) this.askForTheBest()
  }

  /** No step is on its way, and the ladder stands where the picture is. */
  private stay(): void {
    this.move?.abort.abort()
    this.move = null
    this.context.live.keepPictures()
    this.settleOnShown()
  }

  private settleOnShown(): void {
    const { tiers, start } = this.context.steps
    const plain = this.shown === 'smallest' ? (tiers.at(-1) ?? start) : this.shown
    this.controller.settleOn(plain, this.now, this.shown === 'smallest')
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
    if (!this.hold.on) this.context.probe.repeatNow()
    if (said.has(this.told.codec?.toLowerCase() ?? '')) this.tell(this.placed)
  }

  needsKbps(): number {
    const now = this.context.live.needsKbps()
    return Math.max(now, this.needs(this.move?.step ?? this.shown) ?? 0)
  }

  facts(): Readonly<Record<string, unknown>> {
    const { shown: step, ups, downs } = this
    return { ...this.context.live.facts(), auto: { step, ups, downs } }
  }

  close(): Readonly<Record<string, unknown>> {
    this.closed = true
    this.cancelTick()
    this.heldAtClose = this.hold.end()
    this.proof.close()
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

  /**
   * What a probe for this step is to find. The proof is as high as it was asked for, not as high as
   * the link is: after a keyframe was too heavy it is asked for what that one needs.
   */
  private askedFor(tier: Tier): number {
    return Math.max(this.barOf(tier), this.keyframeKbps.get(tier) ?? 0)
  }

  private tick(): void {
    if (this.closed) return
    this.cancelTick = this.context.clock.after(ADAPTIVE_TICK_MS, () => this.tick())
    const now = this.now
    if (!this.climbing) return this.controller.suspend(now)
    this.feed(now)
    // What is measured is kept up to date, and nothing is decided on it.
    if (this.hold.on) return this.controller.suspend(now)
    this.controller.tick(now)
    this.proof.whenDue(({ nextTier }) => this.probe(nextTier, () => this.proof.climbIfProven()))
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
    this.proof.tell()
  }

  /** The step over the lowest quality, where the WebRTC view goes from here too. */
  private get aboveLowest(): Tier | null {
    return this.tiers().at(-2) ?? null
  }

  /** Two steps up when the link proved that much, else to the lowest quality as the camera sends it. */
  private leaveSmallest(decision: LadderDecision): void {
    const above = this.aboveLowest
    if (above === null || (this.proof.kbps ?? 0) < this.barOf(above)) {
      return this.decided(this.controller.currentTier, decision)
    }
    this.controller.settleOn(above, this.now)
    this.decided(above, decision)
  }

  private probe(tier: Tier, then: (roomKbps: number) => void): void {
    const above = this.shown === 'smallest' ? this.aboveLowest : null
    const wantedKbps = this.askedFor(above ?? tier) + this.context.othersKbps()
    this.proof.ask({
      wantedKbps: () => wantedKbps,
      enoughKbps: () => this.askedFor(tier),
      then,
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
    // Nothing is decided while it is held: the ladder goes back to where the picture is.
    if (this.hold.on) return this.settleOnShown()
    const why = decision.cause === 'healthy' ? 'link-proven' : 'link-behind'
    if (why === 'link-behind') this.proof.doubt()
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
        provenKbps: this.proof.kbps === null ? null : Math.round(this.proof.kbps),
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
          ...(climbs
            ? {
                judgeKeyframe: (bytes: number) =>
                  this.isTooHeavy(bytes)
                    ? () => {
                        if (over()) this.tooHeavy(step, bytes, why, otherwise)
                        move.abort.abort()
                      }
                    : null,
              }
            : {}),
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
    return (this.proof.kbps ?? 0) >= this.barOf(step)
  }

  /** The start of a source is the first that is known of one that nobody measured. */
  private judgeStart(step: QualityStep, { burstBytes, burstMs }: GopAttachReport): StartVerdict {
    const kbps = this.proof.kbps ?? 0
    const isTooMuch =
      this.context.steps.kbps(step) === null &&
      burstMs >= START_TELLS_MS &&
      ((burstBytes * 8) / burstMs / START_WEIGHS_MORE) * AUTO_CONFIG.climbCapacityMargin > kbps
    if (isTooMuch) return 'never'
    return (burstBytes * 8) / kbps > START_MAX_MS ? 'at-keyframe' : 'now'
  }

  /**
   * One keyframe that the link takes longer for than a page may owe pictures would hold the picture
   * up. A link that is not measured says nothing.
   */
  private isTooHeavy(bytes: number): boolean {
    const { kbps } = this.proof
    return kbps !== null && (bytes * 8) / kbps > LIVE_UNCONFIRMED_MAX_MS
  }

  /** Left out for a while, like a step that was refused: the pictures served go on. */
  private tooHeavy(
    step: QualityStep,
    keyframeBytes: number,
    why: 'link-proven' | 'link-behind',
    otherwise: (() => void) | null,
  ): void {
    const { stream, deviceId, logger } = this.context
    const provenKbps = Math.round(this.proof.kbps ?? 0)
    logger.info('media stream: automatic quality stays, the keyframe is too heavy', {
      tags: { deviceId },
      meta: {
        ...{ stream, step, stays: this.shown, keyframeBytes, provenKbps },
        ...{ wouldTakeMs: Math.round((keyframeBytes * 8) / provenKbps) },
        limitMs: LIVE_UNCONFIRMED_MAX_MS,
      },
    })
    this.withheld.set(step, this.now + STEP_AGAIN_MS)
    this.keyframeKbps.set(step, (keyframeBytes * 8) / LIVE_UNCONFIRMED_MAX_MS)
    this.goOn(step, why, otherwise)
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
    this.settleOnShown()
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
