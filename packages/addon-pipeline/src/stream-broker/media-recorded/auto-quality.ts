import {
  CAM_PROFILE_ORDER,
  type CamProfile,
  type MediaAccept,
  type MediaAutoState,
} from '@dominevo/types'
import { AUTO_CONFIG, HOLD_LOG_QUIET_MS, STEP_AGAIN_MS } from '../media-session/auto-rule.js'
import type { RecordedLink } from '../media-session/index.js'
import type { SessionLog } from '../media-session/line-budget.js'
import { LinkProof } from '../media-session/link-proof.js'
import { ADAPTIVE_TICK_MS } from '../webrtc/adaptive-config.js'
import { AdaptiveController, type LadderDecision } from '../webrtc/adaptive-controller.js'
import { capacityBarKbps } from '../webrtc/climb-capacity.js'
import { describeClimbHold, HoldLogGate } from '../webrtc/climb-hold.js'
import { buildStallSample } from '../webrtc/stall-tracker.js'
import type { NotNow, QualityThere } from './quality-look.js'

/** Why a quality is left out. `not-shown`: it was read, and another one is on the screen. */
type LeftOut = NotNow | 'codec-unasked' | 'codec-unsupported' | 'no-room' | 'not-shown'

export interface AutoQualityContext {
  readonly stream: number
  readonly deviceId: number
  readonly link: RecordedLink
  readonly logger: SessionLog
  /** The quality it begins with. */
  readonly start: CamProfile
  /** A view of this size stays on the smallest quality. */
  readonly isTile: boolean
  /** Reads a quality at the position. */
  readonly look: (at: CamProfile) => Promise<QualityThere>
  /** How fast it plays, or will when it goes on: at 8x a quality needs 8 times as much. */
  readonly speed: () => number
  /** Shows a quality from the position on, perhaps later; {@link AutoQuality.landed} or `failed` follows. */
  readonly go: (to: CamProfile) => void
  /** What the page is told of it has changed. */
  readonly told: () => void
}

type Why = 'link-proven' | 'link-behind'

const isAbove = (one: CamProfile, other: CamProfile): boolean =>
  CAM_PROFILE_ORDER.indexOf(one) < CAM_PROFILE_ORDER.indexOf(other)

/**
 * "Automatic" on a recording (planning#1368): the rule of the live pictures ({@link AdaptiveController},
 * {@link LinkProof}, the same waits), fed with what a recording can tell. Nothing of a recording is ever
 * left out, so a link that falls behind shows as time in which the reader had to wait for it; and what
 * a quality needs is what its footage weighs at the position.
 *
 * Each position begins with what is there soonest. The link is measured then, unless it was a moment
 * ago; what the other streams need by now is subtracted anew. Once the link fell behind only the waits of the ladder lead up again, however
 * often the page seeks.
 */
export class AutoQuality {
  private readonly controller: AdaptiveController
  private readonly proof: LinkProof
  private readonly holdLog = new HoldLogGate(HOLD_LOG_QUIET_MS)
  /** Qualities that are left out here, and until when. */
  private readonly withheld = new Map<CamProfile, number>()
  /** Why a quality was left out, as it was written last. */
  private readonly said = new Map<CamProfile, LeftOut>()
  /** Kbit/s at normal speed, as read last: around this position, or around the one before it until it is read here. */
  private readonly weights = new Map<CamProfile, number>()
  private shown: CamProfile
  /** The quality the link was judged for last, and how. */
  private placed: { readonly step: CamProfile; readonly why: Why } | null = null
  /** The link fell behind once: nothing above this but by the waits of the ladder. */
  private ceiling: CamProfile | null = null
  private askAbout: string | null = null
  /** On its way to the screen. */
  private moving: CamProfile | null = null
  /** What is looked for now; another position makes it void. */
  private search: symbol | null = null
  private measuring: Promise<void> | null = null
  /** The pictures of a position are there, and more may follow. */
  private isShown = false
  private playingSince: number | null = null
  private heldBefore = 0
  private playedMs = 0
  private heldMs = 0
  private ups = 0
  private downs = 0
  private cancelTick: (() => void) | null = null

  constructor(private readonly context: AutoQualityContext) {
    const { stream, link, start } = context
    const { probe, othersKbps, clock } = link
    this.shown = start
    this.controller = new AdaptiveController({
      initialTier: start,
      config: AUTO_CONFIG,
      provenCapacityOnly: true,
      withoutMtuStep: true,
      tiers: () => CAM_PROFILE_ORDER.filter((tier) => !this.isWithheld(tier)),
      expectedTierKbps: (tier) => this.weightNow(tier),
      onSwitchTier: (tier, decision) => this.decided(tier, decision),
      onReduceMtu: () => {},
      // Below the smallest recording there is nothing: one is never converted.
      onTranscodeDown: () => {},
    })
    this.proof = new LinkProof({
      ...{ stream, controller: this.controller, probe, othersKbps, clock },
      isMoving: () => this.moving !== null,
    })
  }

  /** The quality it stands at, also while a position begins with another one. */
  get wanted(): CamProfile {
    return this.controller.currentTier
  }

  /** What that quality needs of the link, or the one that is on its way; 0 when nobody read it. */
  needsKbps(): number {
    return this.weightNow(this.moving ?? this.wanted) ?? 0
  }

  /**
   * Whether a drag may go on in this quality. The one that was on the screen when it began may, and
   * anything not heavier. A heavier one needs room on the last measurement of this connection,
   * however old it is: nothing is measured during a drag, and a drag that finds no room holds its
   * picture.
   */
  mayShowInDrag(tier: CamProfile, beganIn: CamProfile): boolean {
    if (!isAbove(tier, beganIn)) return true
    if (this.isOverCeiling(tier)) return false
    const { probe, othersKbps } = this.context.link
    const measured = probe.measured
    return measured !== null && measured.kbps - othersKbps() >= this.barOf(tier)
  }

  /** What the page is told while this quality is shown. */
  stateOf(step: CamProfile): MediaAutoState {
    if (this.askAbout !== null) return { step, why: 'codec-unasked', codec: this.askAbout }
    return { step, why: this.placed?.step === step ? this.placed.why : 'start' }
  }

  /** The page moves the pointer: what was found out about the qualities was about another place. */
  moved(): void {
    this.rests()
    this.askAbout = null
    this.withheld.clear()
  }

  /** Nothing plays any more: what is looked for, or on its way, is not shown now. */
  rests(): void {
    this.search = null
    this.moving = null
    this.isShown = false
    this.plays(false)
  }

  /**
   * The pictures of a position are there, in this quality.
   *
   * @param hadToWait it was to go to another one, and a command of the page came first.
   */
  landed(shown: CamProfile, hadToWait = false): void {
    const { moving } = this
    this.isShown = true
    if (hadToWait && moving !== null && isAbove(shown, moving)) return this.context.go(moving)
    this.moving = null
    if (moving === shown) this.count(shown)
    // One that had to wait is looked for again: the command may have changed what it needs.
    else if (moving !== null && !hadToWait) this.withhold(moving, 'not-shown')
    this.shown = shown
    this.cancelTick ??= this.nextTick()
    void this.climbHere()
  }

  /** Whether the pictures move by themselves. */
  plays(on: boolean): void {
    if (on === (this.playingSince !== null)) return
    this.playingSince = on ? this.now : null
    this.heldBefore = this.context.link.heldMs()
  }

  /** A quality it went to could not be shown; this one takes its place again. */
  failed(to: CamProfile, stays: CamProfile): void {
    this.withhold(to, 'not-shown')
    this.moving = null
    this.placed = null
    this.settle(stays)
  }

  /** The device answered about more codecs. */
  answered({ yes, no }: MediaAccept): void {
    const asked = this.askAbout?.toLowerCase()
    // An answer about something else opens nothing.
    if (asked === undefined || ![...yes, ...no].some((codec) => codec.toLowerCase() === asked))
      return
    this.askAbout = null
    this.withheld.clear()
    this.context.link.probe.repeatNow()
    this.context.told()
    if (this.isShown && this.moving === null) void this.climbHere()
  }

  /** No recording is shown for now. What the link proved stays. */
  stop(): void {
    this.moved()
    this.cancelTick?.()
    this.cancelTick = null
  }

  close(): Readonly<Record<string, unknown>> {
    this.stop()
    this.proof.close()
    return { step: this.shown, ups: this.ups, downs: this.downs }
  }

  // ── Where a position goes on to ───────────────────────────────────────────

  /** The best quality of this place that the link proved, at once. */
  private async climbHere(): Promise<void> {
    const search = this.begin()
    const best = CAM_PROFILE_ORDER.filter(
      (tier) => isAbove(tier, this.shown) && !this.isOverCeiling(tier),
    )
    for (const to of best) {
      const needs = await this.weigh(to, search)
      if (this.search !== search) return
      if (needs === null) continue
      const carries = this.ceiling !== null || (await this.isCarried(to))
      if (this.search !== search) return
      if (carries) return this.change(to, 'link-proven')
      this.writeLeftOut(to, 'no-room')
    }
    this.settle(this.shown)
  }

  private isOverCeiling(tier: CamProfile): boolean {
    return this.ceiling !== null && isAbove(tier, this.ceiling)
  }

  private async isCarried(tier: CamProfile): Promise<boolean> {
    // Asked for the position before this one: the answer is about the same link.
    await this.measuring
    const { proof } = this
    if (proof.isFresh && this.isProven(tier)) return true
    if (proof.takeMeasured() && this.isProven(tier)) return true
    // A measurement ends when it is enough, so a newer one may show more; after one that fell short
    // the whole connection waits.
    if (proof.kbps !== null && !this.context.link.probe.isRested) return false
    await this.measure(tier)
    return this.isProven(tier)
  }

  private measure(tier: CamProfile): Promise<void> {
    const enoughKbps = this.barOf(tier)
    this.measuring = new Promise((resolve) => {
      this.proof.ask({
        enoughKbps: () => enoughKbps,
        // Another stream may go up while this one waits for its turn.
        wantedKbps: () => enoughKbps + this.context.link.othersKbps(),
        then: () => {
          this.measuring = null
          resolve()
        },
      })
    })
    return this.measuring
  }

  /** Kbit/s at the speed of now; `null` when nobody read it. */
  private weightNow(tier: CamProfile): number | null {
    const kbps = this.weights.get(tier)
    return kbps === undefined ? null : kbps * this.context.speed()
  }

  private barOf(tier: CamProfile): number {
    return capacityBarKbps(tier, this.weightNow(tier), AUTO_CONFIG.climbCapacityMargin)
  }

  /** Beside what the other streams need now. */
  private isProven(tier: CamProfile): boolean {
    this.proof.recount()
    return (this.proof.kbps ?? 0) >= this.barOf(tier)
  }

  /** `null`: it cannot be had here, and is left out for a while. */
  private async weigh(tier: CamProfile, search: symbol): Promise<number | null> {
    if (this.isWithheld(tier)) return null
    const there = await this.context
      .look(tier)
      .catch((): QualityThere => ({ is: 'not-now', why: 'unreadable' }))
    if (this.search !== search) return null
    if (there.is === 'there') {
      this.weights.set(tier, there.kbps)
      return this.weightNow(tier)
    }
    if (there.is === 'not-now') this.withhold(tier, there.why)
    else if (there.askAbout === null) this.withhold(tier, 'codec-unsupported')
    else {
      this.withhold(tier, 'codec-unasked')
      // Its answer opens the step again; without one nothing changes here.
      this.withheld.set(tier, Infinity)
      this.ask(there.askAbout)
    }
    return null
  }

  private ask(codec: string): void {
    if (codec === this.askAbout) return
    this.askAbout = codec
    this.context.told()
  }

  private withhold(tier: CamProfile, reason: LeftOut): void {
    this.withheld.set(tier, this.now + STEP_AGAIN_MS)
    this.writeLeftOut(tier, reason)
  }

  /** Once, until the reason is another one or the quality was had. */
  private writeLeftOut(quality: CamProfile, reason: LeftOut): void {
    if (this.said.get(quality) === reason) return
    this.said.set(quality, reason)
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality of a recording leaves a quality out', {
      tags: { deviceId },
      meta: {
        ...{ stream, quality, reason, stays: this.shown },
        ...(reason === 'no-room' ? { needsKbps: Math.round(this.barOf(quality)) } : {}),
        provenKbps: this.provenKbps,
      },
    })
  }

  private get provenKbps(): number | null {
    const { kbps } = this.proof
    return kbps === null ? null : Math.round(kbps)
  }

  private isWithheld(tier: CamProfile): boolean {
    if (this.context.isTile && tier !== CAM_PROFILE_ORDER.at(-1)) return true
    return (this.withheld.get(tier) ?? 0) > this.now
  }

  private begin(): symbol {
    const search = Symbol('search')
    this.search = search
    return search
  }

  private settle(on: CamProfile): void {
    this.search = null
    if (this.controller.currentTier !== on) this.controller.settleOn(on, this.now)
  }

  private change(to: CamProfile, why: Why): void {
    this.search = null
    this.moving = to
    this.placed = { step: to, why }
    this.said.delete(to)
    this.controller.settleOn(to, this.now)
    this.context.go(to)
  }

  private count(to: CamProfile): void {
    if (isAbove(to, this.shown)) this.ups += 1
    else this.downs += 1
  }

  // ── What the link does while it plays ─────────────────────────────────────

  private get now(): number {
    return this.context.link.clock.now()
  }

  private nextTick(): () => void {
    return this.context.link.clock.after(ADAPTIVE_TICK_MS, () => {
      this.cancelTick = this.nextTick()
      this.tick()
    })
  }

  private tick(): void {
    const { now } = this
    const { playingSince: since } = this
    if (since === null || this.moving !== null || this.search !== null) {
      this.controller.suspend(now)
      return
    }
    this.feed(now - since)
    this.playingSince = now
    this.controller.tick(now)
    // The tick may have begun a change.
    if (this.search === null && this.moving === null) {
      this.proof.whenDue(({ nextTier }) => void this.proveFor(nextTier))
    }
    this.writeHold(now)
  }

  /** The time it played, and how much of it the reader waited for the link. */
  private feed(playedMs: number): void {
    const { link } = this.context
    const total = link.heldMs()
    const heldMs = Math.min(playedMs, total - this.heldBefore)
    this.heldBefore = total
    this.playedMs += playedMs
    this.heldMs += heldMs
    const needs = link.kbps()
    const delivery =
      playedMs <= 0 || needs <= 0
        ? null
        : {
            sentKbps: needs,
            receivedKbps: needs * (1 - heldMs / playedMs),
            windowMs: playedMs,
          }
    this.controller.onThroughput(
      buildStallSample({
        delivery,
        recent: delivery,
        clientReporting: true,
        serverSending: true,
        adaptiveSessionsOnDevice: 1,
      }),
      this.now,
    )
    this.controller.onLoss(
      { packetsLost: Math.round(this.heldMs), highestSequence: Math.round(this.playedMs) },
      this.now,
    )
    this.proof.recount()
    this.proof.tell()
  }

  private async proveFor(tier: CamProfile): Promise<void> {
    const search = this.begin()
    const needs = await this.weigh(tier, search)
    if (this.search !== search) return
    this.search = null
    if (needs === null || this.measuring !== null) return
    await this.measure(tier)
    // The page may have moved the pointer meanwhile: nothing changes until a position is shown,
    // and under a finger none is.
    if (this.isShown && this.search === null && this.moving === null && this.cancelTick !== null) {
      this.proof.climbIfProven()
    }
  }

  private decided(to: CamProfile, decision: LadderDecision): void {
    const why = decision.cause === 'healthy' ? 'link-proven' : 'link-behind'
    if (why === 'link-behind') {
      this.proof.doubt()
      this.ceiling = to
    }
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality of a recording wants another step', {
      tags: { deviceId },
      meta: {
        stream,
        from: this.shown,
        step: to,
        reason: decision.cause,
        waitedRatio: Number(decision.lossRatio.toFixed(4)),
        stalledForMs: decision.stall.stalledForMs,
        provenKbps: this.provenKbps,
      },
    })
    void (why === 'link-proven' ? this.climb(to) : this.descend(to))
  }

  /** What it needs may have changed since it was weighed. */
  private async climb(to: CamProfile): Promise<void> {
    const search = this.begin()
    const needs = await this.weigh(to, search)
    if (this.search !== search) return
    if (needs === null) return this.settle(this.shown)
    if (!this.isProven(to)) {
      this.writeLeftOut(to, 'no-room')
      return this.settle(this.shown)
    }
    if (this.ceiling !== null) this.ceiling = to
    this.change(to, 'link-proven')
  }

  private async descend(from: CamProfile): Promise<void> {
    const search = this.begin()
    for (const to of CAM_PROFILE_ORDER.filter((tier) => !isAbove(tier, from))) {
      const needs = await this.weigh(to, search)
      if (this.search !== search) return
      if (needs === null) continue
      this.ceiling = to
      return this.change(to, 'link-behind')
    }
    // Nothing smaller was recorded here.
    this.settle(this.shown)
  }

  private writeHold(now: number): void {
    const hold = this.controller.climbHold
    // The first ticks after a change have nothing to judge yet, on every stream.
    if (hold === null || hold.code === 'no-evidence') return
    if (!this.holdLog.shouldLog(hold.code, now)) return
    const { stream, deviceId, logger } = this.context
    logger.info('media stream: automatic quality of a recording does not climb', {
      tags: { deviceId },
      meta: { stream, step: this.shown, code: hold.code, summary: describeClimbHold(hold) },
    })
  }
}
