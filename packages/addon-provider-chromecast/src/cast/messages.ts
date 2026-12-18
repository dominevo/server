import type { IMediaPlayerProvider } from '@dominevo/types'
import { z } from 'zod'

export const NS_CONNECTION = 'urn:x-cast:com.google.cast.tp.connection'
export const NS_HEARTBEAT = 'urn:x-cast:com.google.cast.tp.heartbeat'
export const NS_RECEIVER = 'urn:x-cast:com.google.cast.receiver'
export const NS_MEDIA = 'urn:x-cast:com.google.cast.media'

export const SENDER_ID = 'sender-0'
export const PLATFORM_RECEIVER_ID = 'receiver-0'

/** The stock media receiver app every cast device carries. */
export const DEFAULT_MEDIA_RECEIVER_APP_ID = 'CC1AD845'

/**
 * The Backdrop app a receiver shows when nothing is cast. Receivers normally flag it with
 * `isIdleScreen`; this id covers a firmware that leaves the flag out, so the idle screen is
 * never mistaken for foreign playback.
 */
export const IDLE_SCREEN_APP_ID = 'E8C28D3C'

/** An idle screen is the receiver's resting state, not an app that is running. */
export function isIdleScreenApp(app: CastApplication): boolean {
  return app.isIdleScreen ?? app.appId === IDLE_SCREEN_APP_ID
}

export const CastPlayerStateSchema = z.enum(['IDLE', 'PLAYING', 'PAUSED', 'BUFFERING'])
export type CastPlayerState = z.infer<typeof CastPlayerStateSchema>

const CastApplicationSchema = z.object({
  appId: z.string(),
  sessionId: z.string(),
  transportId: z.string(),
  /** True when the receiver says this app is its idle screen, not something playing. */
  isIdleScreen: z.boolean().optional(),
  displayName: z.string().optional(),
})
export type CastApplication = z.infer<typeof CastApplicationSchema>

const ReceiverStatusSchema = z.object({
  type: z.literal('RECEIVER_STATUS'),
  requestId: z.number().optional(),
  status: z.object({
    applications: z.array(CastApplicationSchema).optional(),
    volume: z.object({ level: z.number().optional(), muted: z.boolean().optional() }).optional(),
  }),
})

const MediaStatusEntrySchema = z.object({
  mediaSessionId: z.number(),
  playerState: z.string(),
  idleReason: z.string().optional(),
  currentTime: z.number().optional(),
  media: z.object({ contentId: z.string().optional(), duration: z.number().optional() }).optional(),
})
export type MediaStatusEntry = z.infer<typeof MediaStatusEntrySchema>

const MediaStatusSchema = z.object({
  type: z.literal('MEDIA_STATUS'),
  requestId: z.number().optional(),
  status: z.array(MediaStatusEntrySchema),
})

export const CastErrorTypeSchema = z.enum([
  'INVALID_REQUEST',
  'LOAD_FAILED',
  'LOAD_CANCELLED',
  'LAUNCH_ERROR',
  'INVALID_PLAYER_STATE',
])

const ErrorMessageSchema = z.object({
  type: CastErrorTypeSchema,
  requestId: z.number().optional(),
  reason: z.string().optional(),
})

const KeepaliveSchema = z.object({ type: z.enum(['PING', 'PONG', 'CLOSE']) })

/** The least a reply must carry to be matched to a request, for a payload no schema above knows. */
export const UnrecognisedReplySchema = z.object({
  type: z.string(),
  requestId: z.number().optional(),
})

/** Every inbound payload the connection understands; anything else fails the parse and is logged. */
export const CastInboundSchema = z.union([
  ReceiverStatusSchema,
  MediaStatusSchema,
  ErrorMessageSchema,
  KeepaliveSchema,
])
export type CastInbound = z.infer<typeof CastInboundSchema>

type PlayMediaInput = Parameters<NonNullable<IMediaPlayerProvider['playMedia']>>[0]

/** What a sender asks a receiver to play: the shared fields of the cap's play-media input. Times are ms. */
export type CastLoadRequest = Pick<
  PlayMediaInput,
  'mediaId' | 'startPositionMs' | 'title' | 'imageUrl' | 'subtitles' | 'activeSubtitleIndex'
> & {
  /** A receiver cannot guess the container, so unlike the cap it is required here. */
  readonly contentType: string
}

export interface CastReceiverSnapshot {
  readonly appId: string | null
  readonly sessionId: string | null
  readonly playerState: CastPlayerState | null
  readonly idleReason: string | null
  readonly currentTimeMs: number | null
  /** Ms epoch when the receiver reported `currentTimeMs`; `null` while it reported no position. */
  readonly positionReportedAtMs: number | null
  /** True from the moment a running app was found without a link of ours until its media status arrives. */
  readonly mediaPending: boolean
  readonly durationMs: number | null
  readonly contentId: string | null
  readonly volume: number | null
  readonly muted: boolean | null
}

export interface CastAppSession {
  readonly appId: string
  readonly sessionId: string
  /** The destination of every media-namespace message for this app. */
  readonly transportId: string
}
