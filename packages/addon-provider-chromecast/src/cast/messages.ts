import { z } from 'zod'

export const NS_CONNECTION = 'urn:x-cast:com.google.cast.tp.connection'
export const NS_HEARTBEAT = 'urn:x-cast:com.google.cast.tp.heartbeat'
export const NS_RECEIVER = 'urn:x-cast:com.google.cast.receiver'
export const NS_MEDIA = 'urn:x-cast:com.google.cast.media'

export const SENDER_ID = 'sender-0'
export const PLATFORM_RECEIVER_ID = 'receiver-0'

/** The stock media receiver app every cast device carries. */
export const DEFAULT_MEDIA_RECEIVER_APP_ID = 'CC1AD845'

export const CastPlayerStateSchema = z.enum(['IDLE', 'PLAYING', 'PAUSED', 'BUFFERING'])
export type CastPlayerState = z.infer<typeof CastPlayerStateSchema>

const CastApplicationSchema = z.object({
  appId: z.string(),
  sessionId: z.string(),
  transportId: z.string(),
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

/** Every inbound payload the connection understands; anything else fails the parse and is logged. */
export const CastInboundSchema = z.union([
  ReceiverStatusSchema,
  MediaStatusSchema,
  ErrorMessageSchema,
  KeepaliveSchema,
])
export type CastInbound = z.infer<typeof CastInboundSchema>

/** A subtitle track to load; structurally the media-player cap's subtitle track. */
export interface CastSubtitleTrack {
  readonly url: string
  readonly language: string | null
  readonly label: string
  readonly format: 'webvtt'
}

/** What a sender asks a receiver to play. Times are ms. */
export interface CastLoadRequest {
  readonly url: string
  readonly contentType: string
  readonly startPositionMs: number
  readonly title?: string
  readonly imageUrl?: string
  readonly subtitles: readonly CastSubtitleTrack[]
  /** Index into `subtitles` shown at start; null for none. */
  readonly activeSubtitleIndex: number | null
}

export interface CastReceiverSnapshot {
  readonly appId: string | null
  readonly sessionId: string | null
  readonly playerState: CastPlayerState | null
  readonly idleReason: string | null
  readonly currentTimeMs: number | null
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
