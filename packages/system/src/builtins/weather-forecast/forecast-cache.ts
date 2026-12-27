/**
 * The one place a forecast is fetched and kept (planning#1660, D1285).
 *
 * A place is asked for only when somebody reads it and its last answer is due: 30 minutes old, past
 * the source's own expiry, and at its turn in the requests of the day (`request-share.ts`). Readers
 * of one place share one request. A failed refresh keeps the last forecast and says why and when; a
 * source that fails or does not answer is asked again after a growing pause. A row belongs to ONE
 * source: after another one is chosen, the old rows leave memory and are never served in its name.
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
import { waitAtMost } from '../services/source-patience.js'
import { roundCoordinate } from './places-store.js'
import type { WeatherForecastRowBody } from './record-kinds.js'
import {
  type PlaceReader,
  type RefreshIntervals,
  RequestShare,
  WEATHER_REFRESH_MS,
} from './request-share.js'
import type { DirectorySource, SourceDirectory } from './source-directory.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** A source that names an expiry further away than this is not believed. */
export const WEATHER_MAX_EXPIRY_MS: number = 6 * HOUR_MS
/** The first pause after a failure; it doubles up to the longest. */
export const WEATHER_BACKOFF_FIRST_MS: number = 5 * MINUTE_MS
export const WEATHER_BACKOFF_MAX_MS: number = HOUR_MS
/** The longest a source's own "wait" is honoured before the hub looks again. */
const RETRY_AFTER_MAX_MS = DAY_MS
/** At most one line in this time about people at their own limit. */
const PERSON_LIMIT_LINE_MS = HOUR_MS
/** Longer than a source's own request timeout, so its typed reason arrives first. */
const SOURCE_CALL_TIMEOUT_MS = 20_000

export interface ForecastRead {
  readonly row: WeatherForecastRowBody | null
  /** Set when a refresh was due and did not produce a forecast. */
  readonly failure: WeatherRefreshFailure | null
  /** Set when the row is due and nothing failed: until when the place waits for its turn. */
  readonly waitsUntilMs: number | null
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
  /** How many positions the home and the places of the house are. */
  readonly housePositions: () => Promise<number>
  /** A new forecast of this spot is kept. */
  readonly refreshed?: (spot: string) => void
}

/** The position as it is asked for and kept. */
function roundedPosition(asked: WeatherPosition): WeatherPosition {
  return {
    latitude: roundCoordinate(asked.latitude),
    longitude: roundCoordinate(asked.longitude),
    timeZone: asked.timeZone,
  }
}

/** Digests, so an id quoted in an error text never spells a position. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 40)
}

/** The same for every place whose forecast is the same one. */
export function spotOf(asked: WeatherPosition): string {
  const { latitude, longitude, timeZone } = roundedPosition(asked)
  return digestOf(`${String(latitude)}|${String(longitude)}|${timeZone}`)
}

function rowIdOf(sourceId: string, spot: string): string {
  return digestOf(`${sourceId}|${spot}`)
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

/** One place, as the steps of a read name it. */
interface Asked {
  readonly sourceId: string
  readonly spot: string
  readonly rowId: string
  readonly position: WeatherPosition
  /** On whose behalf: the home, the places of the house, or one person. */
  readonly reader: PlaceReader
}

export class ForecastCache {
  private readonly memory = new Map<string, WeatherForecastRowBody>()
  private readonly inFlight = new Map<string, Promise<ForecastRead>>()
  /** Paused scopes: a source id, or one row id when only that position fails. */
  private readonly pauses = new Map<string, Pause>()
  private readonly share: RequestShare
  private readonly lastFetched = new Map<string, number>()
  private readonly lastFailure = new Map<string, WeatherRefreshFailure>()
  /** The source chosen since the hub started; `null` until somebody chooses one. */
  private chosen: string | null = null
  private personLimitToldMs = Number.NEGATIVE_INFINITY

  constructor(private readonly deps: ForecastCacheDeps) {
    this.share = new RequestShare({ now: deps.now, housePositions: deps.housePositions })
  }

  /** The forecast of a position from the chosen source, refreshed first when it is due. */
  async read(where: WeatherPosition, reader: PlaceReader): Promise<ForecastRead> {
    const spot = spotOf(where)
    const sourceId = await this.deps.directory.selectedId()
    const rowId = rowIdOf(sourceId, spot)
    let joined = this.inFlight.get(rowId)
    while (joined !== undefined) {
      const answer = await joined
      // The limit that refused somebody else, or the turn they wait for, is not this reader's.
      if (answer.failure?.reason !== 'request-limit' && answer.waitsUntilMs === null) {
        if (answer.row !== null) this.share.noteServed(sourceId, rowId, reader)
        return answer
      }
      joined = this.inFlight.get(rowId)
    }
    const asked: Asked = { sourceId, spot, rowId, position: roundedPosition(where), reader }
    const started = this.readOrRefresh(asked)
      .then((answer) => {
        if (answer.row !== null) this.share.noteServed(sourceId, rowId, reader)
        return answer
      })
      .finally(() => {
        this.inFlight.delete(rowId)
      })
    this.inFlight.set(rowId, started)
    return started
  }

  /**
   * The same, for a reader who waits at most `patienceMs`: then what is held is served, and the
   * refresh goes on behind it. `null`: nothing is held either, and nobody knows why yet.
   */
  async readWithin(
    where: WeatherPosition,
    reader: PlaceReader,
    patienceMs: number,
  ): Promise<ForecastRead | null> {
    const wanted = this.read(where, reader)
    const answer = await waitAtMost(patienceMs, () => wanted)
    if (answer.status === 'ok') return answer.value
    if (answer.status === 'failed') throw new Error('the forecast could not be read')
    const row = await this.rowOf(rowIdOf(await this.deps.directory.selectedId(), spotOf(where)))
    return row === null ? null : { row, failure: null, waitsUntilMs: null }
  }

  health(sourceId: string): SourceHealth {
    return {
      lastFetchedAtMs: this.lastFetched.get(sourceId) ?? null,
      lastFailure: this.lastFailure.get(sourceId) ?? null,
      requestsLast24h: this.share.requestsLast24h(sourceId),
    }
  }

  /** How often a place is asked for now: the home, one of the house, and one of a person. */
  intervalsOf(sourceId: string, requestsPerDay: number): Promise<RefreshIntervals> {
    this.dropUnread(sourceId)
    return this.share.intervals(sourceId, requestsPerDay)
  }

  /** The forecasts in memory. */
  held(): number {
    return this.memory.size
  }

  /**
   * An administrator chose this source: it is tried at once, whatever it did before, and the
   * forecasts of the others leave memory.
   */
  sourceChosen(sourceId: string): void {
    this.chosen = sourceId
    this.pauses.delete(sourceId)
    for (const [rowId, row] of this.memory) {
      if (row.sourceId === sourceId) continue
      this.memory.delete(rowId)
      this.pauses.delete(rowId)
    }
    for (const other of this.share.sourceIds()) {
      if (other !== sourceId) this.share.forgetReaders(other)
    }
  }

  /** No place is here any more: its forecasts go, from memory and disk, whatever source gave them. */
  async forget(where: WeatherPosition): Promise<void> {
    const spot = spotOf(where)
    const sourceIds = new Set([await this.deps.directory.selectedId(), ...this.share.sourceIds()])
    const rowIds = [...sourceIds].map((sourceId) => rowIdOf(sourceId, spot))
    // An answer on its way is kept when it arrives, so it is dropped after that.
    const arriving = rowIds.flatMap((rowId) => {
      const pending = this.inFlight.get(rowId)
      return pending === undefined ? [] : [{ rowId, pending }]
    })
    await this.dropSpot(spot, rowIds)
    for (const { rowId, pending } of arriving) {
      const drop = (): Promise<void> => this.dropSpot(spot, [rowId])
      pending.then(drop, drop).catch(() => {
        this.deps.logger.warn('weather forecast: the forecast of a removed place was not deleted')
      })
    }
  }

  private async dropSpot(spot: string, rowIds: readonly string[]): Promise<void> {
    for (const rowId of rowIds) {
      this.memory.delete(rowId)
      this.pauses.delete(rowId)
      this.share.forgetRow(rowId)
    }
    await this.deps.rows.deleteWhere({ where: { spot } })
  }

  private async readOrRefresh(asked: Asked): Promise<ForecastRead> {
    const { sourceId, rowId } = asked
    const row = await this.rowOf(rowId)
    const startedAtMs = this.deps.now()
    const served = (waitsUntilMs: number | null): ForecastRead => ({
      row,
      failure: null,
      waitsUntilMs,
    })
    const failed = (failure: WeatherRefreshFailure): ForecastRead => ({
      row,
      failure,
      waitsUntilMs: null,
    })
    if (row !== null && startedAtMs < this.earliestRefresh(row, WEATHER_REFRESH_MS)) {
      return served(null)
    }
    const paused = this.activePause(sourceId, startedAtMs) ?? this.activePause(rowId, startedAtMs)
    if (paused !== null) return failed(paused.failure)

    const lookup = await this.deps.directory.find(sourceId)
    if (lookup.state === 'missing') return failed(this.noteFailure(sourceId, 'source-missing'))
    if (lookup.state === 'unanswered') {
      const failure = this.noteFailure(sourceId, 'unreachable')
      this.pause(sourceId, failure, startedAtMs)
      return failed(failure)
    }
    const { source } = lookup
    const { requestsPerDay } = source.info
    if (row !== null) {
      const intervals = await this.intervalsOf(sourceId, requestsPerDay)
      const interval = intervals[typeof asked.reader === 'string' ? asked.reader : 'people']
      const turn = this.earliestRefresh(row, interval)
      if (this.deps.now() < turn) return served(turn)
    }
    if (source.info.blocked !== null) return failed(this.noteFailure(sourceId, 'not-usable'))
    const refused = await this.share.take(sourceId, requestsPerDay, asked.reader, row === null)
    if (refused === 'person') return failed(this.personLimit(sourceId))
    if (refused === 'source') return failed(this.noteFailure(sourceId, 'request-limit'))

    const answer = await callSource(source, asked.position)
    if (!answer.ok) {
      const failure = this.noteFailure(sourceId, answer.reason)
      // A bad answer may be about this position alone; everything else is the source.
      const scope = answer.reason === 'bad-answer' ? rowId : sourceId
      this.pause(scope, failure, startedAtMs, answer.retryAfterMs)
      return failed(failure)
    }
    this.pauses.delete(sourceId)
    this.pauses.delete(rowId)
    this.lastFailure.delete(sourceId)
    const fetchedAtMs = this.deps.now()
    this.lastFetched.set(sourceId, fetchedAtMs)
    const fresh: WeatherForecastRowBody = {
      sourceId,
      spot: asked.spot,
      sourceName: source.info.name,
      credit: source.info.credit,
      fetchedAtMs,
      expiresAtMs: answer.expiresAtMs,
      forecast: answer.forecast,
    }
    await this.keep(rowId, fresh)
    this.deps.refreshed?.(asked.spot)
    return { row: fresh, failure: null, waitsUntilMs: null }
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
      this.hold(rowId, stored.data)
      return stored.data
    } catch {
      // Costs one request, never a wrong answer.
      this.deps.logger.warn('weather forecast: a kept forecast could not be read')
      return null
    }
  }

  private async keep(rowId: string, row: WeatherForecastRowBody): Promise<void> {
    this.hold(rowId, row)
    try {
      await this.deps.rows.put({ id: rowId, data: row })
    } catch {
      // The answer is good; only keeping it over a restart failed.
      this.deps.logger.warn('weather forecast: a forecast could not be kept on disk', {
        meta: { sourceId: row.sourceId },
      })
    }
  }

  /** Memory holds the source in use only: a read begun before another was chosen ends here too. */
  private hold(rowId: string, row: WeatherForecastRowBody): void {
    if (this.chosen === null || this.chosen === row.sourceId) this.memory.set(rowId, row)
  }

  /** A place nobody reads any more leaves memory here. */
  private dropUnread(sourceId: string): void {
    for (const rowId of this.share.takeUnread(sourceId)) {
      this.memory.delete(rowId)
      this.pauses.delete(rowId)
    }
  }

  private activePause(scope: string, now: number): Pause | null {
    const pause = this.pauses.get(scope)
    return pause !== undefined && now < pause.untilMs ? pause : null
  }

  private pause(
    scope: string,
    failure: WeatherRefreshFailure,
    startedAtMs: number,
    retryAfterMs = 0,
  ): void {
    const before = this.pauses.get(scope)
    // A request that was already out when the last failure was noted is part of that failure.
    const together = before !== undefined && startedAtMs <= before.failure.atMs
    const failures = (before?.failures ?? 0) + (together ? 0 : 1)
    const own = Math.min(WEATHER_BACKOFF_MAX_MS, WEATHER_BACKOFF_FIRST_MS * 2 ** (failures - 1))
    const waitMs = Math.max(own, Math.min(retryAfterMs, RETRY_AFTER_MAX_MS))
    const untilMs = Math.max(failure.atMs + waitMs, together ? before.untilMs : 0)
    this.pauses.set(scope, { failures, untilMs, failure })
  }

  /** The person's own limit says nothing about the source, so its health is left alone. */
  private personLimit(sourceId: string): WeatherRefreshFailure {
    const atMs = this.deps.now()
    if (atMs - this.personLimitToldMs >= PERSON_LIMIT_LINE_MS) {
      this.personLimitToldMs = atMs
      this.deps.logger.info(
        'weather forecast: new places wait, one person read enough of them today',
        {
          meta: { sourceId },
        },
      )
    }
    return { reason: 'request-limit', atMs }
  }

  private noteFailure(sourceId: string, reason: WeatherFailureReason): WeatherRefreshFailure {
    const failure: WeatherRefreshFailure = { reason, atMs: this.deps.now() }
    // One line when the reason changes: every read of a broken source ends here.
    if (this.lastFailure.get(sourceId)?.reason !== reason) {
      this.deps.logger.warn('weather forecast: refresh failed, the last forecast is kept', {
        meta: { sourceId, reason, requestsLast24h: this.share.requestsLast24h(sourceId) },
      })
    }
    this.lastFailure.set(sourceId, failure)
    return failure
  }
}
