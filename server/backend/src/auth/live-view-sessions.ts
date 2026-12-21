/**
 * The media sessions a stateless live-view token opened (planning#1439).
 *
 * The token's ladder calls (`webrtcSession.applyDownlinkProbe`) name a `sessionId`; the grant
 * scopes them to the camera, and this scopes them to the SESSION: a token may probe only a
 * session it created or offered itself, never another viewer's on the same camera. In-memory and
 * bounded — a token lives ten minutes, so its entry is dropped with it; a hub restart ends the
 * sessions too.
 */

/** A token's sessions are forgotten this long after the last one was opened (the token's own life plus slack). */
export const LIVE_VIEW_SESSIONS_TTL_MS = 15 * 60_000
/** Distinct tokens remembered at once; the oldest goes first. */
export const LIVE_VIEW_SESSIONS_MAX_TOKENS = 2048
/** Sessions remembered per token. */
export const LIVE_VIEW_SESSIONS_MAX_PER_TOKEN = 16

interface TokenSessions {
  readonly sessions: Set<string>
  touchedAt: number
}

export class LiveViewSessions {
  private readonly byToken = new Map<string, TokenSessions>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The token opened (created or offered) `mediaSessionId`. */
  record(tokenId: string, mediaSessionId: string): void {
    this.prune()
    const entry = this.byToken.get(tokenId) ?? { sessions: new Set<string>(), touchedAt: 0 }
    entry.touchedAt = this.now()
    entry.sessions.add(mediaSessionId)
    if (entry.sessions.size > LIVE_VIEW_SESSIONS_MAX_PER_TOKEN) {
      const oldest = entry.sessions.values().next()
      if (oldest.done !== true) entry.sessions.delete(oldest.value)
    }
    this.byToken.delete(tokenId)
    this.byToken.set(tokenId, entry)
    while (this.byToken.size > LIVE_VIEW_SESSIONS_MAX_TOKENS) {
      const first = this.byToken.keys().next()
      if (first.done === true) break
      this.byToken.delete(first.value)
    }
  }

  /** Did this token open `mediaSessionId`, and is its entry still live. */
  owns(tokenId: string, mediaSessionId: string): boolean {
    this.prune()
    return this.byToken.get(tokenId)?.sessions.has(mediaSessionId) === true
  }

  private prune(): void {
    const cutoff = this.now() - LIVE_VIEW_SESSIONS_TTL_MS
    for (const [id, entry] of this.byToken) {
      if (entry.touchedAt >= cutoff) break
      this.byToken.delete(id)
    }
  }
}

const shared = new LiveViewSessions()

/** The hub's one registry. */
export function getLiveViewSessions(): LiveViewSessions {
  return shared
}
