import { EventCategory, errMsg, type IEventBus, type IScopedLogger, isEvent } from '@dominevo/types'
import { VALUE_FEED_LINE_EVERY_MS } from './limits.js'

/** What a stream needs of a tracked frame to place it. */
export interface TrackedFrameMoment {
  readonly deviceId: number
  /** Wall clock of the node that decoded its picture. Absent: it gave none. */
  readonly capturedAt?: number
  readonly runnerNodeId?: string
}

export type TrackedFrameListener = (frame: TrackedFrameMoment) => void

/** The values of cameras, for the streams that show them. */
export interface ValueFeed {
  /**
   * Never throws: a feed that cannot be had hands over nothing.
   *
   * @returns ends it, and never throws either.
   */
  watchTrackedFrames(deviceId: number, listener: TrackedFrameListener): () => void
}

export interface BusValueFeedDeps {
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  readonly logger: Pick<IScopedLogger, 'info' | 'warn'>
  /** Monotonic ms. */
  readonly now?: () => number
}

/** Where the feed can fail without a stream noticing. */
type FeedStep = 'subscribe' | 'unsubscribe' | 'listener'

/** What a subscription cost, or several of them together. */
interface FeedCost {
  readonly subscriptions: number
  readonly openMs: number
  /** What the bus handed over, for every camera. */
  readonly delivered: number
  /** What of it belonged to a camera somebody watches. */
  readonly used: number
}

const NO_COST: FeedCost = { subscriptions: 0, openMs: 0, delivered: 0, used: 0 }

/** One subscription, from the first stream that asks to the last that leaves. */
class Subscription {
  delivered = 0
  used = 0
  end: () => void = () => {}

  constructor(readonly openedAt: number) {}
}

/**
 * The tracked frames of the bus, for the streams of this process (planning#1769). The bus delivers
 * every camera's frames to a subscriber, so there is one subscription for all streams, it exists
 * only while a stream asks, and a frame of a camera nobody watches is counted and left before
 * anything but its camera is read.
 *
 * What the subscriptions cost is written as sums, once when the first one ends and then at most
 * every {@link VALUE_FEED_LINE_EVERY_MS}: a page that opens and closes writes no line each time.
 * Nothing that fails here reaches a stream: it is written once per kind of failure.
 */
export class BusValueFeed implements ValueFeed {
  private readonly listeners = new Map<number, ReadonlySet<TrackedFrameListener>>()
  private subscription: Subscription | null = null
  private unsaid: FeedCost = NO_COST
  private saidAt: number | null = null
  private readonly failuresSaid = new Set<FeedStep>()
  private readonly now: () => number

  constructor(private readonly deps: BusValueFeedDeps) {
    this.now = deps.now ?? (() => performance.now())
  }

  /** A subscription is held. */
  get isOpen(): boolean {
    return this.subscription !== null
  }

  watchTrackedFrames(deviceId: number, listener: TrackedFrameListener): () => void {
    this.listeners.set(deviceId, new Set([...(this.listeners.get(deviceId) ?? []), listener]))
    this.subscription ??= this.subscribe()
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.leave(deviceId, listener)
    }
  }

  /** `null`: the bus refused. The streams that ask are kept, and the next one asks the bus again. */
  private subscribe(): Subscription | null {
    const subscription = new Subscription(this.now())
    try {
      subscription.end = this.deps.eventBus.subscribe(
        { category: EventCategory.PipelineAnalyticsFrameTracked },
        (event) => {
          if (!isEvent(event, EventCategory.PipelineAnalyticsFrameTracked)) return
          subscription.delivered += 1
          const listeners = this.listeners.get(event.data.deviceId)
          if (listeners === undefined) return
          subscription.used += 1
          this.hand(event.data, listeners)
        },
      )
      return subscription
    } catch (err) {
      this.failed('subscribe', err)
      return null
    }
  }

  private hand(
    { deviceId, capturedAt, runnerNodeId }: TrackedFrameMoment,
    listeners: ReadonlySet<TrackedFrameListener>,
  ): void {
    const frame: TrackedFrameMoment = {
      deviceId,
      ...(typeof capturedAt === 'number' ? { capturedAt } : {}),
      ...(typeof runnerNodeId === 'string' ? { runnerNodeId } : {}),
    }
    for (const listener of listeners) {
      // One stream that cannot take a frame does not cost the others theirs.
      try {
        listener(frame)
      } catch (err) {
        this.failed('listener', err)
      }
    }
  }

  private leave(deviceId: number, listener: TrackedFrameListener): void {
    const left = [...(this.listeners.get(deviceId) ?? [])].filter((other) => other !== listener)
    if (left.length > 0) this.listeners.set(deviceId, new Set(left))
    else this.listeners.delete(deviceId)
    const subscription = this.subscription
    if (this.listeners.size > 0 || subscription === null) return
    this.subscription = null
    try {
      subscription.end()
    } catch (err) {
      this.failed('unsubscribe', err)
    }
    this.cost(subscription)
  }

  private cost(subscription: Subscription): void {
    const now = this.now()
    const sums: FeedCost = {
      subscriptions: this.unsaid.subscriptions + 1,
      openMs: this.unsaid.openMs + Math.round(now - subscription.openedAt),
      delivered: this.unsaid.delivered + subscription.delivered,
      used: this.unsaid.used + subscription.used,
    }
    if (this.saidAt !== null && now - this.saidAt < VALUE_FEED_LINE_EVERY_MS) {
      this.unsaid = sums
      return
    }
    this.unsaid = NO_COST
    this.saidAt = now
    this.deps.logger.info('media value feed closed', { meta: { ...sums } })
  }

  private failed(step: FeedStep, err: unknown): void {
    if (this.failuresSaid.has(step)) return
    this.failuresSaid.add(step)
    this.deps.logger.warn('media value feed failed', { meta: { step, error: errMsg(err) } })
  }
}
