/**
 * The servers of every switched-on `turn-provider`, read one way for both users: a WebRTC session,
 * which connects with them, and the hub's word on the live protocol, which only looks at their
 * addresses. Credentials pass through here and are never logged.
 */

export interface TurnServerEntry {
  readonly urls: string | readonly string[]
  readonly username?: string | undefined
  readonly credential?: string | undefined
}

export interface IceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

/** The entries with at least one address, in the shape a WebRTC session takes. */
export function iceServersOf(servers: readonly TurnServerEntry[]): IceServer[] {
  return servers.flatMap((server) => {
    const urls = typeof server.urls === 'string' ? server.urls : [...server.urls]
    if (urls.length === 0) return []
    return [
      {
        urls,
        ...(server.username ? { username: server.username } : {}),
        ...(server.credential ? { credential: server.credential } : {}),
      },
    ]
  })
}

/** A relay is a `turn:` or `turns:` address. A STUN address alone relays nothing. */
export function hasRelay(servers: readonly TurnServerEntry[]): boolean {
  return iceServersOf(servers).some((server) =>
    [server.urls].flat().some((url) => /^turns?:/i.test(url.trim())),
  )
}
