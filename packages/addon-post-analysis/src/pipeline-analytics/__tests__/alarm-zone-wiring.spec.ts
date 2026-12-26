/**
 * D1263 wired through the booted addon. Every line proved here can be dropped with every gate
 * spec green: the frames that move a refused subject, the zones the gate reads, and the read
 * before the boot replay.
 */
import type { FrameResult, PipelineInferenceResultPayload } from '@dominevo/types'
import { createEvent, EventCategory, NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NcAlarmZoneGate } from '../../notification-center/alarm/alarm-zone-gate.js'
import { NotificationCenter } from '../../notification-center/index.js'
import { type Booted, bootAnalytics } from './boot-analytics.js'

const DEVICE_ID = 101
const booted: Booted[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(booted.splice(0).map((b) => b.addon.shutdown()))
})

function emitFrame(b: Booted, timestamp: number, x: number): void {
  const frame: FrameResult = {
    kind: 'frame',
    frameId: `f-${String(timestamp)}`,
    deviceId: DEVICE_ID,
    timestamp,
    width: 640,
    height: 480,
    detections: [
      {
        id: 'a',
        kind: 'first-level',
        macroClass: 'person',
        score: 0.9,
        labels: [],
        bbox: { x, y: 100, width: 60, height: 150 },
      },
    ],
  }
  const payload: PipelineInferenceResultPayload = { deviceId: DEVICE_ID, frame, nodeId: 'hub' }
  b.bus.bus.emit(
    createEvent(
      EventCategory.PipelineInferenceResult,
      { type: 'addon', id: 'pipeline-runner' },
      payload,
    ),
  )
}

function centerOf(b: Booted): NotificationCenter {
  const center: unknown = Reflect.get(b.addon, 'notificationCenter')
  if (!(center instanceof NotificationCenter)) throw new Error('no notification center')
  return center
}

const pause = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

const ZONE = {
  id: 'z-1',
  name: 'Next door',
  kind: 'polygon',
  color: '#888888',
  polygon: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ],
}
const RULE = { id: 'r-1', zoneIds: [ZONE.id], mode: 'exclude', enabled: true }

/** A slice the runtime mirror has not delivered yet: it has a value only once refreshed. */
function lazySlice<T>(value: T): { value: T | undefined; refresh: () => Promise<void> } {
  const slice: { value: T | undefined; refresh: () => Promise<void> } = {
    value: undefined,
    refresh: async (): Promise<void> => {
      slice.value = value
    },
  }
  return slice
}

/** What the runtime mirror holds for the camera; no device manager is behind this boot. */
function setProxy(b: Booted, zoneRules: ReturnType<typeof lazySlice<object>>): void {
  const proxies: unknown = Reflect.get(b.addon, 'proxies')
  if (!(proxies instanceof Map)) throw new Error('no device proxies')
  const zones = { value: { zones: [ZONE] }, refresh: async (): Promise<void> => undefined }
  proxies.set(DEVICE_ID, { state: { zones, zoneRules } })
}

describe('the alarm zone gate sees every frame (D1263)', () => {
  it('receives the observed boxes, which one an event already speaks for, and no coasting one', async () => {
    const b = await bootAnalytics(DEVICE_ID, async () => null)
    booted.push(b)
    // Walking into the zone is what makes this track's event.
    setProxy(b, lazySlice({ motion: [], detection: [] }))
    const center = centerOf(b)
    const spy = vi.spyOn(center, 'observeTrackBoxes')
    const events = vi.spyOn(center, 'onObjectEventPersisted')
    const start = Date.now()
    const SEEN = 20
    for (let i = 0; i < SEEN + 3; i += 1) {
      // Then somebody else, far away: the first one is not detected any more.
      emitFrame(b, start + i * 200, i < SEEN ? 20 + i * 15 : 500)
      await pause()
    }
    const lastFrame = start + (SEEN + 2) * 200
    await vi.waitFor(() =>
      expect(spy.mock.calls.map(([frame]) => frame.timestamp)).toContain(lastFrame),
    )
    const frames = spy.mock.calls.map(([frame]) => frame)
    const later = frames.filter((f) => f.timestamp >= start + SEEN * 200)
    const seen = frames.filter((f) => f.tracks.length > 0 && !later.includes(f))
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toMatchObject({ deviceId: DEVICE_ID, frameWidth: 640, frameHeight: 480 })
    expect(seen[0]?.tracks[0]).toMatchObject({ className: 'person' })
    expect(seen[0]?.tracks[0]?.bbox).toMatchObject({ w: 60, h: 150 })
    expect(seen.at(-1)?.tracks[0]?.zones).toEqual([ZONE.id])

    const spoken = new Set(events.mock.calls.map(([e]) => e.timestamp))
    expect(spoken.size).toBeGreaterThan(0)
    for (const frame of seen) {
      expect(frame.tracks[0]?.hasEvent).toBe(spoken.has(frame.timestamp))
    }
    expect(seen.some((f) => f.tracks[0]?.hasEvent === false)).toBe(true)

    // The tracker still carries the first one on the later frames: nobody saw it there.
    expect(later).toHaveLength(3)
    const first = seen[0]?.tracks[0]?.trackId
    expect(later.flatMap((f) => f.tracks.map((t) => t.trackId))).not.toContain(first)
  }, 20_000)
})

describe('the alarm zone gate reads the camera (D1263)', () => {
  it('from the memory of the addon, which the read before the replay fills', async () => {
    const b = await bootAnalytics(DEVICE_ID, async () => null)
    booted.push(b)
    const center = centerOf(b)
    const gate: unknown = Reflect.get(center, 'alarmZones')
    if (!(gate instanceof NcAlarmZoneGate)) throw new Error('no alarm zone gate')
    setProxy(b, lazySlice({ motion: [], detection: [], alarm: [RULE] }))
    const failedCondition = (): string | undefined =>
      gate.judge(
        NcRuleInputSchema.parse({
          name: 'Night person',
          delivery: 'immediate',
          targets: [{ targetId: 'tgt-1' }],
          media: { image: 'none' },
          throttle: { cooldownSec: 0, scope: 'rule-device' },
          conditions: { deviceState: { deviceId: 1, states: ['armed_night'] } },
        }),
        {
          kind: 'object-event',
          recordId: 'e1',
          deviceId: DEVICE_ID,
          timestamp: Date.now(),
          classNames: ['person'],
          zones: [],
          trackId: 'trk-1',
          bbox: { x: 0.1, y: 0.1, w: 0.1, h: 0.3 },
        },
        { matched: true },
      ).failedCondition
    // Not in memory yet: the alarm may go off.
    expect(failedCondition()).toBeUndefined()

    const deps: unknown = Reflect.get(center, 'deps')
    if (typeof deps !== 'object' || deps === null) throw new Error('no deps')
    const warm: unknown = Reflect.get(deps, 'warmAlarmZoneState')
    if (typeof warm !== 'function') throw new Error('warmAlarmZoneState is not wired')
    await Reflect.apply(warm, deps, [[DEVICE_ID]])
    expect(failedCondition()).toBe('alarmZones')
  }, 20_000)
})
