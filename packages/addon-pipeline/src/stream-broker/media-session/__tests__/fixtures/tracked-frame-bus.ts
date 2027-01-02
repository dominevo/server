import {
  type AudioResult,
  createEvent,
  EventCategory,
  type EventFilter,
  type IEventBus,
  type MotionAnalysisPayload,
  type ObjectDetection,
  type SystemEvent,
} from '@dominevo/types'

/** What a spec says of a tracked frame besides its camera. */
export interface TrackedFrameOrigin {
  readonly capturedAt?: number
  readonly runnerNodeId?: string
  readonly detections?: readonly ObjectDetection[]
}

/** A box of 64 by 36 in a picture of 640 by 360, as a tracker would name it. */
export function detectionOf(
  id: string,
  score: number,
  at: { readonly x: number; readonly y: number } = { x: 64, y: 72 },
): ObjectDetection {
  return {
    id,
    kind: 'first-level',
    macroClass: 'person',
    score,
    labels: [],
    bbox: { ...at, width: 64, height: 36 },
  }
}

type Handler = (event: SystemEvent) => void

/** A bus that hands tracked frames to whoever subscribed, and counts who did. */
export class TrackedFrameBus {
  private readonly handlers = new Set<Handler>()
  private readonly asked = new Map<Handler, EventFilter>()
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
      this.asked.set(handler, _filter)
      return () => {
        this.handlers.delete(handler)
        this.asked.delete(handler)
      }
    },
    getRecent: () => [],
  }

  /** Subscriptions held now for one kind of event. */
  heldFor(category: EventCategory): number {
    return [...this.asked.values()].filter((filter) => filter.category === category).length
  }

  /** What the motion analysis said of a picture of 640 by 360. Its camera is the source alone. */
  motion(deviceId: number, said: Partial<MotionAnalysisPayload> = {}): void {
    const regions = said.regions ?? []
    this.bus.emit(
      createEvent(
        EventCategory.MotionAnalysis,
        { type: 'device', id: deviceId, deviceId },
        {
          detected: regions.length > 0,
          regionCount: regions.length,
          regions,
          frameWidth: 640,
          frameHeight: 360,
          analysisMs: 1,
          ...said,
        },
      ),
    )
  }

  /** One analysed window of sound, a second long. */
  sound(deviceId: number, said: Partial<AudioResult> = {}): void {
    const frame: AudioResult = {
      kind: 'audio-window',
      windowId: 'w',
      deviceId,
      timestamp: 0,
      startMs: 0,
      endMs: 1_000,
      level: { rms: 0.01, dbfs: -40 },
      detections: [],
      ...said,
    }
    this.bus.emit(
      createEvent(
        EventCategory.PipelineAudioInferenceResult,
        { type: 'addon', id: 'audio-analyzer' },
        { deviceId, frame, nodeId: 'hub' },
      ),
    )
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
