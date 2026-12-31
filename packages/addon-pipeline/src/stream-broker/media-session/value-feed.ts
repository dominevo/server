import { EventCategory, type IEventBus, type IScopedLogger, isEvent } from '@dominevo/types'

/** What a stream needs of a tracked frame to place it. */
export interface TrackedFrameMoment {
  readonly deviceId: number
  /** Wall clock of the node that decoded its picture. Absent: it gave none. */
  readonly capturedAt?: number
  readonly runnerNodeId?: string
}

/** The values of cameras, for the streams that show them. */
export interface ValueFeed {
  /** @returns ends it. */
  watchTrackedFrames(deviceId: number, listener: (frame: TrackedFrameMoment) => void): () => void
}

export interface BusValueFeedDeps {
  readonly eventBus: Pick<IEventBus, 'subscribe'>
  readonly logger: Pick<IScopedLogger, 'info'>
  /** Monotonic ms. */
  readonly now?: () => number
}

type Listener = (frame: TrackedFrameMoment) => void

/** One subscription, from the first stream that asks to the last that leaves. */
interface Subscription {
  readonly end: () => void
  readonly openedAt: number
  /** What the bus handed over, for every camera. */
  delivered: number
  /** What of it belonged to a camera somebody watches. */
  used: number
}

/**
 * The tracked frames of the bus, for the streams of this process (planning#1769). The bus delivers
 * every camera's frames to a subscriber, so there is one subscription for all streams, it exists
 * only while a stream asks, and a frame of a camera nobody watches is counted and left at once. The
 * line written when the last stream leaves says how much of what came was used: what this costs.
 */
export class BusValueFeed implements ValueFeed {
  private readonly listeners = new Map<number, ReadonlySet<Listener>>()
  private subscription: Subscription | null = null
  private readonly now: () => number

  constructor(private readonly deps: BusValueFeedDeps) {
    this.now = deps.now ?? (() => performance.now())
  }

  /** A subscription is held. */
  get isOpen(): boolean {
    return this.subscription !== null
  }

  watchTrackedFrames(deviceId: number, listener: Listener): () => void {
    this.listeners.set(deviceId, new Set([...(this.listeners.get(deviceId) ?? []), listener]))
    this.subscription ??= this.subscribe()
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.leave(deviceId, listener)
    }
  }

  private subscribe(): Subscription {
    const subscription: Subscription = {
      openedAt: this.now(),
      delivered: 0,
      used: 0,
      end: this.deps.eventBus.subscribe(
        { category: EventCategory.PipelineAnalyticsFrameTracked },
        (event) => {
          if (!isEvent(event, EventCategory.PipelineAnalyticsFrameTracked)) return
          subscription.delivered += 1
          const { deviceId, capturedAt, runnerNodeId } = event.data
          const listeners = this.listeners.get(deviceId)
          if (listeners === undefined) return
          subscription.used += 1
          const frame: TrackedFrameMoment = {
            deviceId,
            ...(typeof capturedAt === 'number' ? { capturedAt } : {}),
            ...(typeof runnerNodeId === 'string' ? { runnerNodeId } : {}),
          }
          for (const listener of listeners) listener(frame)
        },
      ),
    }
    return subscription
  }

  private leave(deviceId: number, listener: Listener): void {
    const left = [...(this.listeners.get(deviceId) ?? [])].filter((other) => other !== listener)
    if (left.length > 0) this.listeners.set(deviceId, new Set(left))
    else this.listeners.delete(deviceId)
    const subscription = this.subscription
    if (this.listeners.size > 0 || subscription === null) return
    this.subscription = null
    subscription.end()
    this.deps.logger.info('media value feed closed', {
      meta: {
        openMs: Math.round(this.now() - subscription.openedAt),
        delivered: subscription.delivered,
        used: subscription.used,
      },
    })
  }
}
