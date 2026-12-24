import {
  type CapCaller,
  type GeoAddress,
  type GeocoderReverseResult,
  type IScopedLogger,
  type PersonalDeviceGetMovementInput,
  type PersonalDeviceListStaysInput,
  type PersonalDeviceListStaysResult,
  type PersonalDeviceMovement,
  type Place,
  type Stay,
} from '@dominevo/types'
import { positionPastCut } from '../../../auth/scope-access.js'
import { personalDeviceError } from '../personal-device-errors.js'
import { placeIdsAt, type StayWindow } from './stay-clustering.js'
import { rowsFrom, trailFrom } from './stay-owner-cut.js'
import { type ReadStay, readStays, type StayReading } from './stay-reader.js'
import type { SavedStay, SavedStayReader } from './stay-store.js'
import type { ReadCoordinate } from './stay-trail.js'

/** The most points one coordinate read asks of the history (its own ceiling). */
export const STAY_HISTORY_MAX_POINTS: number = 5000

/** How long the address pass of one call may take; stays not reached are `pending`. */
export const STAY_ADDRESS_DEADLINE_MS: number = 15_000

/** How far back the movement of a device is judged. */
export const MOVEMENT_LOOKBACK_MS: number = 24 * 60 * 60 * 1000

export interface StayPorts {
  readonly logger: IScopedLogger
  now(): number
  /** The owner device-manager holds; null = no such device. */
  ownerOf(deviceId: number): Promise<string | null>
  /** When the device last passed to another owner; null = never. Read after `ownerOf`. */
  ownerSinceOf(deviceId: number): Promise<number | null>
  readonly readCoordinate: ReadCoordinate
  /** The saved stays (D1250); one that throws is logged and the trail alone answers. */
  readonly saved: SavedStayReader
  /** Every place; throws when it cannot answer. */
  places(): Promise<readonly Place[]>
  /** The address of a position; never throws for a lookup that did not answer (`failed`). */
  reverse(
    deviceId: number,
    lat: number,
    lon: number,
    locale: string,
  ): Promise<GeocoderReverseResult>
}

interface Called {
  readonly caller: CapCaller
}

/** How much of the past of a device a caller may read. */
interface PastView {
  /** An administrator: every row, a former owner's included. */
  readonly whole: boolean
  /** Nothing older than this; null = the owner never changed, or an administrator asks. */
  readonly cutMs: number | null
}

/** The saved rows did not answer; told apart from a history that did not. */
class SavedRowsError extends Error {}

/** The rows, with every failure named as theirs. */
function named(rows: SavedStayReader): SavedStayReader {
  const guard = async <T>(read: Promise<T>): Promise<T> => {
    try {
      return await read
    } catch (cause: unknown) {
      throw new SavedRowsError(cause instanceof Error ? cause.message : String(cause), { cause })
    }
  }
  return {
    first: (deviceId, fromMs) => guard(rows.first(deviceId, fromMs)),
    last: (deviceId) => guard(rows.last(deviceId)),
    overlapping: (deviceId, sinceMs, untilMs) =>
      guard(rows.overlapping(deviceId, sinceMs, untilMs)),
  }
}

const NO_ROWS: SavedStayReader = {
  first: async () => null,
  last: async () => null,
  overlapping: async () => [],
}

/** `it-IT` and `it` are one language. */
const languageOf = (locale: string): string => locale.toLowerCase().split(/[-_]/)[0] ?? ''

/** The saved address of a stay, when it has one. */
function savedAddress(saved: SavedStay | null): GeoAddress | null {
  return saved?.body.addressState === 'found' ? (saved.body.address ?? null) : null
}

/** The answer the row alone gives, without asking the geocoder; null = ask. */
function finalAnswer(saved: SavedStay | null, locale: string): GeocoderReverseResult | null {
  if (saved?.body.addressState === 'none') return { state: 'none' }
  const address = savedAddress(saved)
  const same = languageOf(saved?.body.addressLanguage ?? '') === languageOf(locale)
  return address !== null && same ? { state: 'found', address } : null
}

/**
 * `listStays` and `getMovement` of `personal-device-app`: the saved stays with the
 * address they had, and the trail of the device history for what is not saved: the stay that is
 * open, and the time before the first saved one ({@link readStays}). An address that is not saved,
 * or is asked in another language, comes from the `geocoder`; the places from `places`. Both methods read the same computation, so the "Moving, from X" phrase and the
 * stay list cannot disagree.
 */
export class StayService {
  constructor(
    private readonly ports: StayPorts,
    private readonly addressDeadlineMs: number = STAY_ADDRESS_DEADLINE_MS,
  ) {}

  async listStays(
    input: PersonalDeviceListStaysInput & Called,
  ): Promise<PersonalDeviceListStaysResult> {
    const view = await this.gate(input.deviceId, input.caller)
    const { stays, truncated } = await this.compute(
      input.deviceId,
      view,
      input.sinceMs,
      input.untilMs,
    )
    return { stays: await this.decorate(input.deviceId, stays, input.locale), truncated }
  }

  async getMovement(
    input: PersonalDeviceGetMovementInput & Called,
  ): Promise<PersonalDeviceMovement> {
    const view = await this.gate(input.deviceId, input.caller)
    const now = this.ports.now()
    const { stays, lastFix } = await this.compute(
      input.deviceId,
      view,
      now - MOVEMENT_LOOKBACK_MS,
      now,
    )
    if (lastFix === null) return { state: 'unknown' }
    // Not always the last of the list: a stay moved from another record can begin after it.
    const open = stays.find(({ stay }) => stay.endMs === null)
    if (open !== undefined) {
      const [stay] = await this.decorate(input.deviceId, [open], input.locale)
      return stay === undefined ? { state: 'unknown' } : { state: 'at-stay', stay }
    }
    const left = stays.reduce<ReadStay | null>(
      (newest, read) => ((read.stay.endMs ?? 0) >= (newest?.stay.endMs ?? 0) ? read : newest),
      null,
    )
    if (left === null) return { state: 'moving', fromStay: null, sinceMs: null }
    const [fromStay] = await this.decorate(input.deviceId, [left], input.locale)
    return {
      state: 'moving',
      fromStay: fromStay ?? null,
      sinceMs: left.stay.endMs,
    }
  }

  /** Refuses who may not read the device, and says how much of its past the others may. */
  private async gate(deviceId: number, caller: CapCaller): Promise<PastView> {
    const owner = await this.ports.ownerOf(deviceId)
    if (owner === null) throw personalDeviceError('not-found', deviceId)
    if (!caller.isAdmin && owner !== caller.userId) throw personalDeviceError('not-owner', deviceId)
    if (caller.isAdmin) return { whole: true, cutMs: null }
    return {
      whole: false,
      cutMs: positionPastCut(caller, await this.ports.ownerSinceOf(deviceId)),
    }
  }

  private async compute(
    deviceId: number,
    view: PastView,
    askedMs: number,
    untilMs: number,
  ): Promise<StayReading> {
    const sinceMs = Math.max(askedMs, view.cutMs ?? askedMs)
    if (untilMs <= sinceMs) return { stays: [], lastFix: null, truncated: false }
    const window = { sinceMs, untilMs, nowMs: this.ports.now() }
    const reading = await this.read(deviceId, view, window)
    if (reading.truncated) {
      this.ports.logger.warn(
        'personal device stays: the history cut the trail to its newest points',
        { tags: { deviceId }, meta: { sinceMs, untilMs } },
      )
    }
    return reading
  }

  /** With the saved rows, or without them when any read of them fails: the trail alone still tells the stays. */
  private async read(deviceId: number, view: PastView, window: StayWindow): Promise<StayReading> {
    const { readCoordinate, saved } = this.ports
    const trail = view.cutMs === null ? readCoordinate : trailFrom(readCoordinate, view.cutMs)
    const rows = view.whole ? saved : rowsFrom(saved, view.cutMs)
    try {
      return await readStays(trail, named(rows), deviceId, window)
    } catch (err: unknown) {
      if (!(err instanceof SavedRowsError)) throw err
      this.ports.logger.warn('personal device stays: the saved stays did not answer', {
        tags: { deviceId },
        meta: { error: err.message },
      })
      return readStays(trail, NO_ROWS, deviceId, window)
    }
  }

  /** The places as they are now; when they do not answer, a saved stay keeps the ones it had. */
  private async placesOf(
    deviceId: number,
    stays: readonly ReadStay[],
  ): Promise<(read: ReadStay) => string[]> {
    try {
      const places = await this.ports.places()
      return ({ stay }) => placeIdsAt(places, stay.lat, stay.lon)
    } catch (err: unknown) {
      if (stays.some(({ saved }) => (saved?.body.placeIds ?? null) === null)) throw err
      this.ports.logger.warn(
        'personal device stays: the places did not answer, the saved ones stand',
        {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      )
      return ({ saved }) => saved?.body.placeIds ?? []
    }
  }

  private async decorate(
    deviceId: number,
    stays: readonly ReadStay[],
    locale: string,
  ): Promise<Stay[]> {
    if (stays.length === 0) return []
    const placeIds = await this.placesOf(deviceId, stays)
    const decorated: Stay[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const expired = new Promise<'expired'>((resolve) => {
      timer = setTimeout(() => {
        over = true
        resolve('expired')
      }, this.addressDeadlineMs)
    })
    let pending = 0
    try {
      for (const read of stays) {
        const { stay, saved } = read
        const known = finalAnswer(saved, locale)
        // Past the deadline no lookup is issued: a flood would trip the geocoder's busy cap.
        const reply =
          known ??
          (over
            ? 'expired'
            : await Promise.race([
                this.ports.reverse(deviceId, stay.lat, stay.lon, locale),
                expired,
              ]))
        const state = reply === 'expired' ? 'pending' : reply.state
        // The saved address in the hub's language is better than none in the reader's.
        const address =
          reply !== 'expired' && reply.state === 'found' ? reply.address : savedAddress(saved)
        if (state === 'pending' && address === null) pending += 1
        if (state === 'failed') {
          this.ports.logger.warn('personal device stay address lookup failed', {
            tags: { deviceId },
            meta: { startMs: stay.startMs },
          })
        }
        decorated.push({
          ...stay,
          placeIds: placeIds(read),
          addressState: address === null ? state : 'found',
          ...(address === null ? {} : { address }),
        })
      }
    } finally {
      clearTimeout(timer)
    }
    if (pending > 0) {
      this.ports.logger.info('personal device stay addresses still pending after the deadline', {
        tags: { deviceId },
        meta: { pending, of: stays.length },
      })
    }
    return decorated
  }
}
