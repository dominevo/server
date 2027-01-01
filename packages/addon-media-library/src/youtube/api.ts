/**
 * The YouTube Data API, read only. Every answer is parsed before it is used; the key travels in a
 * header, never in the address (an address ends in logs); every call has the bounded time of
 * `RemoteFetch`. Nothing here counts or caches: `reads.ts` does.
 */
import { z } from 'zod'
import {
  HttpStatusError,
  NotSentError,
  RateLimitedError,
  type RemoteFetch,
} from '../remote-fetch.js'

export const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3'
/** Ids per `videos.list` / `channels.list` call, Google's own maximum. */
export const IDS_PER_CALL = 50

const ThumbnailsSchema = z
  .record(z.string(), z.object({ url: z.string() }).loose())
  .optional()
  .catch(undefined)

const SnippetSchema = z
  .object({
    title: z.string().catch(''),
    description: z.string().catch(''),
    channelId: z.string().optional(),
    channelTitle: z.string().optional(),
    publishedAt: z.string().optional(),
    thumbnails: ThumbnailsSchema,
    liveBroadcastContent: z.string().optional(),
    resourceId: z
      .object({ videoId: z.string().optional(), channelId: z.string().optional() })
      .loose()
      .optional(),
  })
  .loose()
export type ApiSnippet = z.infer<typeof SnippetSchema>

export const SearchListSchema = z.object({
  nextPageToken: z.string().optional(),
  items: z
    .array(
      z.object({
        id: z.object({ videoId: z.string().optional(), channelId: z.string().optional() }).loose(),
        snippet: SnippetSchema,
      }),
    )
    .default([]),
})
export type ApiSearchList = z.infer<typeof SearchListSchema>

export const VideoResourceSchema = z.object({
  id: z.string(),
  snippet: SnippetSchema,
  contentDetails: z.object({ duration: z.string().optional() }).loose().optional(),
  status: z
    .object({ madeForKids: z.boolean().optional(), embeddable: z.boolean().optional() })
    .loose()
    .optional(),
  liveStreamingDetails: z
    .object({ concurrentViewers: z.string().optional(), actualEndTime: z.string().optional() })
    .loose()
    .optional(),
})
export type ApiVideo = z.infer<typeof VideoResourceSchema>
export const VideoListSchema = z.object({ items: z.array(VideoResourceSchema).default([]) })

export const ChannelResourceSchema = z.object({
  id: z.string(),
  snippet: SnippetSchema,
  contentDetails: z
    .object({ relatedPlaylists: z.object({ uploads: z.string().optional() }).loose().optional() })
    .loose()
    .optional(),
  statistics: z.object({ videoCount: z.string().optional() }).loose().optional(),
})
export type ApiChannel = z.infer<typeof ChannelResourceSchema>
export const ChannelListSchema = z.object({ items: z.array(ChannelResourceSchema).default([]) })

export const PlaylistItemListSchema = z.object({
  nextPageToken: z.string().optional(),
  items: z
    .array(
      z.object({
        snippet: SnippetSchema,
        contentDetails: z
          .object({ videoId: z.string().optional(), videoPublishedAt: z.string().optional() })
          .loose()
          .optional(),
      }),
    )
    .default([]),
})
export type ApiPlaylistItemList = z.infer<typeof PlaylistItemListSchema>

export const SubscriptionListSchema = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(z.object({ snippet: SnippetSchema })).default([]),
})
export type ApiSubscriptionList = z.infer<typeof SubscriptionListSchema>

const ErrorBodySchema = z.object({
  error: z
    .object({
      errors: z.array(z.object({ reason: z.string().optional() }).loose()).optional(),
      details: z.array(z.object({ reason: z.string().optional() }).loose()).optional(),
      status: z.string().optional(),
    })
    .loose(),
})

export type YoutubeApiFailure =
  /** The day's allowance of the project is used up, said by Google. */
  | 'quota'
  /** The key itself: wrong, expired, or restricted to other addresses or apps. */
  | 'key-refused'
  /** "YouTube Data API v3" is not enabled in the Google project the call was made for. */
  | 'api-not-enabled'
  /** An account sign-in Google no longer accepts, or one without the read permission. */
  | 'sign-in-refused'
  /** Google will not show this channel, video or list to this caller. Nothing about the key or the sign-in. */
  | 'forbidden'
  | 'not-found'
  | 'unreachable'

export class YoutubeApiError extends Error {
  constructor(
    readonly failure: YoutubeApiFailure,
    /** Google's own short reason (`quotaExceeded`, `API_KEY_INVALID`…); never holds a credential. */
    readonly detail: string | null,
    /** `false` when the request never left this machine: Google counted nothing. */
    readonly sent: boolean = true,
  ) {
    super(`youtube api: ${failure}${detail === null ? '' : ` (${detail})`}`)
    this.name = 'YoutubeApiError'
  }
}

const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded'])
const SLOW_DOWN_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded'])
/** The API is switched off for the project: nothing is wrong with the key or the sign-in. */
const NOT_ENABLED_REASONS = new Set(['accessNotConfigured', 'SERVICE_DISABLED'])
/** A sign-in that lacks the permission it was asked for: only signing in again gives it. */
const NO_PERMISSION_REASONS = new Set([
  'insufficientPermissions',
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
])
const KEY_REASONS = new Set(['keyInvalid', 'keyExpired', 'ipRefererBlocked'])

const namesTheKey = (reason: string): boolean =>
  reason.startsWith('API_KEY') || KEY_REASONS.has(reason)

/** Google's reason words are letters, digits, `_` and `.`: anything else is not echoed. */
function safeReason(reason: string | undefined): string | null {
  return reason !== undefined && /^[A-Za-z0-9_.]{1,64}$/.test(reason) ? reason : null
}

function reasonsOf(body: string): readonly string[] {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    return []
  }
  const parsed = ErrorBodySchema.safeParse(json)
  if (!parsed.success) return []
  const { errors = [], details = [], status } = parsed.data.error
  // The detail names the cause more exactly (`API_KEY_INVALID`) than the error row (`badRequest`).
  return [...details, ...errors]
    .map((entry) => safeReason(entry.reason))
    .concat(safeReason(status))
    .filter((reason) => reason !== null)
}

/** What a failed call means. `viaAccount`: the call carried a person's sign-in, not the key. */
export function classifyFailure(error: unknown, viaAccount: boolean): YoutubeApiError {
  if (error instanceof YoutubeApiError) return error
  if (error instanceof RateLimitedError) return new YoutubeApiError('unreachable', 'rateLimited')
  if (error instanceof NotSentError) return new YoutubeApiError('unreachable', 'notSent', false)
  if (!(error instanceof HttpStatusError)) return new YoutubeApiError('unreachable', null)
  const reasons = reasonsOf(error.body)
  const first = reasons[0] ?? null
  if (reasons.some((reason) => QUOTA_REASONS.has(reason)))
    return new YoutubeApiError('quota', first)
  if (reasons.some((reason) => SLOW_DOWN_REASONS.has(reason))) {
    return new YoutubeApiError('unreachable', first)
  }
  if (reasons.some((reason) => NOT_ENABLED_REASONS.has(reason))) {
    return new YoutubeApiError('api-not-enabled', first)
  }
  if (error.status === 404) return new YoutubeApiError('not-found', first)
  const keyNamed = !viaAccount && reasons.some(namesTheKey)
  if (error.status === 401) {
    return new YoutubeApiError(viaAccount ? 'sign-in-refused' : 'key-refused', first)
  }
  if (error.status === 403) {
    if (keyNamed) return new YoutubeApiError('key-refused', first)
    if (viaAccount && reasons.some((reason) => NO_PERMISSION_REASONS.has(reason))) {
      return new YoutubeApiError('sign-in-refused', first)
    }
    // `forbidden`, `channelForbidden`, `playlistItemsNotAccessible`, `subscriptionForbidden`…: this
    // one thing is not shown. The key and the sign-in stay as they are.
    return new YoutubeApiError('forbidden', first)
  }
  if (error.status === 400)
    return new YoutubeApiError(keyNamed ? 'key-refused' : 'not-found', first)
  return new YoutubeApiError('unreachable', first)
}

/** How a call is signed: the home's key, or one person's access token. */
export type YoutubeCredential =
  | { readonly kind: 'key'; readonly apiKey: string }
  | { readonly kind: 'account'; readonly accessToken: string }

export type QueryValue = string | number | boolean | undefined

export interface YoutubeApi {
  search(credential: YoutubeCredential, query: string, pageToken?: string): Promise<ApiSearchList>
  videos(credential: YoutubeCredential, ids: readonly string[]): Promise<readonly ApiVideo[]>
  channels(credential: YoutubeCredential, ids: readonly string[]): Promise<readonly ApiChannel[]>
  channelByHandle(credential: YoutubeCredential, handle: string): Promise<ApiChannel | null>
  playlistItems(
    credential: YoutubeCredential,
    playlistId: string,
    maxResults: number,
    pageToken?: string,
  ): Promise<ApiPlaylistItemList>
  subscriptions(credential: YoutubeCredential, pageToken?: string): Promise<ApiSubscriptionList>
  /** The channel of the signed-in account itself; `null` when the account has none. */
  ownChannel(credential: YoutubeCredential): Promise<ApiChannel | null>
}

export function createYoutubeApi(fetch: RemoteFetch, base: string = YOUTUBE_API_BASE): YoutubeApi {
  const call = async <S extends z.ZodType>(
    credential: YoutubeCredential,
    resource: string,
    query: Readonly<Record<string, QueryValue>>,
    schema: S,
  ): Promise<z.infer<S>> => {
    const url = new URL(`${base}/${resource}`)
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(name, String(value))
    }
    const headers: Record<string, string> =
      credential.kind === 'key'
        ? { 'X-Goog-Api-Key': credential.apiKey, Accept: 'application/json' }
        : { Authorization: `Bearer ${credential.accessToken}`, Accept: 'application/json' }
    let body: Buffer
    try {
      body = await fetch(url.toString(), {
        headers,
        readErrorBody: true,
        sameOriginRedirects: true,
      })
    } catch (error) {
      throw classifyFailure(error, credential.kind === 'account')
    }
    let json: unknown
    try {
      json = JSON.parse(body.toString('utf8'))
    } catch {
      throw new YoutubeApiError('unreachable', 'unreadable')
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new YoutubeApiError('unreachable', 'unreadable')
    return parsed.data
  }
  return {
    search: (credential, q, pageToken) =>
      call(
        credential,
        'search',
        {
          part: 'snippet',
          type: 'video,channel',
          maxResults: 25,
          safeSearch: 'moderate',
          q,
          pageToken,
        },
        SearchListSchema,
      ),
    videos: async (credential, ids) =>
      (
        await call(
          credential,
          'videos',
          {
            part: 'snippet,contentDetails,status,liveStreamingDetails',
            id: ids.slice(0, IDS_PER_CALL).join(','),
            maxResults: IDS_PER_CALL,
          },
          VideoListSchema,
        )
      ).items,
    channels: async (credential, ids) =>
      (
        await call(
          credential,
          'channels',
          {
            part: 'snippet,contentDetails,statistics',
            id: ids.slice(0, IDS_PER_CALL).join(','),
            maxResults: IDS_PER_CALL,
          },
          ChannelListSchema,
        )
      ).items,
    channelByHandle: async (credential, handle) =>
      (
        await call(
          credential,
          'channels',
          { part: 'snippet,contentDetails,statistics', forHandle: handle },
          ChannelListSchema,
        )
      ).items[0] ?? null,
    playlistItems: (credential, playlistId, maxResults, pageToken) =>
      call(
        credential,
        'playlistItems',
        { part: 'snippet,contentDetails', playlistId, maxResults, pageToken },
        PlaylistItemListSchema,
      ),
    ownChannel: async (credential) =>
      (await call(credential, 'channels', { part: 'snippet', mine: true }, ChannelListSchema))
        .items[0] ?? null,
    subscriptions: (credential, pageToken) =>
      call(
        credential,
        'subscriptions',
        { part: 'snippet', mine: true, maxResults: 50, order: 'alphabetical', pageToken },
        SubscriptionListSchema,
      ),
  }
}
