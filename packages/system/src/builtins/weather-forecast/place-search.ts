/**
 * Finding a place by name, for adding it. The chosen source is asked when it can search, otherwise
 * the built-in one: a name is not a forecast, so nothing is mixed. Searches are counted per person
 * and in total, an answer is remembered for a day, and no line logs what was typed.
 */
import {
  type IScopedLogger,
  type WeatherPlaceSearchAnswer,
  type WeatherPlaceSearchInput,
  WeatherSourceSearchResultSchema,
} from '@dominevo/types'
import { RequestWindow } from './request-window.js'
import type { DirectorySource, SourceDirectory } from './source-directory.js'

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS
export const PLACE_SEARCHES_PER_DAY = 500
export const PLACE_SEARCHES_PER_PERSON_HOUR = 60
const REMEMBERED_LIMIT = 200
/** After "slow down" with no time named. */
const HOLD_MS = 60_000

export interface PlaceSearchDeps {
  readonly directory: SourceDirectory
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface Remembered {
  readonly atMs: number
  readonly answer: WeatherPlaceSearchAnswer
}

export class PlaceSearch {
  private readonly total: RequestWindow
  private readonly perPerson = new Map<string, RequestWindow>()
  private readonly remembered = new Map<string, Remembered>()
  private holdUntilMs = 0

  constructor(private readonly deps: PlaceSearchDeps) {
    this.total = new RequestWindow(DAY_MS, deps.now)
  }

  async search(userId: string, input: WeatherPlaceSearchInput): Promise<WeatherPlaceSearchAnswer> {
    const source = await this.sourceOf()
    if (source === null) return { state: 'failed', reason: 'source-missing' }
    const key = JSON.stringify([source.id, input.query.toLowerCase(), input.locale, input.limit])
    const known = this.remembered.get(key)
    if (known !== undefined && this.deps.now() - known.atMs < DAY_MS) return known.answer
    if (this.deps.now() < this.holdUntilMs || !this.take(userId)) return { state: 'busy' }

    const answer = await this.ask(source, input)
    if (answer.state === 'ok') this.remember(key, answer)
    return answer
  }

  private async sourceOf(): Promise<DirectorySource | null> {
    const { directory } = this.deps
    for (const id of new Set([await directory.selectedId(), directory.defaultSourceId])) {
      const found = await directory.find(id)
      if (
        found.state === 'found' &&
        found.source.info.findsPlaces &&
        found.source.info.blocked === null
      ) {
        return found.source
      }
    }
    return null
  }

  private async ask(
    source: DirectorySource,
    input: WeatherPlaceSearchInput,
  ): Promise<WeatherPlaceSearchAnswer> {
    let raw: unknown
    try {
      raw = await source.provider.searchPlaces?.(input)
    } catch {
      // The error text can quote what was typed.
      this.deps.logger.warn('weather forecast: place search failed', {
        meta: { sourceId: source.id, reason: 'unreachable' },
      })
      return { state: 'failed', reason: 'unreachable' }
    }
    const parsed = WeatherSourceSearchResultSchema.safeParse(raw)
    if (parsed.success && parsed.data.ok) {
      return { state: 'ok', places: parsed.data.places, credit: parsed.data.credit }
    }
    const refusal = parsed.success && !parsed.data.ok ? parsed.data : null
    const reason = refusal?.reason ?? 'bad-answer'
    if (reason === 'rate-limited') {
      const waitMs = Math.min(DAY_MS, Math.max(HOLD_MS, refusal?.retryAfterMs ?? 0))
      this.holdUntilMs = this.deps.now() + waitMs
    }
    this.deps.logger.warn('weather forecast: place search failed', {
      meta: { sourceId: source.id, reason },
    })
    return { state: 'failed', reason }
  }

  private take(userId: string): boolean {
    for (const [id, window] of this.perPerson) if (window.count() === 0) this.perPerson.delete(id)
    const own = this.perPerson.get(userId) ?? new RequestWindow(HOUR_MS, this.deps.now)
    this.perPerson.set(userId, own)
    if (this.total.count() >= PLACE_SEARCHES_PER_DAY) return false
    return own.take(PLACE_SEARCHES_PER_PERSON_HOUR) && this.total.take(PLACE_SEARCHES_PER_DAY)
  }

  private remember(key: string, answer: WeatherPlaceSearchAnswer): void {
    const oldest = this.remembered.keys().next()
    if (this.remembered.size >= REMEMBERED_LIMIT && oldest.done !== true) {
      this.remembered.delete(oldest.value)
    }
    this.remembered.set(key, { atMs: this.deps.now(), answer })
  }
}
