import { z } from 'zod'

/**
 * Why a client-offer session could not connect — a CLOSED vocabulary so a
 * player can say what to do about it, never a free-form string.
 *   - `no-client-candidates`  the peer offered and trickled no ICE candidate.
 *   - `remote-no-turn`        a remote peer, no TURN offered, no check reached us.
 *   - `lan-udp-blocked`       a peer on our LAN, candidates both ways, no check reached us.
 *   - `udp-blocked`           candidates both ways, no check reached us, position unknown.
 *   - `return-path-blocked`   the peer's checks reached us but ICE never connected.
 *   - `dtls-handshake-failed` ICE connected but the DTLS handshake did not finish.
 *   - `unknown`               the facts do not separate the causes.
 */
export const webrtcConnectCauseSchema = z.enum([
  'no-client-candidates',
  'remote-no-turn',
  'lan-udp-blocked',
  'udp-blocked',
  'return-path-blocked',
  'dtls-handshake-failed',
  'unknown',
])
export type WebrtcConnectCause = z.infer<typeof webrtcConnectCauseSchema>

/** Where the hub places the client: `unknown` when the facts disagree or are missing. */
export const webrtcNetworkPositionSchema = z.enum(['lan', 'remote', 'unknown'])
export type WebrtcNetworkPosition = z.infer<typeof webrtcNetworkPositionSchema>

export const webrtcConnectFailureSchema = z.object({
  cause: webrtcConnectCauseSchema,
  position: webrtcNetworkPositionSchema,
})
export type WebrtcConnectFailure = z.infer<typeof webrtcConnectFailureSchema>

/**
 * One WebRTC session that ended without connecting, with the closed cause and
 * the client position the hub gave it. `deviceId` is null when the session's
 * camera is unknown; `at` is epoch ms. See `listRecentWebrtcConnectFailures`.
 */
export const recentWebrtcConnectFailureSchema = webrtcConnectFailureSchema.extend({
  deviceId: z.number().int().nonnegative().nullable(),
  at: z.number().int().nonnegative(),
})
export type RecentWebrtcConnectFailure = z.infer<typeof recentWebrtcConnectFailureSchema>
