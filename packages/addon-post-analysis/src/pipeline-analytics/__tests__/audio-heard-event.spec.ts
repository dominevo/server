/**
 * `pipeline-analytics.audio-heard` — the instant an automation `audio` trigger
 * judges (planning#1123).
 *
 * Boots the REAL addon: the event is wiring around two pure deciders (the
 * episode hysteresis, the level detector) that are green whether or not
 * anything is emitted. One fire per PERSISTED classified event with its label,
 * score and measured level; one per genuine level PEAK on ANY frame that did
 * not announce itself as classified (unlabelled, held for corroboration, held
 * inside an open episode), and none for the level detector's heartbeat.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AudioResult, IEventBus } from '@dominevo/types'
import { AudioHeardSchema, EventCategory, createEvent } from '@dominevo/types'
import { AUDIO_EVENTS_COLLECTION, EventStore } from '../store/event-store.js'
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
  bus.subscribe({ category: EventCategory.PipelineAnalyticsAudioHeard }, (event) => {
    fires.push(event.data)
  })
  return fires
}

let booted: Booted | null = null

afterEach(async () => {
  vi.restoreAllMocks()
  await booted?.addon.shutdown?.()
  booted = null
})

describe('audio heard: a persisted classified event', () => {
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
    expect(AudioHeardSchema.safeParse(fires[0]).success).toBe(true)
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
    expect(AudioHeardSchema.safeParse(fires[0]).success).toBe(true)
  })
})

describe('audio heard: a level peak with no label', () => {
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
    expect(AudioHeardSchema.safeParse(fires[0]).success).toBe(true)
    expect(bootedEventRows(booted, AUDIO_EVENTS_COLLECTION)).toHaveLength(0)
  })
})

describe('audio heard: a level peak on a frame the classification route took', () => {
  it('a single loud uncorroborated window fires level, and no classified event (default confirm hits)', async () => {
    // No audioConfirmHits override: the production default asks for 2.
    booted = await bootAnalytics(DEVICE_ID, noNative, {})
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40 })
    await flush()
    // One confident window, loud, and never corroborated.
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -10, className: 'dog' })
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
    expect(bootedEventRows(booted, AUDIO_EVENTS_COLLECTION)).toHaveLength(0)
  })

  it('a frame held inside an open episode fires level when it is loud (default confirm hits)', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeOpenHoldSec: 0 },
    })
    const fires = collectFires(booted.bus.bus)

    // Quiet speech: the second window corroborates and opens the episode.
    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40, className: 'speech' })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 10_100, dbfs: -40, className: 'speech' })
    await flush()
    // The same episode turns into shouting: no new row, but a loud instant.
    emitAudio(booted.bus.bus, { timestamp: 10_600, dbfs: -10, className: 'speech' })
    await flush()

    expect(fires).toMatchObject([
      { origin: 'classified', className: 'speech', dbfs: -40 },
      { origin: 'level', className: null, score: null, dbfs: -10, timestamp: 10_600 },
    ])
    expect(bootedEventRows(booted, AUDIO_EVENTS_COLLECTION)).toHaveLength(1)
  })

  it('a peak on the frame that announced itself as classified is ONE event, not two', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeEnabled: false, audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -10, className: 'dog' })
    await flush()

    expect(fires).toMatchObject([{ origin: 'classified', className: 'dog', dbfs: -10 }])
  })

  it('inside levelMaxWaitSec a second peak is held back unless it climbs levelDeviationDb over the reported one', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {})
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -10, className: 'dog' })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 13_000, dbfs: -40 })
    await flush()
    // A second peak inside the 20 s cooldown, 5 dB over the reported one: held back.
    emitAudio(booted.bus.bus, { timestamp: 15_000, dbfs: -5, className: 'dog' })
    await flush()

    expect(fires).toHaveLength(1)
  })

  it('a door, then a bang three seconds later: both are level events', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {})
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -50 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -38 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 14_000, dbfs: -5 })
    await flush()

    expect(fires).toMatchObject([
      { origin: 'level', dbfs: -38 },
      { origin: 'level', dbfs: -5 },
    ])
  })

  it('a shout rising from -38 to -5 within 160 ms reports its top, not only its onset', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {})
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -50 })
    await flush()
    const rise = [-38, -30, -22, -14, -8, -5]
    for (const [i, dbfs] of rise.entries()) {
      emitAudio(booted.bus.bus, { timestamp: 11_000 + i * 32, dbfs })
      await flush()
    }

    expect(fires).toMatchObject([
      { origin: 'level', dbfs: -38 },
      { origin: 'level', dbfs: -22 },
      { origin: 'level', dbfs: -8 },
    ])
  })

  it('an unmeasured frame never enters the rolling window: the next quiet frame is not a peak', async () => {
    booted = await bootAnalytics(DEVICE_ID, noNative, {})
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -50 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 10_500 })
    await flush()
    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -48 })
    await flush()

    expect(fires).toEqual([])
  })

  it('a failed insert announces no classified event; its peak is still a level event', async () => {
    vi.spyOn(EventStore.prototype, 'insertAudio').mockResolvedValue(null)
    booted = await bootAnalytics(DEVICE_ID, noNative, {
      deviceSettings: { audioEpisodeEnabled: false, audioConfirmHits: 1 },
    })
    const fires = collectFires(booted.bus.bus)

    emitAudio(booted.bus.bus, { timestamp: 10_000, dbfs: -40, className: 'dog' })
    await flush()
    expect(fires).toEqual([])

    emitAudio(booted.bus.bus, { timestamp: 11_000, dbfs: -10, className: 'alarm' })
    await flush()

    expect(fires).toMatchObject([{ origin: 'level', className: null, dbfs: -10 }])
  })
})
