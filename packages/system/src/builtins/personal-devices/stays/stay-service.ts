import {
  type CapCaller,
  type GeocoderReverseResult,
  type IScopedLogger,
  type PersonalDeviceListStaysInput,
  type PersonalDeviceMovement,
  type PersonalDeviceRef,
  type Place,
  type Stay,
} from '@dominevo/types'
import { personalDeviceError } from '../personal-device-errors.js'
import {
  type CoordinatePoint,
  clusterStays,
  distanceM,
  fixesFromSeries,
  type RawStay,
  type TrailFix,
} from './stay-clustering.js'

/** The history key of each coordinate of the position series (`cap:<cap>.<field>`). */
export const STAY_LATITUDE_KEY: string = 'cap:location.latitude'
export const STAY_LONGITUDE_KEY: string = 'cap:location.longitude'

/** The most points one coordinate read asks of the history (its own ceiling). */
export const STAY_HISTORY_MAX_POINTS: number = 5000

/** How far back the movement of a device is judged. */
export const MOVEMENT_LOOKBACK_MS: number = 24 * 60 * 60 * 1000

/** One coordinate series over a window, as the history answered it. */
export interface CoordinateRead {
  /** The value held into the window (the last point before it); null = none. */
  readonly held: number | null
  readonly points: readonly CoordinatePoint[]
  /** The history cut the answer to its newest points. */
  readonly truncated: boolean
}

export interface StayPorts {
  readonly logger: IScopedLogger
  now(): number
  /** The owner device-manager holds; null = no such device. */
  ownerOf(deviceId: number): Promise<string | null>
  /** One coordinate of the position series over a window; throws when the history cannot answer. */
  readCoordinate(
    deviceId: number,
    key: string,
    fromMs: number,
    toMs: number,
  ): Promise<CoordinateRead>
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

/** Placement is the circle of the place: the stay's centre is inside it. */
export function placeIdsAt(places: readonly Place[], lat: number, lon: number): string[] {
  return places
    .filter((place) => distanceM(place.latitude, place.longitude, lat, lon) <= place.radiusM)
    .map((place) => place.id)
}

/**
 * `listStays` and `getMovement` of `personal-device-app`: the trail comes from the device
 * history, the stays from {@link clusterStays}, the addresses from the `geocoder` and the places
 * from `places`. Both methods read the same computation, so the "Moving, from X" phrase and the
 * stay list cannot disagree.
 */
export class StayService {
  constructor(private readonly ports: StayPorts) {}

  async listStays(input: PersonalDeviceListStaysInput & Called): Promise<Stay[]> {
    await this.gate(input.deviceId, input.caller)
    const { stays } = await this.compute(input.deviceId, input.sinceMs, input.untilMs)
    return this.decorate(input.deviceId, stays, input.locale)
  }

  async getMovement(input: PersonalDeviceRef & Called): Promise<PersonalDeviceMovement> {
    await this.gate(input.deviceId, input.caller)
    const now = this.ports.now()
    const { stays, last } = await this.compute(input.deviceId, now - MOVEMENT_LOOKBACK_MS, now)
    if (last === null) return { state: 'unknown' }
    const latest = stays[stays.length - 1]
    if (latest !== undefined && latest.endMs === null) {
      const [stay] = await this.decorate(input.deviceId, [latest], 'en')
      return stay === undefined ? { state: 'unknown' } : { state: 'at-stay', stay }
    }
    const left = [...stays].reverse().find((stay) => stay.endMs !== null)
    if (left === undefined) return { state: 'moving', fromStay: null, sinceMs: null }
    const [fromStay] = await this.decorate(input.deviceId, [left], 'en')
    return {
      state: 'moving',
      fromStay: fromStay ?? null,
      sinceMs: left.endMs,
    }
  }

  private async gate(deviceId: number, caller: CapCaller): Promise<void> {
    const owner = await this.ports.ownerOf(deviceId)
    if (owner === null) throw personalDeviceError('not-found', deviceId)
    if (!caller.isAdmin && owner !== caller.userId) throw personalDeviceError('not-owner', deviceId)
  }

  private async compute(
    deviceId: number,
    sinceMs: number,
    untilMs: number,
  ): Promise<{ readonly stays: RawStay[]; readonly last: TrailFix | null }> {
    const [lat, lon] = await Promise.all([
      this.ports.readCoordinate(deviceId, STAY_LATITUDE_KEY, sinceMs, untilMs),
      this.ports.readCoordinate(deviceId, STAY_LONGITUDE_KEY, sinceMs, untilMs),
    ])
    if (lat.truncated || lon.truncated) {
      this.ports.logger.warn(
        'personal device stays: the history cut the trail to its newest points',
        {
          tags: { deviceId },
          meta: { sinceMs, untilMs },
        },
      )
    }
    const fixes = fixesFromSeries(lat.points, lon.points, lat.held, lon.held)
    const held: TrailFix | null =
      lat.held === null || lon.held === null
        ? null
        : { atMs: sinceMs, lat: lat.held, lon: lon.held, accuracyM: null }
    const stays = clusterStays(fixes, held, { sinceMs, untilMs, nowMs: this.ports.now() })
    const last = fixes[fixes.length - 1] ?? held
    return { stays, last }
  }

  private async decorate(
    deviceId: number,
    stays: readonly RawStay[],
    locale: string,
  ): Promise<Stay[]> {
    if (stays.length === 0) return []
    const places = await this.ports.places()
    const decorated: Stay[] = []
    for (const stay of stays) {
      const reply = await this.ports.reverse(deviceId, stay.lat, stay.lon, locale)
      if (reply.state === 'failed') {
        this.ports.logger.warn('personal device stay address lookup failed', {
          tags: { deviceId },
          meta: { startMs: stay.startMs },
        })
      }
      decorated.push({
        ...stay,
        placeIds: placeIdsAt(places, stay.lat, stay.lon),
        addressState: reply.state,
        ...(reply.state === 'found' ? { address: reply.address } : {}),
      })
    }
    return decorated
  }
}
