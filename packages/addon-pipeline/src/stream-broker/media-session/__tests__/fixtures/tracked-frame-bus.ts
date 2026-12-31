import {
  createEvent,
  EventCategory,
  type EventFilter,
  type IEventBus,
  type SystemEvent,
} from '@dominevo/types'

/** What a spec says of a tracked frame besides its camera. */
export interface TrackedFrameOrigin {
  readonly capturedAt?: number
  readonly runnerNodeId?: string
}

type Handler = (event: SystemEvent) => void

/** A bus that hands tracked frames to whoever subscribed, and counts who did. */
export class TrackedFrameBus {
  private readonly handlers = new Set<Handler>()
  /** Subscriptions ever made. */
  subscribed = 0

  /** Subscriptions held now. */
  get held(): number {
    return this.handlers.size
  }

  readonly bus: IEventBus = {
    emit: (event: SystemEvent) => {
      for (const handler of this.handlers) handler(event)
    },
    subscribe: (_filter: EventFilter, handler: Handler) => {
      this.subscribed += 1
      this.handlers.add(handler)
      return () => {
        this.handlers.delete(handler)
      }
    },
    getRecent: () => [],
  }

  tracked(deviceId: number, origin: TrackedFrameOrigin = {}): void {
    this.bus.emit(
      createEvent(
        EventCategory.PipelineAnalyticsFrameTracked,
        { type: 'addon', id: 'pipeline-analytics' },
        { deviceId, timestamp: 0, frameWidth: 640, frameHeight: 360, detections: [], ...origin },
      ),
    )
  }

  /** Something else on the bus, which a subscriber of tracked frames must not take for one. */
  other(): void {
    this.bus.emit({
      id: 'other',
      timestamp: new Date(0),
      source: { type: 'addon', id: 'somebody' },
      category: EventCategory.MotionAnalysis,
      data: { deviceId: 104 },
    })
  }
}
