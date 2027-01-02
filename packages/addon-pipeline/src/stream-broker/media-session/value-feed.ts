import {
  EventCategory,
  errMsg,
  type IEventBus,
  type IScopedLogger,
  isEvent,
  type MotionAnalysisPayload,
  type PipelineAnalyticsFrameTrackedPayload,
  type PipelineAudioInferenceResultPayload,
  type SystemEvent,
} from '@dominevo/types'
import { VALUE_FEED_LINE_EVERY_MS } from './limits.js'

/** What a stream needs of a tracked frame to place it. */
export interface TrackedFrameMoment {
  readonly deviceId: number
  /** Wall clock of the node that decoded its picture. Absent: it gave none. */
  readonly capturedAt?: number
  readonly runnerNodeId?: string
}

/** A tracked frame as the bus carries it: its moment, and what was found in its picture. */
export type TrackedFrame = PipelineAnalyticsFrameTrackedPayload

/** What the motion analysis said of one picture of a camera. */
export interface MotionOfCamera {
  readonly deviceId: number
  readonly motion: MotionAnalysisPayload
}

/** One window of the sound of a camera, as it was analysed. */
export type SoundWindow = PipelineAudioInferenceResultPayload

export type TrackedFrameListener = (frame: TrackedFrame) => void
export type MotionListener = (motion: MotionOfCamera) => void
export type SoundWindowListener = (window: SoundWindow) => void

/**
 * The values of cameras, for the streams that show them. Nothing here throws: a feed that cannot be
 * had hands over nothing, and what each call returns ends it, and never throws either.
 */
export interface ValueFeed {
  watchTrackedFrames(deviceId: number, listener: TrackedFrameListener): () => void
  watchMotion(deviceId: number, listener: MotionListener): () => void
  watchSoundWindows(deviceId: number, listener: SoundWindowListener): () => void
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

/** An event of the bus, as far as a line reads it before it knows that a stream watches its camera. */
interface Carried<T> {
  readonly deviceId: number
  /** The rest of it. Called only for a camera somebody watches. */
  read(): T
}

/** What a line needs of the feed it belongs to. */
interface FeedLineHost {
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  now(): number
  cost(subscription: Subscription): void
  failed(step: FeedStep, err: unknown): void
}

/**
 * One kind of event for the streams of this process: one subscription for all of them, held only
 * while a stream asks for this kind.
 */
class FeedLine<T> {
  private readonly listeners = new Map<number, ReadonlySet<(value: T) => void>>()
  private subscription: Subscription | null = null

  constructor(
    private readonly host: FeedLineHost,
    private readonly category: EventCategory,
    /** `null`: not an event of this kind, or one that names no camera. */
    private readonly carried: (event: SystemEvent) => Carried<T> | null,
  ) {}

  get isOpen(): boolean {
    return this.subscription !== null
  }

  watch(deviceId: number, listener: (value: T) => void): () => void {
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
    const subscription = new Subscription(this.host.now())
    try {
      subscription.end = this.host.eventBus.subscribe({ category: this.category }, (event) => {
        const carried = this.carried(event)
        if (carried === null) return
        subscription.delivered += 1
        const listeners = this.listeners.get(carried.deviceId)
        if (listeners === undefined) return
        subscription.used += 1
        this.hand(carried, listeners)
      })
      return subscription
    } catch (err) {
      this.host.failed('subscribe', err)
      return null
    }
  }

  private hand(carried: Carried<T>, listeners: ReadonlySet<(value: T) => void>): void {
    for (const listener of listeners) {
      // One stream that cannot take a value does not cost the others theirs.
      try {
        listener(carried.read())
      } catch (err) {
        this.host.failed('listener', err)
      }
    }
  }

  private leave(deviceId: number, listener: (value: T) => void): void {
    const left = [...(this.listeners.get(deviceId) ?? [])].filter((other) => other !== listener)
    if (left.length > 0) this.listeners.set(deviceId, new Set(left))
    else this.listeners.delete(deviceId)
    const subscription = this.subscription
    if (this.listeners.size > 0 || subscription === null) return
    this.subscription = null
    try {
      subscription.end()
    } catch (err) {
      this.host.failed('unsubscribe', err)
    }
    this.host.cost(subscription)
  }
}

/**
 * The values of the bus, for the streams of this process (planning#1769). The bus delivers every
 * camera's events to a subscriber, so there is one subscription per kind of event for all streams,
 * it exists only while a stream asks for that kind, and an event of a camera nobody watches is
 * counted and left before anything but its camera is read.
 *
 * What the subscriptions cost is written as sums, once when the first one ends and then at most
 * every {@link VALUE_FEED_LINE_EVERY_MS}: a page that opens and closes writes no line each time.
 * Nothing that fails here reaches a stream: it is written once per kind of failure.
 */
export class BusValueFeed implements ValueFeed {
  private unsaid: FeedCost = NO_COST
  private saidAt: number | null = null
  private readonly failuresSaid = new Set<FeedStep>()
  private readonly now: () => number
  private readonly tracked: FeedLine<TrackedFrame>
  private readonly motion: FeedLine<MotionOfCamera>
  private readonly sound: FeedLine<SoundWindow>

  constructor(private readonly deps: BusValueFeedDeps) {
    this.now = deps.now ?? (() => performance.now())
    const host: FeedLineHost = {
      eventBus: deps.eventBus,
      now: () => this.now(),
      cost: (subscription) => this.cost(subscription),
      failed: (step, err) => this.failed(step, err),
    }
    this.tracked = new FeedLine(host, EventCategory.PipelineAnalyticsFrameTracked, (event) => {
      if (!isEvent(event, EventCategory.PipelineAnalyticsFrameTracked)) return null
      return { deviceId: event.data.deviceId, read: () => event.data }
    })
    // The analysis says its camera only as the source of the event.
    this.motion = new FeedLine(host, EventCategory.MotionAnalysis, (event) => {
      if (!isEvent(event, EventCategory.MotionAnalysis)) return null
      const { deviceId } = event.source
      if (typeof deviceId !== 'number') return null
      return { deviceId, read: () => ({ deviceId, motion: event.data }) }
    })
    this.sound = new FeedLine(host, EventCategory.PipelineAudioInferenceResult, (event) => {
      if (!isEvent(event, EventCategory.PipelineAudioInferenceResult)) return null
      return { deviceId: event.data.deviceId, read: () => event.data }
    })
  }

  /** A subscription is held. */
  get isOpen(): boolean {
    return this.tracked.isOpen || this.motion.isOpen || this.sound.isOpen
  }

  watchTrackedFrames(deviceId: number, listener: TrackedFrameListener): () => void {
    return this.tracked.watch(deviceId, listener)
  }

  watchMotion(deviceId: number, listener: MotionListener): () => void {
    return this.motion.watch(deviceId, listener)
  }

  watchSoundWindows(deviceId: number, listener: SoundWindowListener): () => void {
    return this.sound.watch(deviceId, listener)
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
