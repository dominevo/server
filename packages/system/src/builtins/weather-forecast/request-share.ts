/**
 * Who may spend the requests a source allows per day (D1285). Two things decide it:
 * - the INTERVAL shares the day: the house and people each have a part, and a place waits its turn;
 * - the LIMIT is the source's total, less a few requests only the home may take. A place nobody read
 *   before has no turn to wait for, so it also leaves the house what the house has not spent yet, and
 *   one person starts only so many of them.
 * A part that shrinks because places come or go therefore slows the next requests and never refuses
 * them for what was spent before. In memory: a restart starts the counts again.
 */
import { WEATHER_HOUSE_PLACES_MAX, WEATHER_PLACES_TOTAL } from '@dominevo/types'
import type { PlaceOwner } from './places-store.js'
import { RequestWindow } from './request-window.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export const WEATHER_REFRESH_MS: number = 30 * MINUTE_MS
/** The home and every place the house may have. */
export const HOUSE_POSITIONS_MAX: number = WEATHER_HOUSE_PLACES_MAX + 1
/** What one person may read in a day of places the hub holds no forecast for. */
export const NEW_PLACES_PER_PERSON_DAY = 20

/** On a full hub a place is asked for this often where the source allows it: under the 6 hours a
 * forecast is believed. */
const FULL_INTERVAL_MS = 5 * HOUR_MS
const HOUSE_FULL_REQUESTS = Math.ceil((HOUSE_POSITIONS_MAX * DAY_MS) / FULL_INTERVAL_MS)
const PEOPLE_FULL_REQUESTS = Math.ceil((WEATHER_PLACES_TOTAL * DAY_MS) / FULL_INTERVAL_MS)
/** Kept for the home alone, with a margin: at the full interval it needs 5 a day. */
const HOME_RESERVE = 10
/** A very small allowance keeps no more than this for it. */
const HOME_LARGEST_PART = 1 / 16
/** The most a source with a small allowance gives to the house: people keep a part too. */
const HOUSE_LARGEST_PART = 5 / 8

/**
 * How far apart two requests for one place are, so that `places` places read all day spend no more
 * than `requests`: `places x 24 h / requests`, never under 30 minutes.
 */
export function refreshIntervalMs(places: number, requests: number): number {
  if (requests <= 0) return DAY_MS
  return Math.max(WEATHER_REFRESH_MS, Math.ceil((places * DAY_MS) / requests))
}

/** The requests of a day only the home may take. */
export function homeReserve(requestsPerDay: number): number {
  return Math.min(HOME_RESERVE, Math.floor(requestsPerDay * HOME_LARGEST_PART))
}

/** The part of a day's requests the home and the places of the house are paced by. */
export function houseRequests(housePositions: number, requestsPerDay: number): number {
  const everyHalfHour = (housePositions * DAY_MS) / WEATHER_REFRESH_MS
  const floor = Math.min(HOUSE_FULL_REQUESTS, Math.ceil(requestsPerDay * HOUSE_LARGEST_PART))
  return Math.min(everyHalfHour, Math.max(floor, requestsPerDay - PEOPLE_FULL_REQUESTS))
}

/** On whose behalf a place is read. */
export type PlaceReader = PlaceOwner | 'home'

export interface RefreshIntervals {
  readonly home: number
  readonly house: number
  readonly people: number
}

export type Refusal = 'person' | 'source'

type Readers = Map<string, number>

interface SourceUse {
  readonly house: RequestWindow
  readonly people: RequestWindow
  /** When each place was last served, by whom it was asked for. */
  readonly houseReaders: Readers
  readonly peopleReaders: Readers
}

export class RequestShare {
  private readonly uses = new Map<string, SourceUse>()
  private readonly newPlaces = new Map<string, RequestWindow>()

  constructor(
    private readonly deps: {
      readonly now: () => number
      /** The home and the places of the house. */
      readonly housePositions: () => Promise<number>
    },
  ) {}

  requestsLast24h(sourceId: string): number {
    const use = this.useOf(sourceId)
    return use.house.count() + use.people.count()
  }

  async intervals(sourceId: string, requestsPerDay: number): Promise<RefreshIntervals> {
    const positions = await this.housePositions()
    const house = houseRequests(positions, requestsPerDay)
    const reserve = homeReserve(requestsPerDay)
    const places = this.useOf(sourceId).peopleReaders.size
    const houseMs = refreshIntervalMs(positions, house)
    // Down to its reserve, the home makes it last the day.
    const tight = requestsPerDay - this.requestsLast24h(sourceId) < reserve
    return {
      home: tight ? Math.max(houseMs, FULL_INTERVAL_MS) : houseMs,
      house: houseMs,
      people: refreshIntervalMs(places, requestsPerDay - house - reserve),
    }
  }

  /** Takes one request, or says whose limit refused it. `isNew`: the hub holds nothing for the place. */
  async take(
    sourceId: string,
    requestsPerDay: number,
    reader: PlaceReader,
    isNew: boolean,
  ): Promise<Refusal | null> {
    const housePart = houseRequests(await this.housePositions(), requestsPerDay)
    const { house, people } = this.useOf(sourceId)
    if (reader === 'home') return house.take(requestsPerDay - people.count()) ? null : 'source'
    const shared = requestsPerDay - homeReserve(requestsPerDay)
    if (reader === 'house') return house.take(shared - people.count()) ? null : 'source'
    if (!isNew) return people.take(shared - house.count()) ? null : 'source'

    const own = this.newPlacesOf(reader.userId)
    if (own.count() >= NEW_PLACES_PER_PERSON_DAY) return 'person'
    if (!people.take(shared - Math.max(house.count(), housePart))) return 'source'
    own.take(NEW_PLACES_PER_PERSON_DAY)
    return null
  }

  noteServed(sourceId: string, rowId: string, reader: PlaceReader): void {
    const { houseReaders, peopleReaders } = this.useOf(sourceId)
    const readers = typeof reader === 'string' ? houseReaders : peopleReaders
    readers.set(rowId, this.deps.now())
  }

  /** The rows nobody read for a day; they no longer count. */
  takeUnread(sourceId: string): readonly string[] {
    const { houseReaders, peopleReaders } = this.useOf(sourceId)
    const from = this.deps.now() - DAY_MS
    const gone = [houseReaders, peopleReaders].flatMap((readers) => {
      const old = [...readers].filter(([, at]) => at <= from).map(([rowId]) => rowId)
      for (const rowId of old) readers.delete(rowId)
      return old
    })
    return gone.filter((rowId) => !houseReaders.has(rowId) && !peopleReaders.has(rowId))
  }

  forgetRow(rowId: string): void {
    for (const use of this.uses.values()) {
      use.houseReaders.delete(rowId)
      use.peopleReaders.delete(rowId)
    }
  }

  forgetReaders(sourceId: string): void {
    const use = this.useOf(sourceId)
    use.houseReaders.clear()
    use.peopleReaders.clear()
  }

  sourceIds(): readonly string[] {
    return [...this.uses.keys()]
  }

  private async housePositions(): Promise<number> {
    try {
      return Math.min(HOUSE_POSITIONS_MAX, await this.deps.housePositions())
    } catch {
      // Not known now: the part of a full house is kept for it.
      return HOUSE_POSITIONS_MAX
    }
  }

  private newPlacesOf(userId: string): RequestWindow {
    for (const [id, window] of this.newPlaces) if (window.count() === 0) this.newPlaces.delete(id)
    const own = this.newPlaces.get(userId) ?? new RequestWindow(DAY_MS, this.deps.now)
    this.newPlaces.set(userId, own)
    return own
  }

  private useOf(sourceId: string): SourceUse {
    const known = this.uses.get(sourceId)
    if (known !== undefined) return known
    const created: SourceUse = {
      house: new RequestWindow(DAY_MS, this.deps.now),
      people: new RequestWindow(DAY_MS, this.deps.now),
      houseReaders: new Map(),
      peopleReaders: new Map(),
    }
    this.uses.set(sourceId, created)
    return created
  }
}
