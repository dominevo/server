/**
 * Per-node Matter attribute subscriptions. The matter.js call itself lives in
 * {@link import('./matter-peer-subscribe.js')}; this module owns the lifecycle:
 * open, resubscribe after the session drops or the node returns, and a bounded
 * backoff. A report whose value is missing is not a value (D393) and is dropped.
 */

import { errMsg, type IScopedLogger } from '@dominevo/types'
import { describeErrorChain } from './matter-error-chain.js'
import { toTransportSafe } from './matter-safe-value.js'
import type { MatterAttributeReport, MatterEventReport } from './matter-controller.js'

/** First wait before our own re-establishment of an offline node's subscription. */
export const SUBSCRIPTION_BACKOFF_INITIAL_MS = 15_000
/** Longest one subscribe attempt may take before it counts as failed. */
export const SUBSCRIBE_ATTEMPT_TIMEOUT_MS = 90_000
/** Gap between the first attempts of consecutive peers at boot (no CASE burst). */
export const SUBSCRIPTION_BOOT_STAGGER_MS = 750
/** A subscription close that gets no answer is abandoned after this long at shutdown. */
export const SUBSCRIPTION_CLOSE_TIMEOUT_MS = 5_000
/** Every Nth retry of an unreachable node logs a summary at info. */
export const SUBSCRIPTION_SUMMARY_EVERY = 10
/**
 * Cap of the exponential backoff (15 s, 30 s, 60 s, ... fifteen minutes). A battery lock that
 * ignores us is not helped by a dial every minute: every attempt costs it a CASE session,
 * and a lock that served too many of them goes deaf for an hour (planning#793).
 */
export const SUBSCRIPTION_BACKOFF_MAX_MS = 900_000

export type SubscriptionPhase =
  | 'subscribed'
  | 'offline'
  | 'online'
  | 'backing-off'
  | 'resubscribing'
  | 'subscribe-failed'

type DialOutcome = 'dialed' | 'failed' | 'skipped'
type OpenReason = 'boot' | 'sync' | 'retry' | 'online'

export interface MatterPeerSubscription {
  close(): Promise<void>
}

let lastOrder = 0

/**
 * The place of an answer or a push among the others, taken when it is ASKED for (a push: when it
 * arrives). An answer can end long after that, and what it read is only as new as its question.
 */
export function nextAnswerOrder(): number {
  lastOrder += 1
  return lastOrder
}

export interface MatterSubscriptionHandlers {
  /** `order`: see {@link nextAnswerOrder}. */
  onReport: (report: MatterAttributeReport, order: number) => void
  onEvent: (event: MatterEventReport) => void
  /**
   * The node answered a request for all its values to the end (the priming report of a
   * subscription, a refresh), and the reports were delivered. matter.js sends the data versions
   * it holds with both, so the node leaves out every cluster that did not change since, one that
   * an earlier, broken answer had already stored included: what matter.js holds NOW is the
   * node's, and only part of it was reported.
   */
  onAnswered?: (nodeId: string, order: number) => void
  /** The node answered one attribute with an error or no value: what is held of it is not confirmed. */
  onRefused?: (path: MatterAttributePath) => void
}

/** The structural peer surface the supervisor drives. Production adapts matter.js. */
export interface MatterSubscribablePeer {
  readonly nodeId: string
  online(): boolean
  subscribe(handlers: MatterSubscriptionHandlers): Promise<MatterPeerSubscription>
  /**
   * Actively dial the peer at its last known address (a fresh operational
   * discovery, then a CASE connect). Absent when the peer cannot be dialled.
   * Resolves true only when the dial actually ran; false (with the reason given
   * to `skipped`) when it could not be attempted. Bounded by `signal`.
   */
  connect?(signal: AbortSignal, skipped: (reason: string) => void): Promise<boolean>
  /**
   * One read of every subscribed attribute, delivered through `handlers.onReport`:
   * the freshness a re-opened subscription gets from its bootstrap read.
   */
  refresh?(handlers: MatterSubscriptionHandlers): Promise<void>
  onOnline(handler: () => void): () => void
  onOffline(handler: () => void): () => void
}

export interface MatterSubscriptionSupervisorOptions {
  readonly brokerId: string
  readonly logger: IScopedLogger
  /** Dominevo device id for the node container, when the node has been adopted. */
  readonly resolveDeviceId: (nodeId: string) => number | null
  readonly onReport: (report: MatterAttributeReport, order: number) => void
  /** Matter events (lock operations, switch presses). Optional: a test may not care. */
  readonly onEvent?: (event: MatterEventReport) => void
  /** See {@link MatterSubscriptionHandlers.onAnswered}. */
  readonly onAnswered?: (nodeId: string, order: number) => void
  /** See {@link MatterSubscriptionHandlers.onRefused}. */
  readonly onRefused?: (path: MatterAttributePath) => void
  /** A node's peer went offline / came back (drives the per-device online flag). */
  readonly onPresence?: (nodeId: string, online: boolean) => void
  /** Gap between the boot-time first attempts of consecutive peers (default none). */
  readonly bootStaggerMs?: number
  /** Bound on one subscription close at shutdown. */
  readonly closeTimeoutMs?: number
  /** First retry delay (default {@link SUBSCRIPTION_BACKOFF_INITIAL_MS}). */
  readonly backoffInitialMs?: number
  /** Retry delay ceiling (default {@link SUBSCRIPTION_BACKOFF_MAX_MS}). */
  readonly backoffMaxMs?: number
}

interface Slot {
  peer: MatterSubscribablePeer
  phase: SubscriptionPhase
  attempt: number
  timer: ReturnType<typeof setTimeout> | null
  subscription: MatterPeerSubscription | null
  unlisten: Array<() => void>
  generation: number
  /** True while a subscribe attempt is in flight: never two per node. */
  opening: boolean
  listening: boolean
  /** True while we are closing the subscription ourselves (stop / node gone). */
  dropping: boolean
  /** The first contact attempt after boot has ended, with any outcome. */
  resolved: boolean
  /** The one immediate (no backoff) reconnect owed to a boot-time miss was spent. */
  bootRetrySpent: boolean
}

/**
 * One supervisor per fabric. `sync` is safe to call on start, after commission,
 * and on the reconcile timer (the backstop when a lifecycle event was missed).
 */
export class MatterSubscriptionSupervisor {
  readonly #brokerId: string
  readonly #logger: IScopedLogger
  readonly #resolveDeviceId: (nodeId: string) => number | null
  readonly #onReport: (report: MatterAttributeReport, order: number) => void
  readonly #onEvent: (event: MatterEventReport) => void
  readonly #onAnswered: (nodeId: string, order: number) => void
  readonly #onRefused: (path: MatterAttributePath) => void
  readonly #onPresence: (nodeId: string, online: boolean) => void
  readonly #slots: Map<string, Slot> = new Map()
  #stopped = false
  readonly #bootStaggerMs: number
  readonly #closeTimeoutMs: number
  readonly #backoffInitialMs: number
  readonly #backoffMaxMs: number
  /** Peers whose boot attempt is scheduled or running: never two (single flight). */
  readonly #booting: Set<string> = new Set()
  /** The peers of the latest `sync`: a staggered boot dials only a peer still in it. */
  #wanted: ReadonlySet<string> = new Set()
  /** A boot waiting out its stagger: the timer and the resolver that releases the wait. */
  readonly #bootWaits: Set<{
    timer: ReturnType<typeof setTimeout>
    release: () => void
  }> = new Set()

  constructor(options: MatterSubscriptionSupervisorOptions) {
    this.#brokerId = options.brokerId
    this.#logger = options.logger
    this.#resolveDeviceId = options.resolveDeviceId
    this.#onReport = options.onReport
    this.#onEvent = options.onEvent ?? (() => undefined)
    this.#onAnswered = options.onAnswered ?? (() => undefined)
    this.#onRefused = options.onRefused ?? (() => undefined)
    this.#onPresence = options.onPresence ?? (() => undefined)
    this.#bootStaggerMs = options.bootStaggerMs ?? 0
    this.#closeTimeoutMs = options.closeTimeoutMs ?? SUBSCRIPTION_CLOSE_TIMEOUT_MS
    this.#backoffInitialMs = options.backoffInitialMs ?? SUBSCRIPTION_BACKOFF_INITIAL_MS
    this.#backoffMaxMs = options.backoffMaxMs ?? SUBSCRIPTION_BACKOFF_MAX_MS
  }

  /** How many times `subscribe` has been entered for a node (tests). */
  subscribeAttempts(nodeId: string): number {
    return this.#slots.get(nodeId)?.generation ?? 0
  }

  /** True once the first contact attempt of a node has ended (any outcome); before that its presence is unknown. */
  firstAttemptResolved(nodeId: string): boolean {
    return this.#slots.get(nodeId)?.resolved === true
  }

  /** Mark the first attempt ended and tell the owner the node's real presence, once. */
  #resolveFirst(slot: Slot, online: boolean): void {
    if (slot.resolved) return
    slot.resolved = true
    this.#onPresence(slot.peer.nodeId, online)
  }

  /**
   * An operator action (resync) dials the node itself: forget the failures so far and, when a
   * retry is pending, re-arm it from the first delay instead of the grown one.
   */
  resetBackoff(nodeId: string): void {
    const slot = this.#slots.get(nodeId)
    if (slot === undefined) return
    slot.attempt = 0
    if (slot.timer !== null) this.#schedule(nodeId)
  }

  phase(nodeId: string): SubscriptionPhase | null {
    return this.#slots.get(nodeId)?.phase ?? null
  }

  async sync(peers: readonly MatterSubscribablePeer[]): Promise<void> {
    if (this.#stopped) return
    const live = new Set<string>()
    this.#wanted = live
    let firstBoot: Promise<void> | null = null
    let bootIndex = 0
    for (const peer of peers) {
      live.add(peer.nodeId)
      const slot = this.#slots.get(peer.nodeId)
      if (slot === undefined) {
        if (this.#booting.has(peer.nodeId)) continue
        const boot = this.#boot(peer, bootIndex * this.#bootStaggerMs)
        // Only the first attempt is awaited; the staggered rest runs in the background
        // so a large fabric never holds the reconcile that called us.
        if (bootIndex === 0) firstBoot = boot
        else void boot
        bootIndex += 1
        continue
      }
      slot.peer = peer
      const cameBack = slot.phase !== 'subscribed' && peer.online()
      if (cameBack && !slot.opening) {
        slot.attempt = 0
        await this.#open(peer, 'sync')
      } else if (
        !slot.opening &&
        slot.timer === null &&
        (slot.phase === 'offline' || slot.phase === 'subscribe-failed')
      ) {
        // Backstop: an offline slot always has a retry armed.
        this.#schedule(peer.nodeId)
      }
    }
    for (const [nodeId, slot] of this.#slots) {
      if (live.has(nodeId)) continue
      await this.#drop(slot)
      this.#slots.delete(nodeId)
    }
    if (firstBoot !== null) await firstBoot
  }

  /** The peer's first attempt: immediate for the first, delayed for the rest, once per peer. */
  async #boot(peer: MatterSubscribablePeer, delayMs: number): Promise<void> {
    this.#booting.add(peer.nodeId)
    try {
      if (delayMs > 0) await this.#waitStagger(delayMs)
      // A sync during the wait may have removed the node: it has no slot to prune, so check here.
      if (!this.#wanted.has(peer.nodeId)) return
      await this.#open(peer, 'boot')
    } catch (err: unknown) {
      this.#logger.warn('Matter subscription: boot attempt failed', {
        tags: this.#tags(peer.nodeId),
        meta: { nodeId: peer.nodeId, error: errMsg(err) },
      })
    } finally {
      this.#booting.delete(peer.nodeId)
    }
  }

  /** Wait out the stagger; `stop()` releases the wait at once (the resolver sits beside its timer). */
  #waitStagger(delayMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wait = {
        timer: setTimeout(() => {
          this.#bootWaits.delete(wait)
          resolve()
        }, delayMs),
        release: () => resolve(),
      }
      this.#bootWaits.add(wait)
    })
  }

  /** Close every subscription at once, each bounded, so a silent device cannot hold the shutdown. */
  async stop(): Promise<void> {
    this.#stopped = true
    for (const wait of this.#bootWaits) {
      clearTimeout(wait.timer)
      wait.release()
    }
    this.#bootWaits.clear()
    await Promise.all([...this.#slots.values()].map((slot) => this.#drop(slot, true)))
    this.#slots.clear()
  }

  /** Peers with a boot attempt still scheduled or running (tests). */
  bootingCount(): number {
    return this.#booting.size
  }

  async #open(peer: MatterSubscribablePeer, reason: OpenReason): Promise<void> {
    if (this.#stopped) return
    const existing = this.#slots.get(peer.nodeId)
    if (existing?.opening === true) return
    if (existing?.phase === 'subscribed' && existing.subscription !== null) return
    if (existing?.timer !== null && existing?.timer !== undefined) {
      clearTimeout(existing.timer)
      existing.timer = null
    }
    if (existing !== undefined && existing.subscription !== null) {
      // A sustained subscription is already alive (matter.js re-dials it by
      // itself): closing and reopening it would open a second CASE session.
      if (await this.#reviveSustained(existing, peer, reason)) return
    }
    const generation = (existing?.generation ?? 0) + 1
    const slot = existing ?? this.#fresh(peer)
    slot.peer = peer
    slot.generation = generation
    slot.phase = 'resubscribing'
    slot.opening = true
    this.#slots.set(peer.nodeId, slot)
    this.#listen(slot)
    this.#log(peer.nodeId, 'resubscribing', { attempt: slot.attempt }, this.#perAttempt(slot))
    if (reason === 'retry') await this.#forceConnect(slot, peer)
    // Fallback only (a peer that cannot be dialled): restart the subscription.
    const stale = slot.subscription
    slot.subscription = null
    if (stale !== null) await stale.close().catch(() => undefined)
    let subscription: MatterPeerSubscription
    try {
      subscription = await this.#subscribeBounded(peer, this.#handlers())
    } catch (err: unknown) {
      slot.opening = false
      this.#log(
        peer.nodeId,
        'subscribe-failed',
        {
          error: errMsg(err),
          errStack: err instanceof Error ? err.stack : undefined,
          attempt: slot.attempt,
        },
        this.#perAttempt(slot),
      )
      const current = this.#slots.get(peer.nodeId)
      if (current === undefined || current.generation !== generation || this.#stopped) return
      current.phase = 'subscribe-failed'
      this.#resolveFirst(current, peer.online())
      this.#schedule(peer.nodeId, reason === 'boot')
      return
    }
    slot.opening = false
    if (this.#stopped || this.#slots.get(peer.nodeId)?.generation !== generation) {
      await subscription.close().catch(() => undefined)
      return
    }
    slot.subscription = subscription
    if (!peer.online()) {
      // The sustained subscription exists but the node is unreachable: keep
      // re-establishing on our own schedule until it answers.
      slot.phase = 'offline'
      this.#log(
        peer.nodeId,
        'offline',
        { attempt: slot.attempt, outcome: 'still-offline' },
        this.#perAttempt(slot),
      )
      this.#resolveFirst(slot, false)
      this.#schedule(peer.nodeId, reason === 'boot')
      return
    }
    slot.phase = 'subscribed'
    slot.attempt = 0
    this.#log(peer.nodeId, 'subscribed')
    this.#resolveFirst(slot, true)
  }

  #handlers(): MatterSubscriptionHandlers {
    return {
      onReport: (report, order) => {
        if (report.value === undefined || report.value === null) return
        this.#onReport(report, order)
      },
      onEvent: (event) => {
        this.#onEvent(event)
      },
      onAnswered: (nodeId, order) => this.#onAnswered(nodeId, order),
      onRefused: (path) => this.#onRefused(path),
    }
  }

  /** The sustained subscription survived an offline spell: one read brings the state up to date. */
  async #refreshAfterReturn(peer: MatterSubscribablePeer): Promise<void> {
    if (peer.refresh === undefined) return
    try {
      await peer.refresh(this.#handlers())
    } catch (err: unknown) {
      this.#logger.warn('Matter subscription: refresh read after return failed', {
        tags: this.#tags(peer.nodeId),
        meta: { nodeId: peer.nodeId, error: errMsg(err) },
      })
    }
  }

  /**
   * The slot holds a sustained subscription. Online: nothing to open, mark it
   * subscribed. Offline on a retry: dial the peer (never wait for an announce).
   */
  async #reviveSustained(
    slot: Slot,
    peer: MatterSubscribablePeer,
    reason: OpenReason,
  ): Promise<boolean> {
    slot.peer = peer
    if (peer.online()) {
      slot.phase = 'subscribed'
      slot.attempt = 0
      this.#log(peer.nodeId, 'subscribed', { outcome: 'kept-sustained' })
      this.#resolveFirst(slot, true)
      await this.#refreshAfterReturn(peer)
      return true
    }
    // A peer that cannot be dialled keeps the old path: reopen the subscription.
    if (reason === 'retry' && peer.connect === undefined) return false
    if (reason === 'retry') {
      slot.opening = true
      let outcome: DialOutcome
      try {
        outcome = await this.#forceConnect(slot, peer)
      } finally {
        slot.opening = false
      }
      // Not dialled at all: fall back to reopening the subscription.
      if (outcome === 'skipped') return false
      if (this.#stopped || this.#slots.get(peer.nodeId) !== slot) return true
      if (peer.online()) {
        slot.phase = 'subscribed'
        slot.attempt = 0
        this.#log(peer.nodeId, 'subscribed', { outcome: 'connected-on-retry' })
        await this.#refreshAfterReturn(peer)
        return true
      }
      slot.phase = 'offline'
    }
    this.#schedule(peer.nodeId)
    return true
  }

  /** Retry from offline: a bounded active dial, every decision logged. */
  async #forceConnect(slot: Slot, peer: MatterSubscribablePeer): Promise<DialOutcome> {
    const tags = this.#tags(peer.nodeId)
    const skip = (reason: string): DialOutcome => {
      this.#logger.info(`retry: dial skipped (${reason})`, {
        tags,
        meta: { nodeId: peer.nodeId },
      })
      return 'skipped'
    }
    if (peer.online()) return skip('peer is online')
    if (peer.connect === undefined) return skip('peer cannot be dialled')
    this.#logger.info('retry: forced rediscovery + connect', {
      tags,
      meta: { nodeId: peer.nodeId, attempt: slot.attempt },
    })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SUBSCRIBE_ATTEMPT_TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()
    let why: string | null = null
    try {
      const dialed = await peer.connect(controller.signal, (reason) => {
        why = reason
      })
      if (!dialed) return skip(why ?? 'no reason given')
      this.#logger.info('retry: connect succeeded', {
        tags,
        meta: { nodeId: peer.nodeId },
      })
      return 'dialed'
    } catch (err: unknown) {
      this.#logger.warn('retry: connect failed', {
        tags,
        meta: { nodeId: peer.nodeId, error: describeErrorChain(err) },
      })
      return 'failed'
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Arm the next retry. `bootMiss`: the node did not answer the boot attempt; its first
   * reconnect runs now (once per slot) instead of after the 15 s backoff, which stays for
   * every later retry.
   */
  #schedule(nodeId: string, bootMiss = false): void {
    const slot = this.#slots.get(nodeId)
    if (slot === undefined || this.#stopped) return
    if (slot.timer !== null) clearTimeout(slot.timer)
    const immediate = bootMiss && !slot.bootRetrySpent
    if (immediate) slot.bootRetrySpent = true
    const delay = immediate
      ? 0
      : Math.min(this.#backoffMaxMs, this.#backoffInitialMs * 2 ** slot.attempt)
    if (!immediate) slot.attempt += 1
    if (slot.phase !== 'offline') slot.phase = 'backing-off'
    this.#log(nodeId, 'backing-off', { delayMs: delay, attempt: slot.attempt }, false)
    slot.timer = setTimeout(() => {
      slot.timer = null
      void this.#open(slot.peer, 'retry')
    }, delay)
    if (typeof slot.timer.unref === 'function') slot.timer.unref()
  }

  #listen(slot: Slot): void {
    if (slot.listening) return
    slot.listening = true
    slot.unlisten.push(
      slot.peer.onOffline(() => {
        const current = this.#slots.get(slot.peer.nodeId)
        if (current === undefined || this.#stopped) return
        if (current.phase === 'offline') return
        current.phase = 'offline'
        this.#log(slot.peer.nodeId, 'offline')
        this.#onPresence(slot.peer.nodeId, false)
        if (!current.opening) this.#schedule(slot.peer.nodeId)
      }),
    )
    slot.unlisten.push(
      slot.peer.onOnline(() => {
        const current = this.#slots.get(slot.peer.nodeId)
        if (current === undefined || this.#stopped) return
        current.attempt = 0
        if (current.timer !== null) {
          clearTimeout(current.timer)
          current.timer = null
        }
        this.#log(slot.peer.nodeId, 'online')
        this.#onPresence(slot.peer.nodeId, true)
        void this.#open(current.peer, 'online')
      }),
    )
  }

  async #drop(slot: Slot, bounded = false): Promise<void> {
    slot.dropping = true
    if (slot.timer !== null) clearTimeout(slot.timer)
    slot.timer = null
    for (const unlisten of slot.unlisten) unlisten()
    slot.unlisten = []
    const subscription = slot.subscription
    slot.subscription = null
    if (subscription !== null) {
      try {
        await (bounded
          ? this.#withinCloseTimeout(slot, subscription.close())
          : subscription.close())
      } catch (err: unknown) {
        this.#logger.warn('Matter subscription close failed', {
          tags: this.#tags(slot.peer.nodeId),
          meta: { nodeId: slot.peer.nodeId, error: errMsg(err) },
        })
      }
    }
  }

  async #withinCloseTimeout(slot: Slot, closing: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.#logger.warn('Matter subscription close unanswered, abandoned at shutdown', {
          tags: this.#tags(slot.peer.nodeId),
          meta: { nodeId: slot.peer.nodeId, timeoutMs: this.#closeTimeoutMs },
        })
        resolve()
      }, this.#closeTimeoutMs)
    })
    try {
      await Promise.race([closing, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  #fresh(peer: MatterSubscribablePeer): Slot {
    return {
      peer,
      phase: 'resubscribing',
      attempt: 0,
      timer: null,
      subscription: null,
      unlisten: [],
      generation: 0,
      opening: false,
      listening: false,
      dropping: false,
      resolved: false,
      bootRetrySpent: false,
    }
  }

  #tags(nodeId: string): { deviceId: number } | { brokerId: string } {
    const deviceId = this.#resolveDeviceId(nodeId)
    if (deviceId !== null) return { deviceId }
    return { brokerId: this.#brokerId }
  }

  /** The first attempt and every Nth retry are worth info; the rest is debug. */
  #perAttempt(slot: Slot): boolean {
    return slot.attempt === 0 || slot.attempt % SUBSCRIPTION_SUMMARY_EVERY === 0
  }

  /**
   * One subscribe attempt, bounded: a `subscribe` that never settles is a
   * failed attempt, and whatever it returns later is closed.
   */
  async #subscribeBounded(
    peer: MatterSubscribablePeer,
    handlers: MatterSubscriptionHandlers,
  ): Promise<MatterPeerSubscription> {
    const pending = peer.subscribe(handlers)
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), SUBSCRIBE_ATTEMPT_TIMEOUT_MS)
      if (typeof timer.unref === 'function') timer.unref()
    })
    try {
      const winner = await Promise.race([pending, timeout])
      if (winner !== 'timeout') return winner
      pending.then((late) => late.close()).catch(() => undefined)
      throw new Error(`subscribe did not settle within ${SUBSCRIBE_ATTEMPT_TIMEOUT_MS} ms`)
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  #log(
    nodeId: string,
    phase: SubscriptionPhase,
    extra?: Record<string, unknown>,
    info = true,
  ): void {
    const deviceId = this.#resolveDeviceId(nodeId)
    const line = {
      tags: deviceId !== null ? { deviceId } : { brokerId: this.#brokerId },
      meta: { nodeId, phase, ...extra },
    }
    if (info) this.#logger.info('Matter subscription state', line)
    else this.#logger.debug('Matter subscription state', line)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'bigint') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return isRecord(value) && typeof Reflect.get(value, Symbol.iterator) === 'function'
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return isRecord(value) && typeof Reflect.get(value, Symbol.asyncIterator) === 'function'
}

/**
 * Pull attribute values out of a matter.js `ReadResult` (or a recorded fixture
 * of the same shape). Status reports and missing values are skipped — they are
 * not a measurement.
 */
export async function collectAttributeReports(
  nodeId: string,
  update: unknown,
): Promise<MatterAttributeReport[]> {
  const out: MatterAttributeReport[] = []
  const chunks = isAsyncIterable(update) ? update : isIterable(update) ? update : []
  for await (const chunk of chunks) {
    const reports = isIterable(chunk) ? chunk : []
    for (const report of reports) {
      const decoded = reportFromRecord(nodeId, report)
      if (decoded !== null) out.push(decoded)
    }
  }
  return out
}

/** Where an attribute lives, without its value. */
export type MatterAttributePath = Pick<
  MatterAttributeReport,
  'nodeId' | 'endpointId' | 'clusterId' | 'attributeId'
>

/** The attributes a result answered with an error status or no value. */
export function refusedAttributes(
  nodeId: string,
  chunks: readonly unknown[],
): MatterAttributePath[] {
  const out: MatterAttributePath[] = []
  for (const chunk of chunks) {
    for (const record of isIterable(chunk) ? chunk : []) {
      if (!isRecord(record)) continue
      const empty = record['kind'] === 'attr-value' && (record['value'] ?? null) === null
      const path = attributePathOf(nodeId, record['path'])
      if (path !== null && (empty || record['kind'] === 'attr-status')) out.push(path)
    }
  }
  return out
}

function attributePathOf(nodeId: string, path: unknown): MatterAttributePath | null {
  if (!isRecord(path)) return null
  const endpointId = asFiniteNumber(path['endpointId'])
  const clusterId = asFiniteNumber(path['clusterId'])
  const attributeId = asFiniteNumber(path['attributeId'])
  if (endpointId === null || clusterId === null || attributeId === null) return null
  return { nodeId, endpointId, clusterId, attributeId }
}

/**
 * Drain a (possibly async) chunked answer into one replayable array of chunks. It may break off:
 * the refusals it carried are told either way, because the retry leaves out the clusters this one
 * completed.
 */
export async function materialiseAnswer(
  nodeId: string,
  update: unknown,
  onRefused: ((path: MatterAttributePath) => void) | undefined,
): Promise<unknown[]> {
  const out: unknown[] = []
  const chunks = isAsyncIterable(update) ? update : isIterable(update) ? update : []
  try {
    for await (const chunk of chunks) out.push(chunk)
  } finally {
    for (const path of refusedAttributes(nodeId, out)) onRefused?.(path)
  }
  return out
}

/**
 * Pull Matter events out of the same `ReadResult` stream. A status record or an
 * event without a payload is not an event. The timestamp is the epoch variant
 * when the node sent one; a relative or system-time stamp cannot be placed on
 * the wall clock, so it stays null (and the caller does not guess an age).
 */
export async function collectEventReports(
  nodeId: string,
  update: unknown,
): Promise<MatterEventReport[]> {
  const out: MatterEventReport[] = []
  const chunks = isAsyncIterable(update) ? update : isIterable(update) ? update : []
  for await (const chunk of chunks) {
    const records = isIterable(chunk) ? chunk : []
    for (const record of records) {
      const decoded = eventFromRecord(nodeId, record)
      if (decoded !== null) out.push(decoded)
    }
  }
  return out
}

function eventFromRecord(nodeId: string, record: unknown): MatterEventReport | null {
  if (!isRecord(record)) return null
  if (record['kind'] !== 'event-value') return null
  const path = record['path']
  if (!isRecord(path)) return null
  const endpointId = asFiniteNumber(path['endpointId'])
  const clusterId = asFiniteNumber(path['clusterId'])
  const eventId = asFiniteNumber(path['eventId'])
  if (endpointId === null || clusterId === null || eventId === null) return null
  return {
    nodeId,
    endpointId,
    clusterId,
    eventId,
    eventNumber: asFiniteNumber(record['number']),
    timestampMs: asFiniteNumber(record['epochTimestamp']),
    value: toTransportSafe(record['value']),
  }
}

function reportFromRecord(nodeId: string, report: unknown): MatterAttributeReport | null {
  if (!isRecord(report)) return null
  if (report['kind'] !== 'attr-value') return null
  if (report['value'] === undefined || report['value'] === null) return null
  const path = attributePathOf(nodeId, report['path'])
  return path === null ? null : { ...path, value: toTransportSafe(report['value']) }
}
