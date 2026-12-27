/**
 * The places people saved, and those of the house. One row per person, keyed by the person the
 * ROUTER named, so nothing a client sends can reach somebody else's list; one row for the house. A
 * row that cannot be read throws: read as empty, the next save would erase it (D49).
 */
import {
  isUsableTimeZone,
  type RecordKindHandle,
  WEATHER_COORDINATE_DECIMALS,
  WEATHER_HOUSE_PLACES_MAX,
  WEATHER_PLACES_PER_PERSON,
  WEATHER_PLACES_TOTAL,
  type WeatherAddPlaceInput,
  type WeatherPlaceRefusal,
} from '@dominevo/types'
import type { StoredWeatherPlace, WeatherPlacesBody } from './record-kinds.js'

export type PlaceChange =
  | { readonly ok: true; readonly place: StoredWeatherPlace }
  | { readonly ok: false; readonly reason: WeatherPlaceRefusal }

const NO_PLACES: WeatherPlacesBody = { places: [], removed: [] }
const PEOPLE_PAGE = 1_000
const HOUSE_ROW_ID = 'house'
/** Per list. An older one answers as a place nobody knows. */
const REMOVED_REMEMBERED = 200

/** A coordinate as it is kept, keyed and sent: about 1 km. `-0` is `0`, so one spot has one key. */
export function roundCoordinate(value: number): number {
  return Number(value.toFixed(WEATHER_COORDINATE_DECIMALS)) + 0
}

/** Whose list: a person's, by the id the router stamped, or the one of the house. */
export type PlaceOwner = { readonly userId: string } | 'house'

export type PlaceLookup =
  | {
      readonly state: 'found'
      readonly owner: 'house' | 'mine'
      readonly place: StoredWeatherPlace
    }
  | { readonly state: 'removed' }
  | { readonly state: 'unknown' }

export interface WeatherPlacesRows {
  readonly people: RecordKindHandle<WeatherPlacesBody>
  readonly house: RecordKindHandle<WeatherPlacesBody>
}

export class WeatherPlacesStore {
  /** Writes one at a time: two adds at once would both pass a limit only one of them fits in. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly rows: WeatherPlacesRows,
    private readonly newId: () => string,
    private readonly now: () => number,
  ) {}

  async list(owner: PlaceOwner): Promise<readonly StoredWeatherPlace[]> {
    return (await this.bodyOf(owner)).places
  }

  /** The places of a list, and the ids of the removed ones. */
  async listWithRemoved(owner: PlaceOwner): Promise<WeatherPlacesBody> {
    return this.bodyOf(owner)
  }

  /**
   * A place this person sees: their own or one of the house. Another person's is `unknown`, and
   * for nobody (`null`) every person's is.
   */
  async find(userId: string | null, placeId: string): Promise<PlaceLookup> {
    const [own, house] = await Promise.all([
      userId === null ? NO_PLACES : this.bodyOf({ userId }),
      this.bodyOf('house'),
    ])
    for (const [owner, body] of [
      ['mine', own],
      ['house', house],
    ] as const) {
      const place = body.places.find((p) => p.id === placeId)
      if (place !== undefined) return { state: 'found', owner, place }
    }
    const removed = own.removed.includes(placeId) || house.removed.includes(placeId)
    return { state: removed ? 'removed' : 'unknown' }
  }

  add(owner: PlaceOwner, input: WeatherAddPlaceInput): Promise<PlaceChange> {
    return this.exclusive(async () => {
      if (!isUsableTimeZone(input.timeZone)) return { ok: false, reason: 'invalid-time-zone' }
      const latitude = roundCoordinate(input.latitude)
      const longitude = roundCoordinate(input.longitude)
      const body = await this.bodyOf(owner)
      if (body.places.some((p) => p.latitude === latitude && p.longitude === longitude)) {
        return { ok: false, reason: 'duplicate' }
      }
      const full = await this.limitReached(owner, body.places.length)
      if (full !== null) return { ok: false, reason: full }
      const place: StoredWeatherPlace = {
        id: this.newId(),
        name: input.name,
        region: input.region,
        country: input.country,
        latitude,
        longitude,
        timeZone: input.timeZone,
        addedAtMs: this.now(),
      }
      await this.save(owner, { ...body, places: [...body.places, place] })
      return { ok: true, place }
    })
  }

  rename(owner: PlaceOwner, placeId: string, name: string): Promise<PlaceChange> {
    return this.exclusive(async () => {
      const body = await this.bodyOf(owner)
      const current = body.places.find((p) => p.id === placeId)
      if (current === undefined) return { ok: false, reason: 'not-found' }
      const place: StoredWeatherPlace = { ...current, name }
      const places = body.places.map((p) => (p.id === placeId ? place : p))
      await this.save(owner, { ...body, places })
      return { ok: true, place }
    })
  }

  /** The place that was removed; `null` when the list has no such place. */
  remove(owner: PlaceOwner, placeId: string): Promise<StoredWeatherPlace | null> {
    return this.exclusive(async () => {
      const body = await this.bodyOf(owner)
      const place = body.places.find((p) => p.id === placeId)
      if (place === undefined) return null
      const places = body.places.filter((p) => p.id !== placeId)
      const removed = [...body.removed, placeId].slice(-REMOVED_REMEMBERED)
      await this.save(owner, { places, removed })
      return place
    })
  }

  /** The person is gone: their whole row goes. The places it held. */
  removePerson(userId: string): Promise<readonly StoredWeatherPlace[]> {
    return this.exclusive(async () => {
      const { places } = await this.bodyOf({ userId })
      await this.rows.people.delete(userId)
      return places
    })
  }

  /** Every place on the hub, whoever owns it. For the hub itself, never for an answer. */
  async all(): Promise<readonly StoredWeatherPlace[]> {
    const [house, people] = await Promise.all([this.list('house'), this.ofPeople()])
    return [...house, ...people]
  }

  /** The places of every person. For the hub itself, never for an answer. */
  async ofPeople(): Promise<readonly StoredWeatherPlace[]> {
    return (await this.peoplePage()).flatMap((body) => body.places)
  }

  private async bodyOf(owner: PlaceOwner): Promise<WeatherPlacesBody> {
    const { rows, id } = this.rowOf(owner)
    return (await rows.get(id))?.data ?? NO_PLACES
  }

  private async save(owner: PlaceOwner, data: WeatherPlacesBody): Promise<void> {
    const { rows, id } = this.rowOf(owner)
    await rows.put({ id, data })
  }

  /** The house has a kind of its own, so no user id can ever name its row. */
  private rowOf(owner: PlaceOwner): { rows: RecordKindHandle<WeatherPlacesBody>; id: string } {
    return owner === 'house'
      ? { rows: this.rows.house, id: HOUSE_ROW_ID }
      : { rows: this.rows.people, id: owner.userId }
  }

  private async limitReached(owner: PlaceOwner, held: number): Promise<WeatherPlaceRefusal | null> {
    if (owner === 'house') return held >= WEATHER_HOUSE_PLACES_MAX ? 'house-limit' : null
    if (held >= WEATHER_PLACES_PER_PERSON) return 'person-limit'
    const total = (await this.peoplePage()).reduce((sum, body) => sum + body.places.length, 0)
    return total >= WEATHER_PLACES_TOTAL ? 'hub-limit' : null
  }

  private async peoplePage(): Promise<readonly WeatherPlacesBody[]> {
    const page = await this.rows.people.query({ limit: PEOPLE_PAGE })
    return page.records.map((row) => row.data)
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.tail.then(run, run)
    this.tail = next.catch(() => undefined)
    return next
  }
}
