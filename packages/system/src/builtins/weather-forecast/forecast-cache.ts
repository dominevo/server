/**
 * The one place a forecast is fetched and kept (planning#1660, D1285).
 *
 * A place is asked for only when somebody reads it and its last answer is due: 30 minutes old, past
 * the source's own expiry, and far enough apart that all the places read today fit in the requests
 * the source allows per day. Readers of one place share one request. A failed refresh keeps the last
 * forecast and says why and when; a failing source is asked again after a growing pause. A row belongs
 * to ONE source: after another one is chosen, the old rows are never served in its name.
 *
 * No log line names a position, a place or a key: a source, a reason and counts only.
 */
import { createHash } from 'node:crypto'
import {
  type IScopedLogger,
  type RecordKindHandle,
  type WeatherFailureReason,
  type WeatherPosition,
  type WeatherRefreshFailure,
  type WeatherSourceForecastResult,
  WeatherSourceForecastResultSchema,
} from '@dominevo/types'
import { roundCoordinate } from './places-store.js'
import type { WeatherForecastRowBody } from './record-kinds.js'
import { RequestWindow } from './request-window.js'
import type { DirectorySource, SourceDirectory } from './source-directory.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export const WEATHER_REFRESH_MS: number = 30 * MINUTE_MS
/** A source that names an expiry further away than this is not believed. */
export const WEATHER_MAX_EXPIRY_MS: number = 6 * HOUR_MS
/** The first pause after a failure; it doubles up to the longest. */
export const WEATHER_BACKOFF_FIRST_MS: number = 5 * MINUTE_MS
export const WEATHER_BACKOFF_MAX_MS: number = HOUR_MS
/** The longest a source's own "wait" is honoured before the hub looks again. */
const RETRY_AFTER_MAX_MS = DAY_MS
/** Longer than a source's own request timeout, so its typed reason arrives first. */
const SOURCE_CALL_TIMEOUT_MS = 20_000

export interface ForecastRead {
  readonly row: WeatherForecastRowBody | null
  /** Set when a refresh was due and did not produce a forecast. */
  readonly failure: WeatherRefreshFailure | null
}

export interface SourceHealth {
  readonly lastFetchedAtMs: number | null
  readonly lastFailure: WeatherRefreshFailure | null
  readonly requestsLast24h: number
}

interface Pause {
  readonly failures: number
  readonly untilMs: number
  readonly failure: WeatherRefreshFailure
}

export interface ForecastCacheDeps {
  readonly directory: SourceDirectory
  readonly rows: RecordKindHandle<WeatherForecastRowBody>
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** A digest, so a row id quoted in an error text never spells a position. */
function rowIdOf(sourceId: string, position: WeatherPosition): string {
  const spot = `${sourceId}|${String(position.latitude)}|${String(position.longitude)}|${position.timeZone}`
  return createHash('sha256').update(spot).digest('hex').slice(0, 40)
}

/**
 * How far apart two requests for one place are, so that `places` places read all day spend no more
 * than `requestsPerDay`: `places x 24 h / requestsPerDay`, never under 30 minutes.
 */
export function refreshIntervalMs(places: number, requestsPerDay: number): number {
  return Math.max(WEATHER_REFRESH_MS, Math.ceil((places * DAY_MS) / requestsPerDay))
}

async function callSource(
  source: DirectorySource,
  position: WeatherPosition,
): Promise<WeatherSourceForecastResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<WeatherSourceForecastResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), SOURCE_CALL_TIMEOUT_MS)
  })
  try {
    const answer = await Promise.race([
      source.provider.getForecast({ sourceId: source.info.id, position }),
      late,
    ])
    const parsed = WeatherSourceForecastResultSchema.safeParse(answer)
    return parsed.success ? parsed.data : { ok: false, reason: 'bad-answer' }
  } catch {
    // A source answers a failure; one that throws did not reach its addon. The text may quote the
    // input, so it is not kept.
    return { ok: false, reason: 'unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

export class ForecastCache {
  private readonly memory = new Map<string, WeatherForecastRowBody>()
  private readonly inFlight = new Map<string, Promise<ForecastRead>>()
  /** Paused scopes: a source id, or one row id when only that position fails. */
  private readonly pauses = new Map<string, Pause>()
  private readonly windows = new Map<string, RequestWindow>()
  /** Per source, when each place was last read: what shares the source's daily requests. */
  private readonly readers = new Map<string, Map<string, number>>()
  private readonly lastFetched = new Map<string, number>()
  private readonly lastFailure = new Map<string, WeatherRefreshFailure>()

  constructor(private readonly deps: ForecastCacheDeps) {}

  /** The forecast of a position from the chosen source, refreshed first when it is due. */
  async read(asked: WeatherPosition): Promise<ForecastRead> {
    const position: WeatherPosition = {
      latitude: roundCoordinate(asked.latitude),
      longitude: roundCoordinate(asked.longitude),
      timeZone: asked.timeZone,
    }
    const sourceId = await this.deps.directory.selectedId()
    const rowId = rowIdOf(sourceId, position)
    this.noteReader(sourceId, rowId)
    const joined = this.inFlight.get(rowId)
    if (joined !== undefined) return joined
    const started = this.readOrRefresh(sourceId, rowId, position).finally(() => {
      this.inFlight.delete(rowId)
    })
    this.inFlight.set(rowId, started)
    return started
  }

  health(sourceId: string): SourceHealth {
    return {
      lastFetchedAtMs: this.lastFetched.get(sourceId) ?? null,
      lastFailure: this.lastFailure.get(sourceId) ?? null,
      requestsLast24h: this.windowOf(sourceId).count(),
    }
  }

  intervalOf(sourceId: string, requestsPerDay: number): number {
    return refreshIntervalMs(this.placesReadToday(sourceId), requestsPerDay)
  }

  /** An administrator chose this source: try it at once, whatever it did before. */
  forgetPause(sourceId: string): void {
    this.pauses.delete(sourceId)
  }

  private async readOrRefresh(
    sourceId: string,
    rowId: string,
    position: WeatherPosition,
  ): Promise<ForecastRead> {
    const row = await this.rowOf(rowId)
    const now = this.deps.now()
    if (row !== null && now < this.earliestRefresh(row, WEATHER_REFRESH_MS)) {
      return { row, failure: null }
    }
    const paused = this.activePause(sourceId, now) ?? this.activePause(rowId, now)
    if (paused !== null) return { row, failure: paused.failure }

    const lookup = await this.deps.directory.find(sourceId)
    if (lookup.state !== 'found') {
      return {
        row,
        failure: this.noteFailure(
          sourceId,
          lookup.state === 'missing' ? 'source-missing' : 'unreachable',
        ),
      }
    }
    const { source } = lookup
    const interval = this.intervalOf(sourceId, source.info.requestsPerDay)
    if (row !== null && now < this.earliestRefresh(row, interval)) return { row, failure: null }
    if (source.info.blocked !== null) {
      return { row, failure: this.noteFailure(sourceId, 'not-usable') }
    }
    if (!this.windowOf(sourceId).take(source.info.requestsPerDay)) {
      return { row, failure: this.noteFailure(sourceId, 'request-limit') }
    }

    const answer = await callSource(source, position)
    if (!answer.ok) {
      const failure = this.noteFailure(sourceId, answer.reason)
      // A bad answer may be about this position alone; everything else is the source.
      this.pause(answer.reason === 'bad-answer' ? rowId : sourceId, failure, answer.retryAfterMs)
      return { row, failure }
    }
    this.pauses.delete(sourceId)
    this.pauses.delete(rowId)
    this.lastFailure.delete(sourceId)
    const fetchedAtMs = this.deps.now()
    this.lastFetched.set(sourceId, fetchedAtMs)
    const fresh: WeatherForecastRowBody = {
      sourceId,
      sourceName: source.info.name,
      credit: source.info.credit,
      fetchedAtMs,
      expiresAtMs: answer.expiresAtMs,
      forecast: answer.forecast,
    }
    await this.keep(rowId, fresh)
    return { row: fresh, failure: null }
  }

  private earliestRefresh(row: WeatherForecastRowBody, intervalMs: number): number {
    const expiry = Math.min(row.expiresAtMs ?? 0, row.fetchedAtMs + WEATHER_MAX_EXPIRY_MS)
    return Math.max(row.fetchedAtMs + intervalMs, expiry)
  }

  private async rowOf(rowId: string): Promise<WeatherForecastRowBody | null> {
    const held = this.memory.get(rowId)
    if (held !== undefined) return held
    try {
      const stored = await this.deps.rows.get(rowId)
      if (stored === null) return null
      this.memory.set(rowId, stored.data)
      return stored.data
    } catch {
      // Costs one request, never a wrong answer.
      this.deps.logger.warn('weather forecast: a kept forecast could not be read')
      return null
    }
  }

  private async keep(rowId: string, row: WeatherForecastRowBody): Promise<void> {
    this.memory.set(rowId, row)
    try {
      await this.deps.rows.put({ id: rowId, data: row })
    } catch {
      // The answer is good; only keeping it over a restart failed.
      this.deps.logger.warn('weather forecast: a forecast could not be kept on disk', {
        meta: { sourceId: row.sourceId },
      })
    }
  }

  private windowOf(sourceId: string): RequestWindow {
    const known = this.windows.get(sourceId)
    if (known !== undefined) return known
    const created = new RequestWindow(DAY_MS, this.deps.now)
    this.windows.set(sourceId, created)
    return created
  }

  private noteReader(sourceId: string, rowId: string): void {
    const readers = this.readers.get(sourceId) ?? new Map<string, number>()
    readers.set(rowId, this.deps.now())
    this.readers.set(sourceId, readers)
  }

  /** The places read in the last day; one nobody reads any more leaves memory here. */
  private placesReadToday(sourceId: string): number {
    const readers = this.readers.get(sourceId)
    if (readers === undefined) return 0
    const from = this.deps.now() - DAY_MS
    for (const [rowId, at] of readers) {
      if (at > from) continue
      readers.delete(rowId)
      this.memory.delete(rowId)
      this.pauses.delete(rowId)
    }
    return readers.size
  }

  private activePause(scope: string, now: number): Pause | null {
    const pause = this.pauses.get(scope)
    return pause !== undefined && now < pause.untilMs ? pause : null
  }

  private pause(scope: string, failure: WeatherRefreshFailure, retryAfterMs = 0): void {
    const failures = (this.pauses.get(scope)?.failures ?? 0) + 1
    const own = Math.min(WEATHER_BACKOFF_MAX_MS, WEATHER_BACKOFF_FIRST_MS * 2 ** (failures - 1))
    const waitMs = Math.max(own, Math.min(retryAfterMs, RETRY_AFTER_MAX_MS))
    this.pauses.set(scope, { failures, untilMs: failure.atMs + waitMs, failure })
  }

  private noteFailure(sourceId: string, reason: WeatherFailureReason): WeatherRefreshFailure {
    const failure: WeatherRefreshFailure = { reason, atMs: this.deps.now() }
    // One line when the reason changes: every read of a broken source ends here.
    if (this.lastFailure.get(sourceId)?.reason !== reason) {
      this.deps.logger.warn('weather forecast: refresh failed, the last forecast is kept', {
        meta: { sourceId, reason, requestsLast24h: this.windowOf(sourceId).count() },
      })
    }
    this.lastFailure.set(sourceId, failure)
    return failure
  }
}
