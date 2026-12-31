/**
 * The hub's word on which live protocol a player takes when the person chose none (planning#1368):
 * `webrtc` when a TURN relay is configured, `hub` (this protocol) when none is. The choice itself
 * lives in the app: the hub has no switch.
 */
import { z } from 'zod'

export const LIVE_PROTOCOL_DEFAULT_WORDS = ['hub', 'webrtc'] as const

export const LiveProtocolDefaultSchema = z.enum(LIVE_PROTOCOL_DEFAULT_WORDS)
export type LiveProtocolDefault = z.infer<typeof LiveProtocolDefaultSchema>

/** `GET <route>?default=1` answers this. Without the query the route answers 204, with no body. */
export const LIVE_PROTOCOL_DEFAULT_QUERY = 'default'

export const LiveProtocolDefaultAnswerSchema = z.object({
  liveProtocolDefault: LiveProtocolDefaultSchema,
})
export type LiveProtocolDefaultAnswer = z.infer<typeof LiveProtocolDefaultAnswerSchema>
