/**
 * A fake of Google for the YouTube specs: the Data API and the OAuth endpoints, answered in memory
 * behind the real `createRemoteFetch` (https only, public host, bounded). No real call, no real key,
 * invented channels.
 */
import { createRemoteFetch, type RemoteFetch } from '../remote-fetch.js'

export interface FakeVideo {
  readonly id: string
  readonly channelId: string
  readonly title: string
  readonly publishedAt: string
  readonly duration?: string
  /** Left out: Google says nothing, the mark is unknown. */
  readonly madeForKids?: boolean
  readonly live?: 'live' | 'upcoming' | 'none'
  readonly viewers?: number
}

export interface FakeChannel {
  readonly id: string
  readonly title: string
  readonly handle?: string
  /** Newest first. */
  readonly uploads: readonly string[]
}

export interface FakeCall {
  readonly url: string
  readonly host: string
  readonly resource: string
  readonly query: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

/** `UC` + 22 characters, as YouTube's channel ids are shaped. Invented. */
export const channelId = (n: number): string => `UC${String(n).padStart(22, 'x')}`
/** 11 characters, as YouTube's video ids are shaped. Invented. */
export const videoId = (n: number): string => `v${String(n).padStart(10, '0')}`
const uploadsOf = (id: string): string => `UU${id.slice(2)}`

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const apiError = (status: number, reason: string, detail?: string): Response =>
  json(status, {
    error: {
      code: status,
      message: 'refused',
      errors: [{ reason, domain: 'youtube' }],
      ...(detail === undefined ? {} : { details: [{ reason: detail }] }),
    },
  })

export class FakeGoogle {
  readonly calls: FakeCall[] = []
  readonly keys = new Set<string>()
  readonly channels = new Map<string, FakeChannel>()
  readonly videos = new Map<string, FakeVideo>()
  readonly searches = new Map<
    string,
    { videoIds: readonly string[]; channelIds: readonly string[] }
  >()
  /** Resources Google answers `quotaExceeded` for. */
  readonly quotaExceeded = new Set<string>()
  /** Resources Google answers 403 for, with the reason it gives. */
  readonly forbidden = new Map<string, string>()
  /** Channels whose uploads list Google will not show (403). */
  readonly closedUploads = new Set<string>()
  /** Resources Google answers with a redirect to this address. */
  readonly redirects = new Map<string, string>()
  /** "YouTube Data API v3" is switched off in the project. */
  apiDisabled = false
  /** Google does not answer a request that was sent. */
  down = false
  /** The name does not resolve: nothing leaves the machine. */
  offline = false
  /** While set, every answer waits for it: calls stay in flight. */
  hold: Promise<void> | null = null
  /** The cursor Google gives with a search answer, by text. */
  readonly searchNextPage = new Map<string, string>()
  /** The title of the channel of the account that signs in; `null`: the account has none. */
  ownChannelTitle: string | null = 'Ann on YouTube'
  // OAuth
  client = { id: 'client-id.apps.example', secret: 'client-secret-value' }
  deviceApproved: 'pending' | 'approved' | 'denied' = 'pending'
  readonly accessTokens = new Set<string>()
  readonly refreshTokens = new Set<string>()
  readonly revoked: string[] = []
  /** The code Google hands back on a redirect. */
  authCode = 'auth-code-1'
  subscriptions: readonly string[] = []
  private minted = 0

  readonly fetch: RemoteFetch = createRemoteFetch({
    fetchImpl: (input, init) => this.answer(String(input), init),
    resolve: async () => {
      if (this.offline) throw new Error('getaddrinfo ENOTFOUND')
      return ['203.0.113.10']
    },
  })

  count(resource: string): number {
    return this.calls.filter((call) => call.resource === resource).length
  }

  addChannel(n: number, uploads: readonly FakeVideo[] = [], handle?: string): FakeChannel {
    const channel: FakeChannel = {
      id: channelId(n),
      title: `Channel ${String(n)}`,
      uploads: uploads.map((video) => video.id),
      ...(handle === undefined ? {} : { handle }),
    }
    this.channels.set(channel.id, channel)
    for (const video of uploads) this.videos.set(video.id, video)
    return channel
  }

  video(n: number, channel: number, over: Partial<FakeVideo> = {}): FakeVideo {
    return {
      id: videoId(n),
      channelId: channelId(channel),
      title: `Video ${String(n)}`,
      publishedAt: new Date(Date.UTC(2026, 11, 1) + n * 3_600_000).toISOString(),
      duration: 'PT12M40S',
      ...over,
    }
  }

  private mint(kind: 'access' | 'refresh'): string {
    this.minted += 1
    const token = `${kind}-token-${String(this.minted)}`
    ;(kind === 'access' ? this.accessTokens : this.refreshTokens).add(token)
    return token
  }

  private async answer(url: string, init: RequestInit | undefined): Promise<Response> {
    const parsed = new URL(url)
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, name) => {
      headers[name.toLowerCase()] = value
    })
    const body = typeof init?.body === 'string' ? init.body : ''
    const resource = parsed.pathname.replace(/^\/youtube\/v3\//, '').replace(/^\//, '')
    const query = Object.fromEntries(parsed.searchParams)
    this.calls.push({ url, host: parsed.hostname, resource, query, headers, body })
    if (this.hold !== null) await this.hold
    if (this.down) throw new TypeError('fetch failed')
    const location = this.redirects.get(resource)
    if (location !== undefined) return new Response(null, { status: 307, headers: { location } })
    if (parsed.hostname === 'oauth2.googleapis.com')
      return this.oauth(resource, new URLSearchParams(body))
    if (parsed.hostname !== 'www.googleapis.com') return json(404, {})
    return this.api(resource, query, headers)
  }

  private snippet(video: FakeVideo): Record<string, unknown> {
    return {
      title: video.title,
      description: `About ${video.title}`,
      channelId: video.channelId,
      channelTitle: this.channels.get(video.channelId)?.title ?? '',
      publishedAt: video.publishedAt,
      thumbnails: { medium: { url: `https://i.example.invalid/${video.id}.jpg` } },
      liveBroadcastContent: video.live ?? 'none',
    }
  }

  private api(
    resource: string,
    query: Readonly<Record<string, string>>,
    headers: Readonly<Record<string, string>>,
  ): Response {
    const bearer = headers['authorization']?.replace(/^Bearer /, '')
    const viaAccount = resource === 'subscriptions' || query['mine'] === 'true'
    if (viaAccount) {
      if (bearer === undefined || !this.accessTokens.has(bearer)) return apiError(401, 'authError')
    } else if (!this.keys.has(headers['x-goog-api-key'] ?? '')) {
      return apiError(400, 'badRequest', 'API_KEY_INVALID')
    }
    if (this.apiDisabled) return apiError(403, 'accessNotConfigured', 'SERVICE_DISABLED')
    if (this.quotaExceeded.has(resource)) return apiError(403, 'quotaExceeded')
    const refusal = this.forbidden.get(resource)
    if (refusal !== undefined) return apiError(403, refusal)
    const ids = (query['id'] ?? '').split(',').filter((id) => id !== '')
    if (resource === 'search') {
      const found = this.searches.get(query['q'] ?? '') ?? { videoIds: [], channelIds: [] }
      const next =
        query['pageToken'] === undefined ? this.searchNextPage.get(query['q'] ?? '') : undefined
      return json(200, {
        ...(next === undefined ? {} : { nextPageToken: next }),
        items: [
          ...found.channelIds.map((id) => ({
            id: { kind: 'youtube#channel', channelId: id },
            snippet: { title: this.channels.get(id)?.title ?? '' },
          })),
          ...found.videoIds.map((id) => ({
            id: { kind: 'youtube#video', videoId: id },
            snippet: { title: this.videos.get(id)?.title ?? '' },
          })),
        ],
      })
    }
    if (resource === 'videos') {
      return json(200, {
        items: ids
          .map((id) => this.videos.get(id))
          .filter((video) => video !== undefined)
          .map((video) => ({
            id: video.id,
            snippet: this.snippet(video),
            contentDetails: {
              duration: video.live === 'live' ? 'P0D' : (video.duration ?? 'PT1M'),
            },
            status: {
              embeddable: true,
              ...(video.madeForKids === undefined ? {} : { madeForKids: video.madeForKids }),
            },
            ...(video.viewers === undefined
              ? {}
              : { liveStreamingDetails: { concurrentViewers: String(video.viewers) } }),
          })),
      })
    }
    if (resource === 'channels' && query['mine'] === 'true') {
      return json(200, {
        items:
          this.ownChannelTitle === null
            ? []
            : [{ id: channelId(9000), snippet: { title: this.ownChannelTitle } }],
      })
    }
    if (resource === 'channels') {
      const handle = query['forHandle']
      const wanted =
        handle === undefined
          ? ids.map((id) => this.channels.get(id))
          : [...this.channels.values()].filter((channel) => channel.handle === handle)
      return json(200, {
        items: wanted
          .filter((channel) => channel !== undefined)
          .map((channel) => ({
            id: channel.id,
            snippet: {
              title: channel.title,
              description: `About ${channel.title}`,
              thumbnails: { default: { url: `https://i.example.invalid/${channel.id}.jpg` } },
            },
            contentDetails: { relatedPlaylists: { uploads: uploadsOf(channel.id) } },
            statistics: { videoCount: String(channel.uploads.length) },
          })),
      })
    }
    if (resource === 'playlistItems') {
      const channel = [...this.channels.values()].find(
        (candidate) => uploadsOf(candidate.id) === query['playlistId'],
      )
      if (channel === undefined) return apiError(404, 'playlistNotFound')
      if (this.closedUploads.has(channel.id)) return apiError(403, 'playlistItemsNotAccessible')
      const max = Number(query['maxResults'] ?? '5')
      return json(200, {
        items: channel.uploads.slice(0, max).map((id) => ({
          snippet: { title: this.videos.get(id)?.title ?? '', resourceId: { videoId: id } },
          contentDetails: { videoId: id },
        })),
      })
    }
    if (resource === 'subscriptions') {
      return json(200, {
        items: this.subscriptions.map((id) => ({
          snippet: { title: this.channels.get(id)?.title ?? id, resourceId: { channelId: id } },
        })),
      })
    }
    return json(404, {})
  }

  private oauth(resource: string, form: URLSearchParams): Response {
    if (resource === 'revoke') {
      const token = form.get('token') ?? ''
      if (!this.refreshTokens.has(token) && !this.accessTokens.has(token)) {
        return json(400, { error: 'invalid_token' })
      }
      this.revoked.push(token)
      this.refreshTokens.delete(token)
      this.accessTokens.clear()
      return json(200, {})
    }
    if (form.get('client_id') !== this.client.id) return json(401, { error: 'invalid_client' })
    if (resource === 'device/code') {
      return json(200, {
        device_code: 'device-code-1',
        user_code: 'ABCD-EFGH',
        verification_url: 'https://www.google.com/device',
        expires_in: 1800,
        interval: 5,
      })
    }
    if (resource !== 'token') return json(404, {})
    if (form.get('client_secret') !== this.client.secret)
      return json(401, { error: 'invalid_client' })
    const grant = form.get('grant_type')
    const granted = (refresh: boolean): Response =>
      json(200, {
        access_token: this.mint('access'),
        expires_in: 3600,
        ...(refresh ? { refresh_token: this.mint('refresh') } : {}),
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        token_type: 'Bearer',
      })
    if (grant === 'urn:ietf:params:oauth:grant-type:device_code') {
      if (this.deviceApproved === 'pending') return json(428, { error: 'authorization_pending' })
      if (this.deviceApproved === 'denied') return json(403, { error: 'access_denied' })
      return granted(true)
    }
    if (grant === 'authorization_code') {
      if (form.get('code') !== this.authCode) return json(400, { error: 'invalid_grant' })
      // A code is good once.
      this.authCode = `${this.authCode}-used`
      return granted(true)
    }
    if (grant === 'refresh_token') {
      if (!this.refreshTokens.has(form.get('refresh_token') ?? ''))
        return json(400, { error: 'invalid_grant' })
      return granted(false)
    }
    return json(400, { error: 'unsupported_grant_type' })
  }
}
