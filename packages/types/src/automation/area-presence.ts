/**
 * "Off again when the area is empty" (planning#1710): while a device is held on by an "on for"
 * step, whether somebody is still in the area of the picture that started it.
 *
 * The answer comes from the camera's own count per area (the `zone-analytics` snapshot), read
 * again and again while a hold runs, never from an event that did not come. Three answers:
 *
 *  - occupied: something of a wanted class is in one of the areas. The wait starts again;
 *  - empty: every area was read and holds none. The wait runs, and when it is over the hold ends;
 *  - unknown: the read failed, the camera is offline, the snapshot is older than what started the
 *    hold, or it names none of the areas any more. Unknown is not empty: the wait stands still.
 *
 * After its provider restarted, a camera answers with a count rebuilt from the parked objects alone,
 * until it reads a frame: a zero there says nothing about who walks by. The answer does not say
 * which of the two it is, so a zero that looks rebuilt is unknown until a count made from a frame
 * was seen, and a failed read starts that over.
 *
 * Unknown does not last for ever either. After {@link AREA_UNREAD_LIMIT_MS} with nothing known the
 * hold ends: a camera that stopped working must not leave a light on. A snapshot that says
 * "occupied" and is never written again counts as nothing known: the camera stopped looking. Over
 * all of this stands the hold's own deadline (the device's run limit, at most a day).
 *
 * The wait itself ({@link HoldWatch}) does not know what an area is: it is given things to read
 * and a reading of each. `source-ends.ts` gives it the two-state reading that started a hold.
 */
import type { CameraOccupancySnapshot } from '../capabilities/zone-analytics.cap.js'
import type { DetectionSubject } from './detection-subject.js'
import { detectionClassMatches } from './detection-trigger.js'
import type { OnForTimers } from './on-for.js'
import type { DetectionLeaf } from './when.js'

/** How often the areas are read while a hold waits on them. */
export const AREA_POLL_MS = 5_000
/** How long a hold goes on with nothing known about its areas. A longer wait is waited in full. */
export const AREA_UNREAD_LIMIT_MS = 30 * 60_000
/** How much older than the trigger a snapshot may be: two nodes do not share one clock. */
export const AREA_CLOCK_SLACK_MS = 60_000

/** The areas of one camera a hold waits on, and the classes that count there. */
export interface WatchedArea {
  readonly deviceId: number
  readonly zones: readonly string[]
  readonly classes: readonly string[]
}

export type AreaReading =
  | { readonly kind: 'occupied' | 'empty'; readonly ts: number; readonly mayBeRebuilt: boolean }
  | { readonly kind: 'unknown' }

const UNKNOWN: AreaReading = { kind: 'unknown' }

function classOf(subject: DetectionSubject): string {
  return subject.macro === 'other' ? subject.className : subject.macro
}

/** The areas a detection leaf is limited to, one entry per camera; none when it has no area. */
export function areasOfLeaf(leaf: DetectionLeaf, deviceIds = leaf.deviceIds): WatchedArea[] {
  const { zones, subjects } = leaf
  if (zones === undefined) return []
  return deviceIds.map((deviceId) => ({ deviceId, zones, classes: subjects.map(classOf) }))
}

type AreaSnapshot = Pick<CameraOccupancySnapshot, 'ts' | 'zones' | 'frame' | 'stationaryObjects'>

/**
 * Whether a snapshot may be the one built from the parked objects alone: nothing in it moves, and
 * it is exactly as old as the last look at one of them. A frame that confirmed a parked object and
 * saw nothing else looks the same.
 */
function mayBeRebuilt({ ts, frame, stationaryObjects = [] }: AreaSnapshot): boolean {
  return (
    stationaryObjects.length > 0 &&
    frame.transientObjects === 0 &&
    stationaryObjects.every((o) => o.lastConfirmedAt <= ts) &&
    stationaryObjects.some((o) => o.lastConfirmedAt === ts)
  )
}

/** What a snapshot says about an area. An area the camera no longer has is left out; none left is unknown. */
export function areaReadingOf(
  area: WatchedArea,
  snapshot: AreaSnapshot | null | undefined,
): AreaReading {
  if (snapshot === null || snapshot === undefined) return UNKNOWN
  const zones = snapshot.zones.filter((zone) => area.zones.includes(zone.zoneId))
  if (zones.length === 0) return UNKNOWN
  const occupied = zones.some(({ byClass }) =>
    Object.entries(byClass).some(
      ([name, count]) => count > 0 && area.classes.some((c) => detectionClassMatches(c, name)),
    ),
  )
  return {
    kind: occupied ? 'occupied' : 'empty',
    ts: snapshot.ts,
    mayBeRebuilt: mayBeRebuilt(snapshot),
  }
}

/** Why a hold ended: its areas were empty for the wait, or nothing was known for too long. */
export type AreaEnd = 'empty' | 'unknown'

export interface AreaPresenceDeps<H, W = WatchedArea> {
  readonly timers: OnForTimers<H>
  /** The area now. A failed read, and a camera that is offline, answer `unknown`. */
  readonly read: (area: W) => Promise<AreaReading>
  /** Is the device still held? A hold that ended another way is forgotten here. */
  readonly held: (deviceId: number) => boolean
  readonly end: (deviceId: number, why: AreaEnd) => void
}

/** What the wait is built from: the readings, and how two of them are told to be the same thing. */
export interface HoldWatchDeps<H, W> extends AreaPresenceDeps<H, W> {
  readonly keyOf: (watched: W) => string
}

interface AreaState<W> {
  readonly area: W
  /** When this area last started the hold: an older "empty" says nothing about it. */
  readonly since: number
  lastTs: number | null
  /** A count made from a frame was seen since the last failed read: a zero can be believed. */
  live: boolean
}

interface Entry<W> {
  readonly areas: readonly AreaState<W>[]
  readonly waitMs: number
  /** How long the areas have been known to be empty, and the last look that said so. */
  emptyMs: number
  emptyAt: number | null
  /** The last time something was known about the areas. */
  knownAt: number
}

function areaKeyOf({ deviceId, zones, classes }: WatchedArea): string {
  return JSON.stringify([deviceId, zones, classes])
}

/** The wait of the holds that end when what started them is over, whatever that is. */
export class HoldWatch<H, W> {
  /** By the device that is held on. */
  private readonly entries = new Map<number, Entry<W>>()
  private handle: H | undefined
  private disposed = false

  constructor(private readonly deps: HoldWatchDeps<H, W>) {}

  /** Everything a hold waits on now. */
  protected watched(): readonly W[] {
    return [...this.entries.values()].flatMap((entry) => entry.areas.map(({ area }) => area))
  }

  /** Read now, not at the next turn: something reported a change, or a wait was just taken up. */
  lookNow(): void {
    if (this.disposed || this.entries.size === 0) return
    this.disarm()
    void this.look().finally(() => this.arm())
  }

  watching(deviceId: number): boolean {
    return this.entries.has(deviceId)
  }

  /**
   * The hold of `deviceId` waits on these areas too, and its wait starts again. No area: something
   * else started it again, and it goes on waiting on the ones it has.
   */
  watch(deviceId: number, areas: readonly W[], waitMs: number): void {
    if (this.disposed) return
    const now = this.deps.timers.now()
    const { keyOf } = this.deps
    const added = areas.map(
      (area): AreaState<W> => ({ area, since: now, lastTs: null, live: false }),
    )
    const names = new Set(added.map(({ area }) => keyOf(area)))
    const kept = (this.entries.get(deviceId)?.areas ?? []).filter((a) => !names.has(keyOf(a.area)))
    this.entries.set(deviceId, {
      areas: [...kept, ...added],
      waitMs,
      emptyMs: 0,
      emptyAt: null,
      knownAt: now,
    })
    this.arm()
  }

  dispose(): void {
    this.disposed = true
    this.disarm()
    this.entries.clear()
  }

  private disarm(): void {
    if (this.handle !== undefined) this.deps.timers.clear(this.handle)
    this.handle = undefined
  }

  /** The next look: sooner when a wait ends before the usual one. */
  private arm(): void {
    this.disarm()
    if (this.disposed || this.entries.size === 0) return
    const left = [...this.entries.values()].map((e) =>
      e.emptyAt === null ? AREA_POLL_MS : Math.max(1, e.waitMs - e.emptyMs),
    )
    this.handle = this.deps.timers.set(
      () => {
        this.handle = undefined
        void this.look().finally(() => this.arm())
      },
      Math.min(AREA_POLL_MS, ...left),
    )
  }

  private async look(): Promise<void> {
    await Promise.all([...this.entries].map(([deviceId, entry]) => this.judge(deviceId, entry)))
  }

  private async judge(deviceId: number, entry: Entry<W>): Promise<void> {
    if (!this.deps.held(deviceId)) {
      this.entries.delete(deviceId)
      return
    }
    const readings = await Promise.all(entry.areas.map((state) => this.readState(state)))
    // something started the hold again, or ended it, while the areas were being read
    if (this.disposed || this.entries.get(deviceId) !== entry) return
    const now = this.deps.timers.now()
    if (readings.includes('occupied') || readings.includes('occupied-stale')) {
      entry.emptyMs = 0
      entry.emptyAt = null
      if (readings.includes('occupied')) entry.knownAt = now
    } else if (readings.includes('unknown')) {
      entry.emptyAt = null
    } else {
      if (entry.emptyAt !== null) entry.emptyMs += now - entry.emptyAt
      entry.emptyAt = now
      entry.knownAt = now
    }
    const empty = entry.emptyAt !== null && entry.emptyMs >= entry.waitMs
    const unread = now - entry.knownAt >= Math.max(AREA_UNREAD_LIMIT_MS, entry.waitMs)
    if (!empty && !unread) return
    this.entries.delete(deviceId)
    this.deps.end(deviceId, empty ? 'empty' : 'unknown')
  }

  /** `occupied-stale`: the same snapshot as at the last look still says somebody is there. */
  private async readState(
    state: AreaState<W>,
  ): Promise<'occupied' | 'occupied-stale' | 'empty' | 'unknown'> {
    const reading = await this.deps.read(state.area).catch(() => UNKNOWN)
    if (reading.kind === 'unknown') {
      // the provider may be restarting: what it says next may be rebuilt
      state.lastTs = null
      state.live = false
      return 'unknown'
    }
    const written = reading.ts !== state.lastTs
    // a rebuilt count is never written again: one that moves on is made from frames
    const movedOn = state.lastTs !== null && reading.ts > state.lastTs
    state.live = state.live || !reading.mayBeRebuilt || movedOn
    state.lastTs = reading.ts
    if (reading.kind === 'occupied') return written ? 'occupied' : 'occupied-stale'
    return !state.live || reading.ts < state.since - AREA_CLOCK_SLACK_MS ? 'unknown' : 'empty'
  }
}

/** The holds that end when the area of a camera that started them is empty. */
export class AreaPresence<H> extends HoldWatch<H, WatchedArea> {
  constructor(deps: AreaPresenceDeps<H>) {
    super({ ...deps, keyOf: areaKeyOf })
  }
}
