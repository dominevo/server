import { type IScopedLogger, makeInMemoryRecords } from '@dominevo/types'
import { geocoderRecordKinds } from '../geocoder-records.js'
import { createGeocoderService } from '../geocoder-service.js'
import { GEOCODER_MAX_PENDING, GEOCODER_MIN_SPACING_MS } from '../nominatim.js'
import { SpacedQueue } from '../spaced-queue.js'

export interface LoggedLine {
  readonly level: string
  readonly message: string
  readonly tags?: Record<string, unknown>
}

export function recordingLogger(lines: LoggedLine[]): IScopedLogger {
  const line =
    (level: string) =>
    (message: string, extra?: { tags?: Record<string, unknown> }): void => {
      lines.push({ level, message, ...(extra?.tags !== undefined ? { tags: extra.tags } : {}) })
    }
  const logger: IScopedLogger = {
    debug: line('debug'),
    info: line('info'),
    warn: line('warn'),
    error: line('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export interface FetchCall {
  readonly url: string
  readonly at: number
  readonly userAgent: string | null
}

export type Reply = { readonly status: number; readonly body: unknown; readonly retryAfter?: string }

/** A clock the spec moves: `sleep` advances it, so the spacing is measured, never waited for. */
export interface FakeClock {
  now: number
}

export async function makeRig(options: {
  readonly serviceUrl: string
  readonly reply: (url: string) => Reply
}) {
  const clock: FakeClock = { now: 1_000_000 }
  const calls: FetchCall[] = []
  const lines: LoggedLine[] = []
  const mem = makeInMemoryRecords('geocoder')
  await mem.records.declare(geocoderRecordKinds)
  const fetchFn: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers = new Headers(init?.headers)
    calls.push({ url, at: clock.now, userAgent: headers.get('user-agent') })
    const reply = options.reply(url)
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: reply.retryAfter === undefined ? {} : { 'retry-after': reply.retryAfter },
      }),
    )
  }
  const queue = new SpacedQueue({
    minSpacingMs: GEOCODER_MIN_SPACING_MS,
    maxPending: GEOCODER_MAX_PENDING,
    now: () => clock.now,
    sleep: (ms) => {
      clock.now += ms
      return Promise.resolve()
    },
  })
  const build = (url = options.serviceUrl) =>
    createGeocoderService({
      readServiceUrl: () => Promise.resolve(url),
      lookups: mem.records.kind(geocoderRecordKinds.lookups),
      queue,
      fetchFn,
      now: () => clock.now,
      logger: recordingLogger(lines),
    })
  return { clock, calls, lines, build, queue }
}

export const NOMINATIM = 'https://geo.example.test/nominatim/search'
export const ANSWER_ROME = {
  display_name: 'Via Roma 1, Torino, Italia',
  address: { city: 'Torino', country: 'Italia' },
}
