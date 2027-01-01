import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { MediaLinkSaveQualitySchema, MediaLinkSaveStatusSchema } from './media-link-save.cap.js'

/**
 * `media-youtube`: YouTube inside the Media app, read through the home's own Google API key. A
 * hub-placed singleton owned by `addon-media-library` (D1351).
 *
 * The hub never plays and never downloads a video: the app plays it in the official embedded player,
 * and a copy for the library is handed to whoever provides `media-link-save`. Every read is counted
 * against the two daily allowances Google gives the key (searches, and every other read), and every
 * answer that cannot be given says why: a refusal is never an empty list.
 *
 * The person is the caller of the session, never a field of the input. A person held to an age limit
 * is refused `age-limit` on every method.
 *
 * Every `title`, `channelTitle`, `description` and `accountName` here is UNTRUSTED TEXT written by
 * somebody on YouTube. The hub removes control and bidirectional characters from titles and names;
 * a reader shows them as plain text and never builds a path, a command or markup from them.
 */

/** Why a YouTube answer cannot be given. `until` (epoch ms) is when a daily allowance comes back. */
export const YOUTUBE_REFUSALS = [
  /** No API key is set. */
  'no-key',
  /** The day's searches of this key are used up. */
  'searches-finished',
  /** The day's other reads of this key are used up. */
  'reads-finished',
  /** Google refused the key itself (wrong, expired, or restricted to other addresses or apps). */
  'key-refused',
  /** "YouTube Data API v3" is not enabled in the key's Google project: the administrator enables it. */
  'api-not-enabled',
  /** The caller used their own share of the day's searches or reads; the home's day goes on. */
  'share-finished',
  /** Google did not answer, or answered something that cannot be read. */
  'unreachable',
  /** The caller is held to an age limit: nothing of YouTube for them. */
  'age-limit',
  /** The video or channel does not exist, or is private. */
  'not-found',
  /** The pasted text is not a YouTube address of a video or a channel. */
  'invalid-link',
] as const
export const YoutubeRefusalSchema = z.enum(YOUTUBE_REFUSALS)
export type YoutubeRefusal = z.infer<typeof YoutubeRefusalSchema>

export const YoutubeRefusedSchema = z.object({
  ok: z.literal(false),
  reason: YoutubeRefusalSchema,
  /** Epoch ms when it can be asked again; set for the three `-finished` reasons, else `null`. */
  until: z.number().nullable(),
})
export type YoutubeRefused = z.infer<typeof YoutubeRefusedSchema>

export const YoutubeLiveStateSchema = z.enum(['none', 'live', 'upcoming'])
export type YoutubeLiveState = z.infer<typeof YoutubeLiveStateSchema>

export const YoutubeVideoSchema = z.object({
  videoId: z.string(),
  title: z.string(),
  channelId: z.string(),
  channelTitle: z.string(),
  /** Epoch ms; `null` when Google gave no date. */
  publishedAt: z.number().nullable(),
  /** `null` while unknown (a live stream has none). */
  durationSec: z.number().nullable(),
  thumbnailUrl: z.string().nullable(),
  live: YoutubeLiveStateSchema,
  /** People watching a live stream now; `null` when not live or not told. */
  viewers: z.number().nullable(),
  /** The uploader's "made for kids" mark: `true`, `false`, or `null` when Google did not say. Unknown is never "yes". */
  madeForKids: z.boolean().nullable(),
  /** Whether the uploader lets the video play in an embedded player; `null` when not told. */
  embeddable: z.boolean().nullable(),
})
export type YoutubeVideo = z.infer<typeof YoutubeVideoSchema>

export const YoutubeVideoDetailsSchema = YoutubeVideoSchema.extend({
  description: z.string(),
})
export type YoutubeVideoDetails = z.infer<typeof YoutubeVideoDetailsSchema>

export const YoutubeChannelSchema = z.object({
  channelId: z.string(),
  title: z.string(),
  thumbnailUrl: z.string().nullable(),
  /** `null` when not told (a search hit before the channel was read). */
  videoCount: z.number().nullable(),
  /** Followed in Media by the caller. */
  followed: z.boolean(),
})
export type YoutubeChannel = z.infer<typeof YoutubeChannelSchema>

/** One daily allowance of the key in use. */
export const YoutubeAllowanceSchema = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
})
export type YoutubeAllowance = z.infer<typeof YoutubeAllowanceSchema>

/** The day's counts of the key in use, for the whole home. */
export const YoutubeQuotaSchema = z.object({
  searches: YoutubeAllowanceSchema,
  reads: YoutubeAllowanceSchema,
  /** Epoch ms of the next midnight Pacific Time, when Google resets both. */
  resetsAt: z.number(),
})
export type YoutubeQuota = z.infer<typeof YoutubeQuotaSchema>

/** How the caller's own Google account can be linked on this hub. */
export const YoutubeSignInModeSchema = z.enum([
  /** The ordinary sign-in: Google's page, then back to the hub's public address. */
  'redirect',
  /** A code typed (or pasted) on Google's device page. */
  'code',
  /** No Google client is set, or the one set cannot be used from this hub. */
  'unavailable',
])
export type YoutubeSignInMode = z.infer<typeof YoutubeSignInModeSchema>

export const YoutubeAccountStateSchema = z.enum([
  'none',
  'connected',
  /** Google no longer accepts the stored sign-in: the person must sign in again. */
  'needs-sign-in',
])
export type YoutubeAccountState = z.infer<typeof YoutubeAccountStateSchema>

export const YoutubeStatusSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** `missing`: no key. `refused`: Google refused the last call made with it. */
    key: z.enum(['set', 'missing', 'refused']),
    quota: YoutubeQuotaSchema,
    account: YoutubeAccountStateSchema,
    /** The name of the linked Google account's channel, so the person sees which one it is; `null` when none or not told. */
    accountName: z.string().nullable(),
    signIn: YoutubeSignInModeSchema,
    /** The app may offer "Save to the library": the setting is on, somebody provides it and the caller may ask. */
    saveOffered: z.boolean(),
  }),
  YoutubeRefusedSchema,
])
export type YoutubeStatus = z.infer<typeof YoutubeStatusSchema>

export const YoutubeSearchResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    channels: z.array(YoutubeChannelSchema).readonly(),
    videos: z.array(YoutubeVideoSchema).readonly(),
    nextPageToken: z.string().nullable(),
    /** Answered from what the hub kept: no search was spent. */
    cached: z.boolean(),
    quota: YoutubeQuotaSchema,
  }),
  YoutubeRefusedSchema,
])
export type YoutubeSearchResult = z.infer<typeof YoutubeSearchResultSchema>

export const YoutubeChannelPageSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    channel: YoutubeChannelSchema.extend({ description: z.string() }),
    /** Newest first. `tab: 'live'` keeps only what is live now or announced. */
    videos: z.array(YoutubeVideoSchema).readonly(),
    nextPageToken: z.string().nullable(),
  }),
  YoutubeRefusedSchema,
])
export type YoutubeChannelPage = z.infer<typeof YoutubeChannelPageSchema>

export const YoutubeVideoResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), video: YoutubeVideoDetailsSchema }),
  YoutubeRefusedSchema,
])
export type YoutubeVideoResult = z.infer<typeof YoutubeVideoResultSchema>

/** What a pasted address names. */
export const YoutubeLinkResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), kind: z.literal('video'), video: YoutubeVideoDetailsSchema }),
  z.object({ ok: z.literal(true), kind: z.literal('channel'), channel: YoutubeChannelSchema }),
  YoutubeRefusedSchema,
])
export type YoutubeLinkResult = z.infer<typeof YoutubeLinkResultSchema>

export const YoutubeFollowedChannelSchema = YoutubeChannelSchema.extend({
  /** Epoch ms of its newest video the hub knows; `null` when none was read yet. */
  lastVideoAt: z.number().nullable(),
  liveNow: z.boolean(),
})
export type YoutubeFollowedChannel = z.infer<typeof YoutubeFollowedChannelSchema>

export const YoutubeFollowResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), followed: z.boolean() }),
  YoutubeRefusedSchema,
  /** One person follows at most this many channels. */
  z.object({ ok: z.literal(false), reason: z.literal('too-many'), limit: z.number().int() }),
])
export type YoutubeFollowResult = z.infer<typeof YoutubeFollowResultSchema>

export const YoutubeChannelListSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    channels: z.array(YoutubeFollowedChannelSchema).readonly(),
    /** Epoch ms the list was last read from Google; `null` for channels followed in Media. */
    readAt: z.number().nullable(),
  }),
  YoutubeRefusedSchema,
  /** `listSubscriptions` only: the caller linked no Google account, or must sign in again. */
  z.object({ ok: z.literal(false), reason: z.enum(['no-account', 'needs-sign-in']) }),
])
export type YoutubeChannelList = z.infer<typeof YoutubeChannelListSchema>

export const YoutubeFeedSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** Followed channels that are live now. */
    liveNow: z.array(YoutubeVideoSchema).readonly(),
    /** The newest videos of the followed channels, newest first. */
    videos: z.array(YoutubeVideoSchema).readonly(),
    /** Epoch ms of the last scheduled read of the followed channels; `null` before the first. */
    readAt: z.number().nullable(),
  }),
  YoutubeRefusedSchema,
])
export type YoutubeFeed = z.infer<typeof YoutubeFeedSchema>

export const YOUTUBE_SIGN_IN_REFUSALS = [
  'age-limit',
  /** No Google client is set by the administrator. */
  'no-client',
  /** The client set is a web one and the hub has no public https address to return to. */
  'no-public-address',
  'client-refused',
  'unreachable',
  /** A code sign-in was started for this person a moment ago: ask again shortly. */
  'too-soon',
] as const

export const YoutubeSignInStartSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('redirect'),
    attemptId: z.string(),
    /** Google's sign-in page: the app opens it in the browser. */
    url: z.string(),
    expiresAt: z.number(),
  }),
  z.object({
    mode: z.literal('code'),
    attemptId: z.string(),
    /** Google's device page: the app copies `userCode` and opens it. */
    verificationUrl: z.string(),
    userCode: z.string(),
    expiresAt: z.number(),
    /** How often the app may ask `getSignIn`, in seconds. */
    pollSec: z.number(),
  }),
  z.object({ mode: z.literal('refused'), reason: z.enum(YOUTUBE_SIGN_IN_REFUSALS) }),
])
export type YoutubeSignInStart = z.infer<typeof YoutubeSignInStartSchema>

export const YoutubeSignInStateSchema = z.object({
  state: z.enum([
    'waiting',
    /** Google returned; whoever signed in there is asked, on the result page, to confirm the home account. */
    'confirming',
    'connected',
    'denied',
    'expired',
    'failed',
    'unknown',
    /** The caller is held to an age limit. */
    'age-limit',
  ]),
  /** Once `connected`: the name of the Google account's channel that was linked; `null` when not told. */
  accountName: z.string().nullable(),
})
export type YoutubeSignInState = z.infer<typeof YoutubeSignInStateSchema>

export const YOUTUBE_SAVE_REFUSALS = [
  /** The administrator did not turn saving on. The app is told nothing more. */
  'not-offered',
  /** The caller may not ask for a copy (an age limit, or a check this hub requires was not passed). */
  'not-allowed',
  /** No library folder for videos is set. */
  'no-video-folder',
  'invalid-link',
  /** The album is not one folder name, or is not one the caller can add to. */
  'invalid-album',
  /** The caller has as many saves running as one person may: ask again when one ends. */
  'too-many-saves',
  /** Whoever saves links refused or did not answer. */
  'provider-refused',
  'provider-unavailable',
] as const

export const YoutubeSaveResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), requestId: z.string() }),
  z.object({ ok: z.literal(false), reason: z.enum(YOUTUBE_SAVE_REFUSALS) }),
])
export type YoutubeSaveResult = z.infer<typeof YoutubeSaveResultSchema>

export const YoutubeSaveStatusSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), status: MediaLinkSaveStatusSchema }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['not-offered', 'not-allowed', 'provider-unavailable']),
  }),
])
export type YoutubeSaveStatus = z.infer<typeof YoutubeSaveStatusSchema>

/** What the administrator's settings page shows next to its fields. */
export const YoutubeSetupSchema = z.object({
  key: z.enum(['set', 'missing', 'refused']),
  quota: YoutubeQuotaSchema,
  /** Which Google client this hub can use: a web one needs a public https address. */
  clientToCreate: z.enum(['web', 'tv']),
  /** The client type chosen in the settings, and whether its id and secret are set. */
  client: z.object({ kind: z.enum(['web', 'tv']), set: z.boolean() }),
  /** The exact return address to paste into a web client; `null` without a public https address. */
  returnAddress: z.string().nullable(),
  save: z.object({
    enabled: z.boolean(),
    /** Whether somebody provides `media-link-save`; `unknown` when that could not be asked. */
    provider: z.enum(['present', 'absent', 'unknown']),
  }),
  linkedAccounts: z.number().int().nonnegative(),
})
export type YoutubeSetup = z.infer<typeof YoutubeSetupSchema>

/** The answer of the key check, in words the page can show as they are. */
export const YoutubeKeyCheckSchema = z.object({
  result: z.enum([
    'works',
    'no-key',
    'key-refused',
    'api-not-enabled',
    'reads-finished',
    'unreachable',
  ]),
  /** Google's own short reason when it refused (`API_KEY_INVALID`, `accessNotConfigured`…), never the key. */
  detail: z.string().nullable(),
})
export type YoutubeKeyCheck = z.infer<typeof YoutubeKeyCheckSchema>

export const mediaYoutubeCapability = {
  name: 'media-youtube',
  scope: 'system',
  mode: 'singleton',
  // Who may open Media may use YouTube: the `media.library` viewer feature (D921).
  role: { feature: 'media.library' },
  methods: {
    /** Whether YouTube can be used by the caller, the day's counts, and what the app may offer. Costs nothing. */
    getOverview: method(z.object({}), YoutubeStatusSchema, { caller: 'required' }),
    /**
     * Channels and videos for a text. One search of the day's 100, plus one or two other reads for
     * durations and the made-for-kids mark; the same text asked again within a day costs nothing.
     * `madeForKidsOnly` keeps only videos marked so (unknown is left out) and no channels.
     */
    search: method(
      z.object({
        query: z.string().min(1).max(200),
        madeForKidsOnly: z.boolean().optional(),
        pageToken: z.string().min(1).max(200).optional(),
      }),
      YoutubeSearchResultSchema,
      { caller: 'required' },
    ),
    /** What a pasted address names: a video or a channel. One read, no search. */
    openLink: method(z.object({ url: z.string().min(1).max(2048) }), YoutubeLinkResultSchema, {
      caller: 'required',
    }),
    /** A channel with its newest videos (`tab: 'videos'`) or what is live or announced (`tab: 'live'`). */
    getChannel: method(
      z.object({
        channelId: z.string().min(1).max(64),
        tab: z.enum(['videos', 'live']).optional(),
        pageToken: z.string().min(1).max(200).optional(),
      }),
      YoutubeChannelPageSchema,
      { caller: 'required' },
    ),
    getVideo: method(z.object({ videoId: z.string().min(1).max(32) }), YoutubeVideoResultSchema, {
      caller: 'required',
    }),
    /** Follow a channel in Media: no Google account is needed and nothing is written at Google. */
    follow: method(z.object({ channelId: z.string().min(1).max(64) }), YoutubeFollowResultSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    unfollow: method(
      z.object({ channelId: z.string().min(1).max(64) }),
      YoutubeFollowResultSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /** The channels the caller follows in Media, with their newest video and whether they are live. Costs nothing. */
    listFollowed: method(z.object({}), YoutubeChannelListSchema, { caller: 'required' }),
    /** New videos of the caller's followed channels and who is live now, from the scheduled read. Costs nothing. */
    getFeed: method(z.object({}), YoutubeFeedSchema, { caller: 'required' }),
    /** Start linking the caller's own Google account (read-only). The answer says which way this hub can do it. */
    startSignIn: method(z.object({}), YoutubeSignInStartSchema, {
      kind: 'mutation',
      caller: 'required',
    }),
    /** Where the caller's sign-in attempt is. With the code way the hub asks Google here, no faster than Google allows. */
    getSignIn: method(
      z.object({ attemptId: z.string().min(1).max(64) }),
      YoutubeSignInStateSchema,
      {
        kind: 'mutation',
        caller: 'required',
      },
    ),
    /** Forget the caller's Google account here and revoke it at Google. `revoked: false`: forgotten here, Google did not confirm. */
    disconnectAccount: method(
      z.object({}),
      z.object({ disconnected: z.boolean(), revoked: z.boolean() }),
      { kind: 'mutation', caller: 'required' },
    ),
    /** The caller's own YouTube subscriptions, read from their account about once an hour. */
    listSubscriptions: method(z.object({}), YoutubeChannelListSchema, { caller: 'required' }),
    /**
     * Ask whoever provides `media-link-save` to put a copy of a video in the library. Refused
     * `not-offered` unless the administrator turned it on; the key and the Google sign-in never go
     * with the request.
     */
    saveToLibrary: method(
      z.object({
        videoId: z.string().min(1).max(32),
        /** The album (a folder of the Videos section) the copy goes in. */
        album: z.string().min(1).max(120),
        quality: MediaLinkSaveQualitySchema.optional(),
        subtitles: z.boolean().optional(),
        /** A proof a stricter surface asks for (the Kids PIN, checked by the hub); ignored where none is required. */
        proof: z.string().min(1).max(256).meta({ secret: true }).optional(),
      }),
      YoutubeSaveResultSchema,
      { kind: 'mutation', caller: 'required' },
    ),
    /**
     * Where a copy the caller asked for is. Only an administrator is told the file's path and the
     * provider's own words; anybody else gets `null` for both.
     */
    getSave: method(
      z.object({
        requestId: z.string().min(1).max(128),
        /** The same proof `saveToLibrary` takes. */
        proof: z.string().min(1).max(256).meta({ secret: true }).optional(),
      }),
      YoutubeSaveStatusSchema,
      // A mutation so the proof travels in the body, never in an address.
      { kind: 'mutation', caller: 'required' },
    ),
    /** What the settings page shows: which Google client to create, the return address, the counts. */
    getSetup: method(z.object({}), YoutubeSetupSchema, {
      auth: 'admin',
      role: 'admin',
      caller: 'required',
    }),
    /** Try the key with one read and say in words whether it works. */
    checkKey: method(z.object({}), YoutubeKeyCheckSchema, {
      auth: 'admin',
      role: 'admin',
      kind: 'mutation',
      caller: 'required',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'YouTube in Media is a viewer app surface, not a device action',
  },
} as const satisfies CapabilityDefinition

export type IMediaYoutubeProvider = InferProvider<typeof mediaYoutubeCapability>
