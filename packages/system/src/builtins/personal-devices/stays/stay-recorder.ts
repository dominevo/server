import type { GeocoderReverseResult, IScopedLogger, Place } from '@dominevo/types'
import {
  clusterStays,
  distanceM,
  placeIdsAt,
  type RawStay,
  STAY_MIN_RADIUS_M,
} from './stay-clustering.js'
import type { SavedStayBody } from './stay-record-kinds.js'
import type { NewStay, SavedStay, StayMove, StayStore } from './stay-store.js'
import { type ReadCoordinate, readTail, readTrail } from './stay-trail.js'

/**
 * How long after a report the run waits. The history holds new points in memory and writes them
 * every ten seconds, and it answers from what is written: a run started at once would miss the
 * very trail that asked for it.
 */
export const STAY_RUN_DELAY_MS: number = 20_000
/** The pass that asks for every address still missing, the ones that did not answer included. */
export const STAY_ADDRESS_PASS_MS: number = 60 * 60 * 1000
/** How long a saved stay waits for its address before the hub stops asking. */
export const STAY_ADDRESS_GIVE_UP_MS: number = 7 * 24 * 60 * 60 * 1000
/** What the first run of a device looks back on. */
export const STAY_FIRST_RUN_MS: number = 7 * 24 * 60 * 60 * 1000
/** A geocoder that fails this often in a row is down: the rest waits for the next pass. */
const FAILURES_BEFORE_PAUSE = 3

export interface StayRecorderPorts {
  readonly logger: IScopedLogger
  now(): number
  readonly store: StayStore
  readonly readCoordinate: ReadCoordinate
  /** Every place; throws when it cannot answer. */
  places(): Promise<readonly Place[]>
  /** The address of a position; `failed` for a lookup that did not answer. */
  reverse(
    deviceId: number,
    lat: number,
    lon: number,
    locale: string,
  ): Promise<GeocoderReverseResult>
  /** The hub's language; throws when it is not known. */
  language(): Promise<string>
  /** The personal devices the hub has now. */
  devices(): readonly number[]
  /** Runs `run` once after `ms`; returns the cancel. */
  schedule(ms: number, run: () => void): () => void
}

interface Pending {
  readonly cancel: () => void
  again: boolean
}

type ClosedStay = RawStay & { readonly endMs: number }

const isClosed = (stay: RawStay): stay is ClosedStay => stay.endMs !== null

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Saves every closed stay of the personal devices with its address (D1250), off the path of the
 * report that brought the trail. A run computes again from the start of the last saved stay, so a
 * stay that a later fix prolongs stays one row and a batch sent twice adds nothing. A history that
 * did not answer, or not in full, replaces nothing.
 */
export class StayRecorder {
  private readonly pending = new Map<number, Pending>()
  /** Work on the rows of one device, one step after the other. */
  private readonly lanes = new Map<number, Promise<unknown>>()
  private readonly addressing = new Set<number>()
  /** Devices the next pass computes again: their last run may have missed a trail. */
  private readonly unsettled = new Set<number>()
  private readonly gone = new Set<number>()
  /**
   * Duplicates whose rows went to the survivor: no run writes theirs again, until they report. Lost
   * at a restart; the store then joins what was saved twice when the merge is completed.
   */
  private readonly movedAway = new Set<number>()
  private firstPass = true
  private disposed = false

  constructor(private readonly ports: StayRecorderPorts) {}

  /** The history took the trail of a report. Returns at once; a report during a run asks for one more. */
  trailRecorded(deviceId: number): void {
    if (this.disposed || this.gone.has(deviceId)) return
    this.movedAway.delete(deviceId)
    this.unsettled.add(deviceId)
    const waiting = this.pending.get(deviceId)
    if (waiting !== undefined) {
      waiting.again = true
      return
    }
    this.scheduleRun(deviceId)
  }

  /**
   * One run: the closed stays, then the addresses never asked for. One that did not answer waits
   * for the hourly pass: a phone reports every few minutes, and would ask for it each time. Never
   * throws.
   */
  async run(deviceId: number): Promise<void> {
    await this.saveInLane(deviceId)
    await this.findAddresses(deviceId, ({ body }) => body.addressState === 'waiting')
  }

  /**
   * The hourly pass: every address still missing, and the devices whose last run may have
   * missed a trail (the history failed, or was slow to write). The first one takes every device,
   * for the runs a restart cut short.
   */
  async pass(): Promise<void> {
    const devices = new Set([...this.unsettled, ...(this.firstPass ? this.ports.devices() : [])])
    this.firstPass = false
    this.unsettled.clear()
    for (const deviceId of devices) {
      if (this.disposed) return
      await this.saveInLane(deviceId)
    }
    let open: readonly SavedStay[]
    try {
      open = await this.ports.store.open()
    } catch (error: unknown) {
      this.ports.logger.warn('personal device stays: the saved stays did not answer', {
        meta: { error: errorText(error) },
      })
      return
    }
    for (const deviceId of new Set(open.map((stay) => stay.deviceId))) {
      if (this.disposed) return
      await this.findAddresses(deviceId, () => true)
    }
  }

  /** The device is gone: no run writes for it any more, and its rows go. */
  async removeDevice(deviceId: number): Promise<number> {
    this.gone.add(deviceId)
    this.forgetWork(deviceId)
    return this.lane(deviceId, () => this.ports.store.removeDevice(deviceId))
  }

  /**
   * The rows of a duplicate record go to the survivor. Its trail goes with it, so the closed stays
   * not saved yet are saved first; when that cannot be done it throws, and nothing is moved.
   * `formerUntilMs`: until when the duplicate had another owner; null = always this one.
   */
  moveTo(
    fromDeviceId: number,
    toDeviceId: number,
    dryRun: boolean,
    formerUntilMs: number | null,
  ): Promise<StayMove> {
    const [first, second] =
      fromDeviceId < toDeviceId ? [fromDeviceId, toDeviceId] : [toDeviceId, fromDeviceId]
    return this.lane(first, () =>
      this.lane(second, async () => {
        if (dryRun) return this.ports.store.moveTo(fromDeviceId, toDeviceId, true, formerUntilMs)
        if (this.disposed) throw new Error('the stay recorder is stopped')
        if (!(await this.saveStays(fromDeviceId))) {
          throw new Error('the history cut the trail of the duplicate: its stays are not saved')
        }
        const move = await this.ports.store.moveTo(fromDeviceId, toDeviceId, false, formerUntilMs)
        this.movedAway.add(fromDeviceId)
        this.forgetWork(fromDeviceId)
        return move
      }),
    )
  }

  private forgetWork(deviceId: number): void {
    this.pending.get(deviceId)?.cancel()
    this.pending.delete(deviceId)
    this.unsettled.delete(deviceId)
  }

  dispose(): void {
    this.disposed = true
    for (const { cancel } of this.pending.values()) cancel()
    this.pending.clear()
  }

  private scheduleRun(deviceId: number): void {
    const cancel = this.ports.schedule(STAY_RUN_DELAY_MS, () => void this.runPending(deviceId))
    this.pending.set(deviceId, { cancel, again: false })
  }

  private async runPending(deviceId: number): Promise<void> {
    await this.run(deviceId)
    const again = this.pending.get(deviceId)?.again === true
    this.pending.delete(deviceId)
    if (again && !this.disposed && !this.gone.has(deviceId)) this.scheduleRun(deviceId)
  }

  private lane<T>(deviceId: number, work: () => Promise<T>): Promise<T> {
    const before = this.lanes.get(deviceId) ?? Promise.resolve()
    const mine = before.then(work, work)
    const settled = mine.then(
      () => undefined,
      () => undefined,
    )
    this.lanes.set(deviceId, settled)
    void settled.then(() => {
      if (this.lanes.get(deviceId) === settled) this.lanes.delete(deviceId)
    })
    return mine
  }

  private async saveInLane(deviceId: number): Promise<void> {
    try {
      await this.lane(deviceId, () => this.saveStays(deviceId))
    } catch (error: unknown) {
      this.unsettled.add(deviceId)
      this.ports.logger.warn('personal device stays not saved: tried again at the next pass', {
        tags: { deviceId },
        meta: { error: errorText(error) },
      })
    }
  }

  /** Saves the closed stays; false when the history cut the trail and nothing was replaced. */
  private async saveStays(deviceId: number): Promise<boolean> {
    if (this.disposed || this.gone.has(deviceId) || this.movedAway.has(deviceId)) return true
    const now = this.ports.now()
    const last = await this.ports.store.last(deviceId)
    const { stays, replacesLast, truncated } = await this.compute(deviceId, last, now)
    if (truncated) {
      this.unsettled.add(deviceId)
      this.ports.logger.warn(
        'personal device stays not saved: the history cut the trail, nothing was replaced',
        { tags: { deviceId }, meta: { fromMs: last?.startMs ?? now - STAY_FIRST_RUN_MS } },
      )
      return false
    }
    const closed = stays.filter(isClosed)
    const replaced = replacesLast ? last : null
    // A last stay that turned out to go on keeps its row until it closes: the readers show the
    // stay that is open instead, and the next run still knows where to start.
    const goesOn = stays.some((stay) => stay.endMs === null && stay.startMs === replaced?.startMs)
    const remove =
      replaced === null || goesOn || closed.some((stay) => stay.startMs === replaced.startMs)
        ? []
        : [replaced.id]
    const fresh = closed.filter(
      (stay) => replaced === null || stay.startMs !== replaced.startMs || !sameRow(stay, replaced),
    )
    if (fresh.length === 0 && remove.length === 0) return true
    const places = await this.placesOrNull(deviceId)
    const put = fresh.map(
      (stay): NewStay => ({
        startMs: stay.startMs,
        body: bodyOf(stay, places, now, stay.startMs === replaced?.startMs ? replaced : null),
      }),
    )
    if (this.gone.has(deviceId)) return true
    await this.ports.store.rewrite(deviceId, remove, put)
    this.ports.logger.info('personal device stays saved', {
      tags: { deviceId },
      meta: { saved: put.length, removed: remove.length },
    })
    return true
  }

  private async compute(
    deviceId: number,
    last: SavedStay | null,
    now: number,
  ): Promise<{
    readonly stays: readonly RawStay[]
    readonly replacesLast: boolean
    readonly truncated: boolean
  }> {
    if (last !== null) return readTail(this.ports.readCoordinate, last, now, now)
    const sinceMs = now - STAY_FIRST_RUN_MS
    const trail = await readTrail(this.ports.readCoordinate, deviceId, sinceMs, now)
    const stays = clusterStays(trail.fixes, trail.held, { sinceMs, untilMs: now, nowMs: now })
    return { stays, replacesLast: false, truncated: trail.truncated }
  }

  private async placesOrNull(deviceId: number): Promise<readonly Place[] | null> {
    try {
      return await this.ports.places()
    } catch (error: unknown) {
      this.ports.logger.warn('personal device stays saved without their places', {
        tags: { deviceId },
        meta: { error: errorText(error) },
      })
      return null
    }
  }

  /** The missing addresses `asks` picks for one device, one lookup at a time. Never throws. */
  private async findAddresses(deviceId: number, asks: (stay: SavedStay) => boolean): Promise<void> {
    if (this.addressing.has(deviceId)) return
    this.addressing.add(deviceId)
    try {
      const open = (await this.ports.store.open()).filter((stay) => stay.deviceId === deviceId)
      if (open.length === 0) return
      const waiting = (await this.closeExpired(deviceId, open)).filter(asks)
      if (waiting.length > 0) await this.lookUp(deviceId, waiting, await this.ports.language())
    } catch (error: unknown) {
      this.ports.logger.warn('personal device stay addresses not saved: tried again later', {
        tags: { deviceId },
        meta: { error: errorText(error) },
      })
    } finally {
      this.addressing.delete(deviceId)
    }
  }

  /** The rows past the bound stop being asked for, and that is said once. Returns the others. */
  private async closeExpired(
    deviceId: number,
    open: readonly SavedStay[],
  ): Promise<readonly SavedStay[]> {
    const now = this.ports.now()
    const isExpired = (stay: SavedStay): boolean =>
      now - stay.body.savedAt > STAY_ADDRESS_GIVE_UP_MS
    const expired = open.filter(isExpired)
    for (const stay of expired) await this.ports.store.setAddress(stay, { addressWork: 'done' })
    if (expired.length > 0) {
      this.ports.logger.warn('personal device stays left without an address: asked for 7 days', {
        tags: { deviceId },
        meta: { stays: expired.length },
      })
    }
    return open.filter((stay) => !isExpired(stay))
  }

  private async lookUp(
    deviceId: number,
    waiting: readonly SavedStay[],
    language: string,
  ): Promise<void> {
    // The least asked first: one position that always fails must not hold the others back.
    const queue = [...waiting].sort(
      (a, b) => a.body.attempts - b.body.attempts || a.startMs - b.startMs,
    )
    let failures = 0
    for (const stay of queue) {
      if (this.disposed || this.gone.has(deviceId) || failures >= FAILURES_BEFORE_PAUSE) return
      const { lat, lon, attempts } = stay.body
      const reply = await this.ports.reverse(deviceId, lat, lon, language)
      failures = reply.state === 'failed' ? failures + 1 : 0
      const final = reply.state === 'found' || reply.state === 'none'
      try {
        await this.ports.store.setAddress(stay, {
          addressState: reply.state,
          addressWork: final ? 'done' : 'open',
          attempts: attempts + 1,
          ...(reply.state === 'found' ? { address: reply.address, addressLanguage: language } : {}),
        })
      } catch (error: unknown) {
        // The row was rewritten, moved or removed while the geocoder answered: a row that is
        // still there is still open, and the next pass asks for it (the answer is cached).
        this.ports.logger.debug('personal device stay changed during its address lookup', {
          tags: { deviceId },
          meta: { error: errorText(error) },
        })
      }
      // The operator turned the lookups off: every other answer would be the same.
      if (reply.state === 'off') return
    }
  }
}

function sameRow(stay: ClosedStay, row: SavedStay): boolean {
  return (
    stay.endMs === row.body.endMs &&
    stay.lat === row.body.lat &&
    stay.lon === row.body.lon &&
    stay.fixCount === row.body.fixCount
  )
}

/** The row of a stay; the address of the row it replaces is kept when it is the same place. */
function bodyOf(
  stay: ClosedStay,
  places: readonly Place[] | null,
  now: number,
  replaced: SavedStay | null,
): SavedStayBody {
  const measured = {
    endMs: stay.endMs,
    lat: stay.lat,
    lon: stay.lon,
    fixCount: stay.fixCount,
    startClipped: stay.startsBeforeWindow,
    origin: 'own' as const,
    placeIds: places === null ? null : placeIdsAt(places, stay.lat, stay.lon),
  }
  if (
    replaced !== null &&
    distanceM(stay.lat, stay.lon, replaced.body.lat, replaced.body.lon) <= STAY_MIN_RADIUS_M
  ) {
    return {
      ...replaced.body,
      ...measured,
      placeIds: measured.placeIds ?? replaced.body.placeIds,
    }
  }
  return {
    ...measured,
    addressState: 'waiting',
    addressWork: 'open',
    attempts: 0,
    savedAt: now,
  }
}
