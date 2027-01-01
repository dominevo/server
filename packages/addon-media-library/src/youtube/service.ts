/**
 * What a person asks of YouTube in Media. The person is always the caller; one held to an age limit
 * is refused everything here (Kids brings its own rules). Followed channels and the feed are
 * answered from what the scheduled read kept, so opening the page costs nothing.
 */
import type {
  IScopedLogger,
  YoutubeChannel,
  YoutubeChannelList,
  YoutubeChannelPage,
  YoutubeFeed,
  YoutubeFollowedChannel,
  YoutubeFollowResult,
  YoutubeKeyCheck,
  YoutubeLinkResult,
  YoutubeRefused,
  YoutubeSearchResult,
  YoutubeSetup,
  YoutubeStatus,
  YoutubeVideo,
  YoutubeVideoDetails,
  YoutubeVideoResult,
} from '@dominevo/types'
import type { AgeLimit } from '../visibility.js'
import type { YoutubeApi } from './api.js'
import { acceptableReturnOrigin, type YoutubeAccounts } from './accounts.js'
import { type FollowStore, MAX_FOLLOWS_PER_PERSON } from './follows.js'
import { isChannelId, isVideoId, parseYoutubeLink } from './links.js'
import {
  type Asker,
  refused,
  type StoredChannel,
  type YoutubeReads,
  type YoutubeSettings,
} from './reads.js'
import type { SaverPresence, YoutubeSaves } from './save.js'

export interface YoutubeCaller {
  readonly userId: string
  readonly isAdmin: boolean
}

export interface YoutubeServiceDeps {
  readonly api: YoutubeApi
  readonly reads: YoutubeReads
  readonly follows: FollowStore
  readonly accounts: YoutubeAccounts
  readonly saves: YoutubeSaves
  readonly settings: () => Promise<YoutubeSettings>
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  readonly publicOrigin: () => Promise<string | null>
  readonly saverPresence: () => Promise<SaverPresence>
  /** Epoch ms of the last scheduled read of the followed channels; `null` before the first. */
  readonly lastScheduledRead: () => number | null
  readonly logger: IScopedLogger
}

/** Newest videos of one channel looked at for the feed. */
export const FEED_PER_CHANNEL = 10
const FEED_MAX = 60

const listed = ({ description: _description, ...video }: YoutubeVideoDetails): YoutubeVideo => video

const person = (caller: YoutubeCaller): Asker => ({ kind: 'person', userId: caller.userId })

const newestFirst = (a: YoutubeVideo, b: YoutubeVideo): number =>
  (b.publishedAt ?? 0) - (a.publishedAt ?? 0)

export class YoutubeService {
  constructor(private readonly deps: YoutubeServiceDeps) {}

  /** `null` when the caller may use YouTube; else the refusal. Throws when the limit cannot be read. */
  private async barred(caller: YoutubeCaller): Promise<YoutubeRefused | null> {
    const limit = await this.deps.ageLimitOf(caller.userId)
    if (limit.maxAge === null) return null
    this.deps.logger.info('youtube refused: the person is held to an age limit', {
      meta: { userId: caller.userId },
    })
    return refused('age-limit')
  }

  private channelFor(channel: StoredChannel, followed: ReadonlySet<string>): YoutubeChannel {
    return {
      channelId: channel.channelId,
      title: channel.title,
      thumbnailUrl: channel.thumbnailUrl,
      videoCount: channel.videoCount,
      followed: followed.has(channel.channelId),
    }
  }

  private async followedIds(userId: string): Promise<ReadonlySet<string>> {
    return new Set((await this.deps.follows.of(userId)).map((row) => row.channelId))
  }

  async overview(caller: YoutubeCaller): Promise<YoutubeStatus> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    return {
      ok: true,
      key: await this.deps.reads.keyState(),
      quota: await this.deps.reads.quota(),
      account: await this.deps.accounts.stateOf(caller.userId),
      accountName: await this.deps.accounts.nameOf(caller.userId),
      signIn: await this.deps.accounts.mode(),
      saveOffered: await this.deps.saves.offeredTo({
        userId: caller.userId,
        isAdmin: caller.isAdmin,
      }),
    }
  }

  async search(
    caller: YoutubeCaller,
    input: {
      readonly query: string
      readonly madeForKidsOnly?: boolean
      readonly pageToken?: string
    },
  ): Promise<YoutubeSearchResult> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    const { reads } = this.deps
    const found = await reads.search(input.query, input.pageToken, person(caller))
    if (!found.ok) return found
    const kidsOnly = input.madeForKidsOnly === true
    const videos = await reads.videos(found.value.videoIds, person(caller))
    if (!videos.ok) return videos
    // Marked so by the uploader, and told so by Google: unknown is left out.
    const shown = found.value.videoIds
      .map((id) => videos.value.get(id))
      .filter((video) => video !== undefined)
      .filter((video) => !kidsOnly || video.madeForKids === true)
      .map(listed)
    let channels: YoutubeChannel[] = []
    if (!kidsOnly && found.value.channelIds.length > 0) {
      const read = await reads.channels(found.value.channelIds, person(caller))
      if (!read.ok) return read
      const followed = await this.followedIds(caller.userId)
      channels = found.value.channelIds
        .map((id) => read.value.get(id))
        .filter((channel) => channel !== undefined)
        .map((channel) => this.channelFor(channel, followed))
    }
    return {
      ok: true,
      channels,
      videos: shown,
      nextPageToken: found.value.nextPage,
      cached: found.value.cached,
      quota: await reads.quota(),
    }
  }

  private async videoById(videoId: string, by: Asker): Promise<YoutubeVideoResult> {
    if (!isVideoId(videoId)) return refused('not-found')
    const read = await this.deps.reads.videos([videoId], by)
    if (!read.ok) return read
    const video = read.value.get(videoId)
    return video === undefined ? refused('not-found') : { ok: true, video }
  }

  async video(caller: YoutubeCaller, videoId: string): Promise<YoutubeVideoResult> {
    return (await this.barred(caller)) ?? this.videoById(videoId, person(caller))
  }

  async openLink(caller: YoutubeCaller, url: string): Promise<YoutubeLinkResult> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    const link = parseYoutubeLink(url)
    if (link === null) return refused('invalid-link')
    if (link.kind === 'video') {
      const video = await this.videoById(link.videoId, person(caller))
      return video.ok ? { ok: true, kind: 'video', video: video.video } : video
    }
    let channelId: string
    if (link.kind === 'channel') channelId = link.channelId
    else {
      const named = await this.deps.reads.channelIdOfHandle(link.handle, person(caller))
      if (!named.ok) return named
      channelId = named.value
    }
    const read = await this.deps.reads.channels([channelId], person(caller))
    if (!read.ok) return read
    const channel = read.value.get(channelId)
    if (channel === undefined) return refused('not-found')
    return {
      ok: true,
      kind: 'channel',
      channel: this.channelFor(channel, await this.followedIds(caller.userId)),
    }
  }

  async channel(
    caller: YoutubeCaller,
    input: {
      readonly channelId: string
      readonly tab?: 'videos' | 'live'
      readonly pageToken?: string
    },
  ): Promise<YoutubeChannelPage> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    if (!isChannelId(input.channelId)) return refused('not-found')
    const { reads } = this.deps
    const read = await reads.channels([input.channelId], person(caller))
    if (!read.ok) return read
    const channel = read.value.get(input.channelId)
    if (channel === undefined) return refused('not-found')
    const uploads = await reads.uploads(
      channel,
      person(caller),
      input.pageToken === undefined ? {} : { pageToken: input.pageToken },
    )
    if (!uploads.ok) return uploads
    const videos = await reads.videos(uploads.value.videoIds, person(caller))
    if (!videos.ok) return videos
    const all = uploads.value.videoIds
      .map((id) => videos.value.get(id))
      .filter((video) => video !== undefined)
      .map(listed)
    return {
      ok: true,
      channel: {
        ...this.channelFor(channel, await this.followedIds(caller.userId)),
        description: channel.description,
      },
      videos: input.tab === 'live' ? all.filter((video) => video.live !== 'none') : all,
      nextPageToken: uploads.value.nextPage,
    }
  }

  async follow(caller: YoutubeCaller, channelId: string): Promise<YoutubeFollowResult> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    if (!isChannelId(channelId)) return refused('not-found')
    const { reads, follows } = this.deps
    // The channel must exist; reading it and its newest videos now fills the feed at once.
    const read = await reads.channels([channelId], person(caller))
    if (!read.ok) return read
    const channel = read.value.get(channelId)
    if (channel === undefined) return refused('not-found')
    if (!(await follows.follow(caller.userId, channelId))) {
      return { ok: false, reason: 'too-many', limit: MAX_FOLLOWS_PER_PERSON }
    }
    const uploads = await reads.uploads(channel, person(caller))
    if (uploads.ok) {
      await reads.videos(uploads.value.videoIds.slice(0, FEED_PER_CHANNEL), person(caller))
    }
    return { ok: true, followed: true }
  }

  async unfollow(caller: YoutubeCaller, channelId: string): Promise<YoutubeFollowResult> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    await this.deps.follows.unfollow(caller.userId, channelId)
    return { ok: true, followed: false }
  }

  /** The newest videos the hub holds of a channel. Costs nothing. */
  private async keptOf(channelId: string): Promise<readonly YoutubeVideo[]> {
    const kept = await this.deps.reads.keptUploads(channelId)
    if (kept === null) return []
    const videos: YoutubeVideo[] = []
    for (const id of kept.ids.slice(0, FEED_PER_CHANNEL)) {
      const video = await this.deps.reads.keptVideo(id)
      if (video !== null) videos.push(listed(video))
    }
    return videos
  }

  private async decorated(channel: YoutubeChannel): Promise<YoutubeFollowedChannel> {
    const videos = await this.keptOf(channel.channelId)
    const times = videos.map((video) => video.publishedAt).filter((at) => at !== null)
    return {
      ...channel,
      lastVideoAt: times.length === 0 ? null : Math.max(...times),
      liveNow: videos.some((video) => video.live === 'live'),
    }
  }

  async listFollowed(caller: YoutubeCaller): Promise<YoutubeChannelList> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    const rows = await this.deps.follows.of(caller.userId)
    const channels: YoutubeFollowedChannel[] = []
    for (const row of rows) {
      const kept = await this.deps.reads.keptChannel(row.channelId)
      channels.push(
        await this.decorated({
          channelId: row.channelId,
          // A channel whose data aged out and was not read again yet: named by its id until the next read.
          title: kept?.title ?? row.channelId,
          thumbnailUrl: kept?.thumbnailUrl ?? null,
          videoCount: kept?.videoCount ?? null,
          followed: true,
        }),
      )
    }
    channels.sort((a, b) => (b.lastVideoAt ?? 0) - (a.lastVideoAt ?? 0))
    return { ok: true, channels, readAt: this.deps.lastScheduledRead() }
  }

  async feed(caller: YoutubeCaller): Promise<YoutubeFeed> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    const all: YoutubeVideo[] = []
    for (const row of await this.deps.follows.of(caller.userId)) {
      all.push(...(await this.keptOf(row.channelId)))
    }
    return {
      ok: true,
      liveNow: all.filter((video) => video.live === 'live'),
      videos: all
        .filter((video) => video.live === 'none')
        .sort(newestFirst)
        .slice(0, FEED_MAX),
      readAt: this.deps.lastScheduledRead(),
    }
  }

  async listSubscriptions(caller: YoutubeCaller): Promise<YoutubeChannelList> {
    const bar = await this.barred(caller)
    if (bar !== null) return bar
    const read = await this.deps.accounts.subscriptions(caller.userId, person(caller))
    if (!read.ok) {
      if (read.reason === 'no-account' || read.reason === 'needs-sign-in') {
        return { ok: false, reason: read.reason }
      }
      if (!('until' in read)) return refused('unreachable')
      return refused(read.reason, read.until)
    }
    const followed = await this.followedIds(caller.userId)
    const channels: YoutubeFollowedChannel[] = []
    for (const subscription of read.channels) {
      channels.push(
        await this.decorated({
          ...subscription,
          videoCount: null,
          followed: followed.has(subscription.channelId),
        }),
      )
    }
    return { ok: true, channels, readAt: read.readAt }
  }

  /** The title the hub holds of a video, for naming a saved copy. Costs nothing. */
  async keptTitle(videoId: string): Promise<string | null> {
    return (await this.deps.reads.keptVideo(videoId))?.title ?? null
  }

  /** May the caller use the account methods; the refusal for those that answer in their own shape. */
  async barredFromAccount(caller: YoutubeCaller): Promise<boolean> {
    return (await this.barred(caller)) !== null
  }

  async setup(): Promise<YoutubeSetup> {
    const settings = await this.deps.settings()
    const origin = acceptableReturnOrigin(await this.deps.publicOrigin())
    return {
      key: await this.deps.reads.keyState(),
      quota: await this.deps.reads.quota(),
      clientToCreate: origin === null ? 'tv' : 'web',
      client: {
        kind: settings.clientKind,
        set: settings.clientId !== '' && settings.clientSecret !== '',
      },
      returnAddress: origin === null ? null : this.deps.accounts.returnAddress(origin),
      save: { enabled: settings.saveEnabled, provider: await this.deps.saverPresence() },
      linkedAccounts: await this.deps.accounts.count(),
    }
  }

  /** Try the key with one counted read that names no real video. */
  async checkKey(): Promise<YoutubeKeyCheck> {
    const { read, detail } = await this.deps.reads.callDetailed(
      { kind: 'check' },
      'reads',
      'key check',
      (credential) =>
        // No id matches: the answer is an empty list when the key works, a refusal when it does not.
        this.deps.api.videos(credential, ['00000000000']),
    )
    if (read.ok) return { result: 'works', detail: null }
    if (read.reason === 'no-key') return { result: 'no-key', detail: null }
    if (read.reason === 'key-refused') return { result: 'key-refused', detail }
    if (read.reason === 'api-not-enabled') return { result: 'api-not-enabled', detail }
    if (read.reason === 'reads-finished') return { result: 'reads-finished', detail }
    return { result: 'unreachable', detail }
  }
}
