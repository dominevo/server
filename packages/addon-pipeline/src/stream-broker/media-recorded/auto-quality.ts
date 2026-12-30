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

/** What is known of a quality at the position, once it was read. */
export type QualityThere =
  | {
      readonly is: 'there'
      /** What its footage weighs per second as it is played now. */
      readonly kbps: number
    }
  /** None there, or it could not be read, or the disk is too slow to try. */
  | { readonly is: 'not-now' }
  /** `askAbout`: the codec that the device was never asked about. */
  | { readonly is: 'unplayable'; readonly askAbout: string | null }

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
  /** Shows a quality from the position on; {@link AutoQuality.landed} or `failed` follows. */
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
 * Each position begins with what is there soonest. The first time the link is measured then; after that
 * its proof is enough. Once the link fell behind only the waits of the ladder lead up again, however
 * often the page seeks.
 */
export class AutoQuality {
  private readonly controller: AdaptiveController
  private readonly proof: LinkProof
  private readonly holdLog = new HoldLogGate(HOLD_LOG_QUIET_MS)
  /** Qualities that are left out here, and until when. */
  private readonly withheld = new Map<CamProfile, number>()
  /** Kbit/s, as read around this position. */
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
      expectedTierKbps: (tier) => this.weights.get(tier) ?? null,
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

  /** What the page is told while this quality is shown. */
  stateOf(step: CamProfile): MediaAutoState {
    if (this.askAbout !== null) return { step, why: 'codec-unasked', codec: this.askAbout }
    return { step, why: this.placed?.step === step ? this.placed.why : 'start' }
  }

  /** The page moves the pointer: what was found out about the qualities was about another place. */
  moved(): void {
    this.search = null
    this.moving = null
    this.askAbout = null
    this.withheld.clear()
    this.weights.clear()
    this.plays(false)
  }

  /** The pictures of a position are there, in this quality. */
  landed(shown: CamProfile): void {
    const { moving } = this
    this.moving = null
    if (moving !== null && moving !== shown) this.withhold(moving)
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
    this.withhold(to)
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
    if (this.moving === null) void this.climbHere()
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
    const { probe } = this.context.link
    if (this.isProven(tier)) return true
    const mayAsk = proof.kbps === null || (!proof.isFresh && probe.mayRepeat)
    if (!mayAsk) return false
    if (!proof.takeMeasured()) await this.measure(tier)
    return this.isProven(tier)
  }

  private measure(tier: CamProfile): Promise<void> {
    this.measuring = new Promise((resolve) => {
      this.proof.ask({
        enoughKbps: this.barOf(tier),
        then: () => {
          this.measuring = null
          resolve()
        },
      })
    })
    return this.measuring
  }

  private barOf(tier: CamProfile): number {
    return capacityBarKbps(tier, this.weights.get(tier) ?? null, AUTO_CONFIG.climbCapacityMargin)
  }

  private isProven(tier: CamProfile): boolean {
    return (this.proof.kbps ?? 0) >= this.barOf(tier)
  }

  /** `null`: it cannot be had here, and is left out for a while. */
  private async weigh(tier: CamProfile, search: symbol): Promise<number | null> {
    if (this.isWithheld(tier)) return null
    const there = await this.context.look(tier).catch((): QualityThere => ({ is: 'not-now' }))
    if (this.search !== search) return null
    if (there.is === 'there') {
      this.weights.set(tier, there.kbps)
      return there.kbps
    }
    this.withhold(tier)
    if (there.is === 'unplayable' && there.askAbout !== null) {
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

  private withhold(tier: CamProfile): void {
    this.withheld.set(tier, this.now + STEP_AGAIN_MS)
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
    if (isAbove(to, this.shown)) this.ups += 1
    else this.downs += 1
    this.controller.settleOn(to, this.now)
    this.context.go(to)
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
    this.proof.tell()
  }

  private async proveFor(tier: CamProfile): Promise<void> {
    const search = this.begin()
    const needs = await this.weigh(tier, search)
    if (this.search !== search) return
    this.search = null
    if (needs === null || this.measuring !== null) return
    await this.measure(tier)
    if (this.search === null && this.moving === null && this.cancelTick !== null) {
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
        provenKbps: this.proof.kbps === null ? null : Math.round(this.proof.kbps),
      },
    })
    void (why === 'link-proven' ? this.climb(to) : this.descend(to))
  }

  /** What it needs may have changed since it was weighed. */
  private async climb(to: CamProfile): Promise<void> {
    const search = this.begin()
    const needs = await this.weigh(to, search)
    if (this.search !== search) return
    if (needs === null || !this.isProven(to)) return this.settle(this.shown)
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
