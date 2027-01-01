/**
 * Every read of YouTube the hub makes with the home's key goes through here: the key is looked up,
 * the day's allowance is checked and counted BEFORE the call, the answer is kept so the same thing
 * is not paid twice, and a call that cannot be made says why. A refusal is never an empty list.
 */
import { createHash } from 'node:crypto'
import {
  type IScopedLogger,
  type YoutubeLiveState,
  type YoutubeQuota,
  type YoutubeRefusal,
  type YoutubeRefused,
  type YoutubeVideoDetails,
  YoutubeVideoDetailsSchema,
} from '@dominevo/types'
import { z } from 'zod'
import {
  type ApiChannel,
  type ApiSnippet,
  type ApiVideo,
  classifyFailure,
  IDS_PER_CALL,
  type YoutubeApi,
  type YoutubeApiError,
  type YoutubeApiFailure,
  type YoutubeCredential,
} from './api.js'
import { API_DATA_MAX_AGE_MS, type YoutubeCache } from './cache.js'
import {
  keyIdOf,
  nextPacificMidnight,
  type PersonShares,
  type QuotaBucket,
  type QuotaLedger,
} from './quota.js'
import { cleanText } from './text.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const SEARCH_FRESH_MS = 24 * HOUR
export const CHANNEL_FRESH_MS = 24 * HOUR
export const VIDEO_FRESH_MS = 6 * HOUR
/** A stream that is live or announced changes state: its details are trusted for two minutes. */
export const LIVE_VIDEO_FRESH_MS = 2 * MINUTE
export const UPLOADS_FRESH_MS = 30 * MINUTE
export const UPLOADS_PAGE = 20
/** A video, channel or handle Google did not know is not asked again for this long. */
export const GONE_FRESH_MS = 6 * HOUR
/** Reads of the day the scheduled read never takes: they are people's. */
export const READS_KEPT_FOR_PEOPLE = 2_000

/** On whose behalf a call is made: a person (counted in their share), the scheduled read, or the key check. */
export type Asker =
  | { readonly kind: 'person'; readonly userId: string }
  | { readonly kind: 'schedule' }
  | { readonly kind: 'check' }

export type Read<T> = { readonly ok: true; readonly value: T } | YoutubeRefused

export interface DetailedRead<T> {
  readonly read: Read<T>
  /** Google's short reason for a refusal (`API_KEY_INVALID`…); never a credential. */
  readonly detail: string | null
  /** What the failed call meant, before it was worded for the app; `null` when no call failed. */
  readonly failure: YoutubeApiFailure | null
}

/** A read under way, and on whose behalf it is made. */
interface Flight<T> {
  readonly owner: string
  readonly read: Promise<Read<T>>
}
type Flights<T> = Map<string, Flight<T>>

const ownerOf = (by: Asker): string => (by.kind === 'person' ? `person:${by.userId}` : by.kind)

export const refused = (reason: YoutubeRefusal, until: number | null = null): YoutubeRefused => ({
  ok: false,
  reason,
  until,
})

export const StoredChannelSchema = z.object({
  channelId: z.string(),
  title: z.string(),
  description: z.string(),
  thumbnailUrl: z.string().nullable(),
  videoCount: z.number().nullable(),
  /** The playlist that holds the channel's uploads; `null` when Google named none. */
  uploads: z.string().nullable(),
})
export type StoredChannel = z.infer<typeof StoredChannelSchema>

const StoredUploadsSchema = z.object({
  videoIds: z.array(z.string()),
  nextPage: z.string().nullable(),
})
export type StoredUploads = z.infer<typeof StoredUploadsSchema>

const StoredSearchSchema = z.object({
  channelIds: z.array(z.string()),
  videoIds: z.array(z.string()),
  nextPage: z.string().nullable(),
})
export type StoredSearch = z.infer<typeof StoredSearchSchema>

export interface SearchRead extends StoredSearch {
  /** Nothing was spent: the hub had it. */
  readonly cached: boolean
}

/** What the administrator set. The key and the secret are VALUES here and go nowhere but to Google. */
export interface YoutubeSettings {
  readonly apiKey: string
  readonly clientKind: 'web' | 'tv'
  readonly clientId: string
  readonly clientSecret: string
  readonly saveEnabled: boolean
}

export interface YoutubeReadsDeps {
  readonly api: YoutubeApi
  readonly quota: QuotaLedger
  readonly shares: PersonShares
  readonly cache: YoutubeCache
  readonly settings: () => Promise<YoutubeSettings>
  readonly now: () => number
  readonly logger: IScopedLogger
}

function thumbnailOf(snippet: ApiSnippet): string | null {
  const all = snippet.thumbnails
  return all?.['medium']?.url ?? all?.['high']?.url ?? all?.['default']?.url ?? null
}

function timeOf(text: string | undefined): number | null {
  if (text === undefined) return null
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : at
}

/** `PT1H2M3S` as seconds; `null` for a live stream (`P0D`) or anything unreadable. */
export function durationSecOf(iso: string | undefined): number | null {
  const match =
    iso === undefined ? null : /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso)
  if (match === null) return null
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0))
  const total = (days ?? 0) * 86_400 + (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0)
  return total > 0 ? total : null
}

function liveOf(value: string | undefined): YoutubeLiveState {
  return value === 'live' || value === 'upcoming' ? value : 'none'
}

export function videoOf(resource: ApiVideo): YoutubeVideoDetails {
  const { snippet } = resource
  const live = liveOf(snippet.liveBroadcastContent)
  const viewers = Number(resource.liveStreamingDetails?.concurrentViewers)
  return {
    videoId: resource.id,
    title: cleanText(snippet.title),
    description: snippet.description,
    channelId: snippet.channelId ?? '',
    channelTitle: cleanText(snippet.channelTitle ?? ''),
    publishedAt: timeOf(snippet.publishedAt),
    durationSec: durationSecOf(resource.contentDetails?.duration),
    thumbnailUrl: thumbnailOf(snippet),
    live,
    viewers: live === 'live' && Number.isFinite(viewers) ? viewers : null,
    // Absent is unknown, never "not for kids" and never "for kids".
    madeForKids: resource.status?.madeForKids ?? null,
    embeddable: resource.status?.embeddable ?? null,
  }
}

export function channelOf(resource: ApiChannel): StoredChannel {
  const count = Number(resource.statistics?.videoCount)
  return {
    channelId: resource.id,
    title: cleanText(resource.snippet.title),
    description: resource.snippet.description,
    thumbnailUrl: thumbnailOf(resource.snippet),
    videoCount:
      resource.statistics?.videoCount !== undefined && Number.isFinite(count) ? count : null,
    uploads: resource.contentDetails?.relatedPlaylists?.uploads ?? null,
  }
}

const chunksOf = (ids: readonly string[]): string[][] => {
  const out: string[][] = []
  for (let i = 0; i < ids.length; i += IDS_PER_CALL) out.push(ids.slice(i, i + IDS_PER_CALL))
  return out
}

/** Reasons after which what the hub still holds (at most 30 days old) is better than nothing. */
const SERVE_KEPT: ReadonlySet<YoutubeRefusal> = new Set([
  'searches-finished',
  'reads-finished',
  'share-finished',
  'unreachable',
])

/** A row that only says "this was seen": when it was written is its whole content. */
const Marked = z.object({ marked: z.literal(true) })
const sortedKey = (ids: readonly string[]): string => [...new Set(ids)].sort().join(',')
const digest = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 32)

export class YoutubeReads {
  /** The key Google refused last, by its id: forgotten when the key changes or a call succeeds. */
  private refusedKeyId: string | null = null
  /** Reads under way, by what they ask: the same question asked meanwhile waits for the same answer. */
  private readonly videoFlights: Flights<ReadonlyMap<string, YoutubeVideoDetails>> = new Map()
  private readonly channelFlights: Flights<ReadonlyMap<string, StoredChannel>> = new Map()
  private readonly handleFlights: Flights<string> = new Map()
  private readonly uploadsFlights: Flights<StoredUploads> = new Map()
  private readonly searchFlights: Flights<SearchRead> = new Map()

  constructor(private readonly deps: YoutubeReadsDeps) {}

  /**
   * Wait for the same question already asked, or ask it. A person's used-up share is theirs alone:
   * whoever joined them and gets that refusal asks for themselves.
   */
  private join<T>(
    flights: Flights<T>,
    key: string,
    by: Asker,
    run: () => Promise<Read<T>>,
  ): Promise<Read<T>> {
    const owner = ownerOf(by)
    const flying = flights.get(key)
    if (flying !== undefined) {
      if (flying.owner === owner) return flying.read
      return flying.read.then((answer) =>
        !answer.ok && answer.reason === 'share-finished'
          ? this.join(flights, key, by, run)
          : answer,
      )
    }
    const read = run().finally(() => flights.delete(key))
    flights.set(key, { owner, read })
    return read
  }

  /** `missing`, `refused` (by Google, on the last call), or `set`. */
  async keyState(): Promise<'set' | 'missing' | 'refused'> {
    const { apiKey } = await this.deps.settings()
    if (apiKey === '') return 'missing'
    return this.refusedKeyId === keyIdOf(apiKey) ? 'refused' : 'set'
  }

  /** The day's counts of the key in use; of no key, nothing spent. */
  async quota(): Promise<YoutubeQuota> {
    const { apiKey } = await this.deps.settings()
    return this.deps.quota.snapshot(keyIdOf(apiKey))
  }

  async remaining(bucket: QuotaBucket): Promise<number> {
    const { apiKey } = await this.deps.settings()
    return apiKey === '' ? 0 : this.deps.quota.remaining(keyIdOf(apiKey), bucket)
  }

  private refusalOf(error: YoutubeApiError, bucket: QuotaBucket): YoutubeRefused {
    switch (error.failure) {
      case 'quota':
        return refused(
          bucket === 'searches' ? 'searches-finished' : 'reads-finished',
          nextPacificMidnight(this.deps.now()),
        )
      case 'key-refused':
        return refused('key-refused')
      case 'api-not-enabled':
        return refused('api-not-enabled')
      case 'not-found':
      case 'forbidden':
        return refused('not-found')
      case 'sign-in-refused':
      case 'unreachable':
        return refused('unreachable')
    }
  }

  /**
   * One counted call. The person's share and the home's allowance are both taken BEFORE the call,
   * each in one step with its check, and both are given back when the request never left this
   * machine. Google counts a call it refuses, so a refused one stays counted.
   */
  private async counted<T>(
    by: Asker,
    bucket: QuotaBucket,
    what: string,
    viaAccount: boolean,
    run: () => Promise<T>,
  ): Promise<DetailedRead<T>> {
    const { quota, shares, now, logger } = this.deps
    const keyId = keyIdOf((await this.deps.settings()).apiKey)
    const finished = bucket === 'searches' ? 'searches-finished' : 'reads-finished'
    const none = (reason: YoutubeRefusal): DetailedRead<T> => ({
      read: refused(reason, nextPacificMidnight(now())),
      detail: null,
      failure: null,
    })
    if (by.kind === 'person' && !(await shares.reserve(by.userId, bucket))) {
      logger.info('youtube read refused: the person used their share of the day', {
        meta: { what, bucket, userId: by.userId },
      })
      return none('share-finished')
    }
    const floor = by.kind === 'schedule' ? READS_KEPT_FOR_PEOPLE : 0
    if (!(await quota.reserve(keyId, bucket, floor))) {
      if (by.kind === 'person') await shares.giveBack(by.userId, bucket)
      return none(finished)
    }
    try {
      const value = await run()
      if (!viaAccount && this.refusedKeyId === keyId) this.refusedKeyId = null
      return { read: { ok: true, value }, detail: null, failure: null }
    } catch (error) {
      const failure = classifyFailure(error, viaAccount)
      if (!failure.sent) {
        await quota.giveBack(keyId, bucket)
        if (by.kind === 'person') await shares.giveBack(by.userId, bucket)
      }
      if (failure.failure === 'quota') await quota.markFinished(keyId, bucket)
      if (failure.failure === 'key-refused') this.refusedKeyId = keyId
      logger.warn('youtube read failed', {
        meta: { what, failure: failure.failure, detail: failure.detail, sent: failure.sent },
      })
      return {
        read: this.refusalOf(failure, bucket),
        detail: failure.detail,
        failure: failure.failure,
      }
    }
  }

  /** One call with the home's key: refused without a key or without allowance, and named when it fails. */
  async call<T>(
    by: Asker,
    bucket: QuotaBucket,
    what: string,
    run: (credential: YoutubeCredential) => Promise<T>,
  ): Promise<Read<T>> {
    return (await this.callDetailed(by, bucket, what, run)).read
  }

  /** {@link call}, with Google's own short reason beside a refusal (for the key check). */
  async callDetailed<T>(
    by: Asker,
    bucket: QuotaBucket,
    what: string,
    run: (credential: YoutubeCredential) => Promise<T>,
  ): Promise<DetailedRead<T>> {
    const { apiKey } = await this.deps.settings()
    if (apiKey === '') return { read: refused('no-key'), detail: null, failure: null }
    return this.counted(by, bucket, what, false, () => run({ kind: 'key', apiKey }))
  }

  /**
   * One read made with a person's own sign-in: it is spent from the same project as the key (the
   * home makes its client there), so it is counted the same way.
   */
  accountCall<T>(by: Asker, what: string, run: () => Promise<T>): Promise<DetailedRead<T>> {
    return this.counted(by, 'reads', what, true, run)
  }

  private async isGone(what: string): Promise<boolean> {
    return (await this.deps.cache.get(`gone:${what}`, Marked, GONE_FRESH_MS)) !== null
  }

  private async markGone(what: readonly string[]): Promise<void> {
    for (const entry of what) await this.deps.cache.put(`gone:${entry}`, { marked: true })
  }

  /** Whether `token` is a cursor this hub itself handed out for `scope`. No token: the first page. */
  private async knownPage(scope: string, token: string | undefined): Promise<boolean> {
    if (token === undefined) return true
    const key = `page:${digest(`${scope}\n${token}`)}`
    return (await this.deps.cache.get(key, Marked, API_DATA_MAX_AGE_MS)) !== null
  }

  private async rememberPage(scope: string, token: string | null): Promise<void> {
    if (token !== null)
      await this.deps.cache.put(`page:${digest(`${scope}\n${token}`)}`, { marked: true })
  }

  /**
   * Details of videos, by id. A video Google does not return (removed, private) is absent from the
   * answer, and is not asked about again for {@link GONE_FRESH_MS}.
   */
  videos(
    ids: readonly string[],
    by: Asker,
  ): Promise<Read<ReadonlyMap<string, YoutubeVideoDetails>>> {
    return this.join(this.videoFlights, sortedKey(ids), by, () => this.readVideos(ids, by))
  }

  private async readVideos(
    ids: readonly string[],
    by: Asker,
  ): Promise<Read<ReadonlyMap<string, YoutubeVideoDetails>>> {
    const { cache, now } = this.deps
    const found = new Map<string, YoutubeVideoDetails>()
    const kept = new Map<string, YoutubeVideoDetails>()
    const missing: string[] = []
    for (const id of new Set(ids)) {
      const hit = await cache.get(`video:${id}`, YoutubeVideoDetailsSchema, API_DATA_MAX_AGE_MS)
      if (hit === null) {
        if (!(await this.isGone(`video:${id}`))) missing.push(id)
        continue
      }
      const freshFor = hit.value.live === 'none' ? VIDEO_FRESH_MS : LIVE_VIDEO_FRESH_MS
      if (now() - hit.fetchedAt <= freshFor) found.set(id, hit.value)
      else {
        kept.set(id, hit.value)
        missing.push(id)
      }
    }
    for (const chunk of chunksOf(missing)) {
      const read = await this.call(by, 'reads', 'videos.list', (credential) =>
        this.deps.api.videos(credential, chunk),
      )
      if (!read.ok) {
        if (!SERVE_KEPT.has(read.reason) || chunk.some((id) => !kept.has(id))) return read
        for (const id of chunk) {
          const old = kept.get(id)
          if (old !== undefined) found.set(id, old)
        }
        continue
      }
      const gone = new Set(chunk)
      for (const resource of read.value) {
        const video = videoOf(resource)
        gone.delete(video.videoId)
        found.set(video.videoId, video)
        await cache.put(`video:${video.videoId}`, video)
      }
      await cache.remove([...gone].map((id) => `video:${id}`))
      await this.markGone([...gone].map((id) => `video:${id}`))
    }
    return { ok: true, value: found }
  }

  /** Channels, by id. One Google does not return is absent, and not asked about again for a while. */
  channels(ids: readonly string[], by: Asker): Promise<Read<ReadonlyMap<string, StoredChannel>>> {
    return this.join(this.channelFlights, sortedKey(ids), by, () => this.readChannels(ids, by))
  }

  private async readChannels(
    ids: readonly string[],
    by: Asker,
  ): Promise<Read<ReadonlyMap<string, StoredChannel>>> {
    const { cache, now } = this.deps
    const found = new Map<string, StoredChannel>()
    const kept = new Map<string, StoredChannel>()
    const missing: string[] = []
    for (const id of new Set(ids)) {
      const hit = await cache.get(`channel:${id}`, StoredChannelSchema, API_DATA_MAX_AGE_MS)
      if (hit !== null && now() - hit.fetchedAt <= CHANNEL_FRESH_MS) found.set(id, hit.value)
      else if (hit === null && (await this.isGone(`channel:${id}`))) continue
      else {
        if (hit !== null) kept.set(id, hit.value)
        missing.push(id)
      }
    }
    for (const chunk of chunksOf(missing)) {
      const read = await this.call(by, 'reads', 'channels.list', (credential) =>
        this.deps.api.channels(credential, chunk),
      )
      if (!read.ok) {
        if (!SERVE_KEPT.has(read.reason) || chunk.some((id) => !kept.has(id))) return read
        for (const id of chunk) {
          const old = kept.get(id)
          if (old !== undefined) found.set(id, old)
        }
        continue
      }
      const gone = new Set(chunk)
      for (const resource of read.value) {
        const channel = channelOf(resource)
        gone.delete(channel.channelId)
        found.set(channel.channelId, channel)
        await cache.put(`channel:${channel.channelId}`, channel)
      }
      await cache.remove([...gone].map((id) => `channel:${id}`))
      await this.markGone([...gone].map((id) => `channel:${id}`))
    }
    return { ok: true, value: found }
  }

  /** The channel a `@handle` names. One read the first time, then remembered; so is a handle nobody has. */
  channelIdOfHandle(handle: string, by: Asker): Promise<Read<string>> {
    const name = handle.toLowerCase()
    return this.join(this.handleFlights, name, by, async () => {
      const key = `handle:${name}`
      const hit = await this.deps.cache.get(key, z.string(), API_DATA_MAX_AGE_MS)
      if (hit !== null) return { ok: true, value: hit.value }
      if (await this.isGone(key)) return refused('not-found')
      const read = await this.call(by, 'reads', 'channels.list', (credential) =>
        this.deps.api.channelByHandle(credential, handle),
      )
      if (!read.ok) return read
      if (read.value === null) {
        await this.markGone([key])
        return refused('not-found')
      }
      const channel = channelOf(read.value)
      await this.deps.cache.put(key, channel.channelId)
      await this.deps.cache.put(`channel:${channel.channelId}`, channel)
      return { ok: true, value: channel.channelId }
    })
  }

  /**
   * One page of a channel's uploads, newest first: ids only. `fresh` forces the read (the scheduled
   * one), else a page read in the last half hour is answered from what is kept. A page cursor is
   * taken only when this hub handed it out for this channel.
   */
  uploads(
    channel: StoredChannel,
    by: Asker,
    options: { readonly pageToken?: string; readonly fresh?: boolean } = {},
  ): Promise<Read<StoredUploads>> {
    const key = `uploads:${channel.channelId}:${options.pageToken ?? ''}`
    const flight = `${key}:${String(options.fresh === true)}`
    return this.join(this.uploadsFlights, flight, by, () =>
      this.readUploads(channel, by, key, options),
    )
  }

  private async readUploads(
    channel: StoredChannel,
    by: Asker,
    key: string,
    options: { readonly pageToken?: string; readonly fresh?: boolean },
  ): Promise<Read<StoredUploads>> {
    if (channel.uploads === null) return { ok: true, value: { videoIds: [], nextPage: null } }
    const playlist = channel.uploads
    const scope = `uploads\n${channel.channelId}`
    if (!(await this.knownPage(scope, options.pageToken))) return refused('not-found')
    const hit = await this.deps.cache.get(key, StoredUploadsSchema, API_DATA_MAX_AGE_MS)
    if (
      hit !== null &&
      options.fresh !== true &&
      this.deps.now() - hit.fetchedAt <= UPLOADS_FRESH_MS
    ) {
      return { ok: true, value: hit.value }
    }
    const { read, failure } = await this.callDetailed(
      by,
      'reads',
      'playlistItems.list',
      (credential) =>
        this.deps.api.playlistItems(credential, playlist, UPLOADS_PAGE, options.pageToken),
    )
    if (!read.ok) {
      // A channel with no video at all answers 404 for its uploads list. A list Google will not
      // show (403) stays a refusal.
      if (failure === 'not-found') return { ok: true, value: { videoIds: [], nextPage: null } }
      return hit !== null && SERVE_KEPT.has(read.reason) ? { ok: true, value: hit.value } : read
    }
    const value: StoredUploads = {
      videoIds: read.value.items
        .map((item) => item.contentDetails?.videoId ?? item.snippet.resourceId?.videoId)
        .filter((id) => id !== undefined),
      nextPage: read.value.nextPageToken ?? null,
    }
    await this.deps.cache.put(key, value)
    await this.rememberPage(scope, value.nextPage)
    return { ok: true, value }
  }

  /** What is kept of a channel's newest uploads, whatever its age up to 30 days. Costs nothing. */
  async keptUploads(
    channelId: string,
  ): Promise<{ readonly ids: readonly string[]; readonly readAt: number } | null> {
    const hit = await this.deps.cache.get(
      `uploads:${channelId}:`,
      StoredUploadsSchema,
      API_DATA_MAX_AGE_MS,
    )
    return hit === null ? null : { ids: hit.value.videoIds, readAt: hit.fetchedAt }
  }

  /** What is kept of videos and channels, whatever its age up to 30 days. Costs nothing. */
  async keptVideo(id: string): Promise<YoutubeVideoDetails | null> {
    return (
      (await this.deps.cache.get(`video:${id}`, YoutubeVideoDetailsSchema, API_DATA_MAX_AGE_MS))
        ?.value ?? null
    )
  }

  async keptChannel(id: string): Promise<StoredChannel | null> {
    return (
      (await this.deps.cache.get(`channel:${id}`, StoredChannelSchema, API_DATA_MAX_AGE_MS))
        ?.value ?? null
    )
  }

  /**
   * One search: the ids of the channels and videos it found. The same text within a day is not paid
   * again, and a further page is read only with a cursor this hub handed out for that text.
   */
  search(query: string, pageToken: string | undefined, by: Asker): Promise<Read<SearchRead>> {
    const text = query.trim().toLowerCase().replace(/\s+/g, ' ')
    const key = `search:${digest(`${text}\n${pageToken ?? ''}`)}`
    return this.join(this.searchFlights, key, by, () => this.readSearch(text, pageToken, key, by))
  }

  private async readSearch(
    text: string,
    pageToken: string | undefined,
    key: string,
    by: Asker,
  ): Promise<Read<SearchRead>> {
    const scope = `search\n${text}`
    if (!(await this.knownPage(scope, pageToken))) return refused('not-found')
    const hit = await this.deps.cache.get(key, StoredSearchSchema, API_DATA_MAX_AGE_MS)
    if (hit !== null && this.deps.now() - hit.fetchedAt <= SEARCH_FRESH_MS) {
      return { ok: true, value: { ...hit.value, cached: true } }
    }
    const read = await this.call(by, 'searches', 'search.list', (credential) =>
      this.deps.api.search(credential, text, pageToken),
    )
    if (!read.ok) {
      return hit !== null && SERVE_KEPT.has(read.reason)
        ? { ok: true, value: { ...hit.value, cached: true } }
        : read
    }
    const value: StoredSearch = {
      channelIds: read.value.items
        .map((item) => item.id.channelId)
        .filter((id) => id !== undefined),
      videoIds: read.value.items.map((item) => item.id.videoId).filter((id) => id !== undefined),
      nextPage: read.value.nextPageToken ?? null,
    }
    await this.deps.cache.put(key, value)
    await this.rememberPage(scope, value.nextPage)
    return { ok: true, value: { ...value, cached: false } }
  }
}
