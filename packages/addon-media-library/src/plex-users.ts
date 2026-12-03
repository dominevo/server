import type { PlexUser } from './plex-client.js'

export interface DominevoUserRef {
  readonly id: string
  readonly username: string
}

export interface UserMatch {
  readonly plex: PlexUser
  /** `null` when skipped; `reason` then says why. */
  readonly user: DominevoUserRef | null
  readonly reason: string | null
}

const fold = (text: string): string => text.trim().toLowerCase()

/** `plexName = dominevoUsername` lines; blank lines and `#` comments ignored. */
export function parseUserMap(raw: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const at = trimmed.indexOf('=')
    if (at < 1) continue
    const from = fold(trimmed.slice(0, at))
    const to = fold(trimmed.slice(at + 1))
    if (from !== '' && to !== '') map.set(from, to)
  }
  return map
}

/**
 * Match each Plex user to one Dominevo user: the operator's map first, then the Plex username, title or
 * email equal (case-insensitive) to the Dominevo username. A name two Dominevo users share matches
 * neither; a Plex user with no token is skipped with the reason the client gave.
 */
export function matchUsers(
  plexUsers: readonly PlexUser[],
  dominevoUsers: readonly DominevoUserRef[],
  overrides: ReadonlyMap<string, string>,
): UserMatch[] {
  const named = new Map<string, DominevoUserRef[]>()
  for (const user of dominevoUsers) {
    const key = fold(user.username)
    named.set(key, [...(named.get(key) ?? []), user])
  }
  const only = (name: string): DominevoUserRef | 'ambiguous' | null => {
    const found = named.get(fold(name)) ?? []
    return found.length === 1 ? (found[0] ?? null) : found.length > 1 ? 'ambiguous' : null
  }
  return plexUsers.map((plex): UserMatch => {
    if (plex.token === null) {
      return {
        plex,
        user: null,
        reason: plex.skipReason ?? 'no token for this user',
      }
    }
    const names = [plex.username, plex.title, plex.email].filter((name) => name !== '')
    const mapped = names.map((name) => overrides.get(fold(name))).find((to) => to !== undefined)
    const candidates = mapped !== undefined ? [mapped] : names
    for (const name of candidates) {
      const found = only(name)
      if (found === 'ambiguous') {
        return {
          plex,
          user: null,
          reason: `more than one Dominevo user is named "${name}"`,
        }
      }
      if (found !== null) return { plex, user: found, reason: null }
    }
    return {
      plex,
      user: null,
      reason:
        mapped !== undefined
          ? `the user map names "${mapped}", which is not a Dominevo user`
          : 'no Dominevo user with this username, title or email',
    }
  })
}
