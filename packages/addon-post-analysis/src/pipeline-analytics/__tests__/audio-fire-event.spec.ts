/**
 * `pipeline-analytics.audio-fire` — the instant an automation `audio` trigger
 * judges (planning#1123).
 *
 * Boots the REAL addon: the event is wiring around two pure deciders (the
 * episode hysteresis, the level detector) that are green whether or not
 * anything is emitted. One fire per PERSISTED classified event with its label,
 * score and measured level; one per genuine level PEAK on an unlabelled frame,
 * and none for the level detector's heartbeat.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AudioResult, IEventBus } from '@dominevo/types'
import { AudioFireSchema, EventCategory, createEvent } from '@dominevo/types'
import { AUDIO_EVENTS_COLLECTION } from '../store/event-store.js'
import { bootAnalytics, bootedEventRows, type Booted } from './boot-analytics.js'
import type { FakeNativeCropRequest } from './test-helpers.js'

const DEVICE_ID = 7

async function noNative(_request: FakeNativeCropRequest): Promise<null> {
  return null
}

interface FrameInput {
  readonly timestamp: number
  readonly dbfs?: number
  readonly className?: string
  readonly score?: number
}

function audioFrame(input: FrameInput): AudioResult {
  return {
    kind: 'audio-window',
    windowId: `w-${input.timestamp}`,
    deviceId: DEVICE_ID,
    timestamp: input.timestamp,
    startMs: 0,
    endMs: 32,
    ...(input.dbfs === undefined ? {} : { level: { rms: 0.4, dbfs: input.dbfs } }),
    detections:
      input.className === undefined
        ? []
        : [
            {
              id: `ad-${input.timestamp}`,
              kind: 'audio',
              macroClass: input.className,
              score: input.score ?? 0.9,
              labels: [],
              startMs: 0,
              endMs: 32,
            },
          ],
  }
}

function emitAudio(bus: IEventBus, input: FrameInput): void {
  bus.emit(
    createEvent(
      EventCategory.PipelineAudioInferenceResult,
      { type: 'addon', id: 'pipeline-runner' },
      { deviceId: DEVICE_ID, frame: audioFrame(input), nodeId: 'hub' },
    ),
  )
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise<void>((r) => setTimeout(r, 1))
    await new Promise<void>((r) => setImmediate(r))
  }
}

function collectFires(bus: IEventBus): unknown[] {
  const fires: unknown[] = []
  bus.subscribe({ category: EventCategory.PipelineAnalyticsAudioFire }, (event) => {
    fires.push(event.data)
  })
  return fires
}

let booted: Booted | null = null

afterEach(async () => {
  await booted?.addon.shutdown?.()
  booted = null
})

describe('audio fire: a persisted classified event', () => {
  it('emits ONE fire per persisted row, carrying label, score and measured level', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeEnabled: false, audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    // Ten chunks inside one heartbeat: one row, so one fire.
    for (let i = 0; i < 10; i += 1) {
      emitAudio(booted.bus.bus, { timestamp: 10_000 + i * 32, dbfs: -12, className: 'dog' })
      await flush()
    }

    expect(bootedEventRows(booted, AUDIO_EVENTS_COLLECTION)).toHaveLength(1)
    expect(fires).toEqual([
      {
        deviceId: DEVICE_ID,
        timestamp: 10_000,
        origin: 'classified',
        className: 'dog',
        score: 0.9,
        dbfs: -12,
      },
    ])
    expect(AudioFireSchema.safeParse(fires[0]).success).toBe(true)
  })

  it('emits through the episode path too', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeOpenHoldSec: 0, audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -12, className: 'dog' })
    await flush()

    expect(fires).toMatchObject([{ origin: 'classified', className: 'dog', dbfs: -12 }])
  })

  it('an unmeasured frame fires with dbfs null — never a number a loud threshold could match', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeEnabled: false, audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, className: 'dog' })
    await flush()

    expect(fires).toMatchObject([{ origin: 'classified', className: 'dog', dbfs: null }])
    expect(AudioFireSchema.safeParse(fires[0]).success).toBe(true)
  })
})

describe('audio fire: a level peak with no label', () => {
  it('emits a level fire on the peak, none on the heartbeat, and writes no row', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    // The first audible frame is the level detector's HEARTBEAT: not a fire.
    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40 })
    await flush()
    expect(fires).toEqual([])

    // A frame well over the rolling baseline is a PEAK.
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -10 })
    await flush()

    expect(fires).toEqual([
      {
        deviceId: DEVICE_ID,
        timestamp: 11_000,
        origin: 'level',
        className: null,
        score: null,
        dbfs: -10,
      },
    ])
    expect(AudioFireSchema.safeParse(fires[0]).success).toBe(true)
    expect(bootedEventRows(booted, AUDIO_EVENTS_COLLECTION)).toHaveLength(0)
  })
})
