/**
 * The changes an assistant proposed and nobody has answered yet (planning#1665, D1294).
 *
 * An entry holds the resolved calls themselves, not what was asked: what runs is what the card showed.
 * Its token is 32 random bytes in memory only, for one person, for `HOME_CHANGE_TTL_MS`. It is taken
 * before anything runs, so two taps run once and the second is told how the first ended. What became
 * of a change stays a few minutes, for the next thing that person asks. No timers. The value is a
 * credential: never log it.
 */
import { randomBytes } from 'node:crypto'
import {
  HOME_CHANGE_TTL_MS,
  type HomeChange,
  type HomeChangeResult,
  type HomeChangeSaid,
} from '@dominevo/types'
import type { PlannedCall } from './ports.js'

/** How long what became of a change is remembered. */
export const CHANGE_REMEMBERED_MS = 10 * 60_000
export const CHANGES_EACH = 12
export const CHANGES_MAX = 1_000
/** The newest ones, for the model that answers next. */
export const CHANGES_SAID = 6

export interface ProposedChange {
  readonly change: HomeChange
  readonly calls: readonly PlannedCall[]
}

export interface PendingChanges {
  propose(userId: string, proposed: ProposedChange): { token: string; expiresInMs: number }
  /** `make` runs at most once for a token, and only for whom it was made and in time. */
  answer(
    userId: string,
    token: string,
    confirm: boolean,
    make: (proposed: ProposedChange) => Promise<HomeChangeResult>,
  ): Promise<HomeChangeResult>
  /** What became of the last ones proposed to this person, the oldest first. */
  saidOf(userId: string): readonly HomeChangeSaid[]
}

interface Entry extends ProposedChange {
  readonly userId: string
  readonly at: number
  /** Set the moment it is answered. */
  answered: Promise<HomeChangeResult> | null
  ended: HomeChangeResult | null
}

const GONE: HomeChangeResult = { end: 'gone', atMs: null, failed: [] }

export function createPendingChanges(now: () => number = Date.now): PendingChanges {
  const entries = new Map<string, Entry>()

  const evict = (userId: string): void => {
    const oldest = now() - CHANGE_REMEMBERED_MS
    for (const [token, entry] of entries) if (entry.at <= oldest) entries.delete(token)
    const theirs = [...entries].filter(([, entry]) => entry.userId === userId)
    for (const [token] of theirs.slice(0, Math.max(0, theirs.length + 1 - CHANGES_EACH))) {
      entries.delete(token)
    }
    while (entries.size >= CHANGES_MAX) {
      const first = entries.keys().next()
      if (first.done === true) break
      entries.delete(first.value)
    }
  }

  const isOver = (entry: Entry): boolean => now() - entry.at >= HOME_CHANGE_TTL_MS

  const becameOf = (entry: Entry): HomeChangeSaid['became'] => {
    const { ended } = entry
    if (ended !== null) return ended.end === 'gone' ? 'failed' : ended.end
    return entry.answered === null && isOver(entry) ? 'expired' : 'waiting'
  }

  return {
    propose(userId, { change, calls }) {
      evict(userId)
      const token = randomBytes(32).toString('base64url')
      entries.set(token, { userId, change, calls, at: now(), answered: null, ended: null })
      return { token, expiresInMs: HOME_CHANGE_TTL_MS }
    },

    async answer(userId, token, confirm, make) {
      const entry = entries.get(token)
      if (entry === undefined || entry.userId !== userId) return GONE
      if (entry.answered !== null) return entry.answered
      if (isOver(entry)) return GONE
      const ending: Promise<HomeChangeResult> = confirm
        ? make(entry).catch(
            (): HomeChangeResult => ({
              end: 'failed',
              atMs: now(),
              failed: entry.calls.map(({ name }) => ({ name, reason: 'failed' })),
            }),
          )
        : Promise.resolve({ end: 'declined', atMs: now(), failed: [] })
      entry.answered = ending.then((result) => {
        entry.ended = result
        return result
      })
      return entry.answered
    },

    saidOf(userId) {
      const oldest = now() - CHANGE_REMEMBERED_MS
      return [...entries.values()]
        .filter((entry) => entry.userId === userId && entry.at > oldest)
        .slice(-CHANGES_SAID)
        .map((entry) => ({
          action: entry.change.action,
          value: entry.change.value,
          names: entry.change.targets.map(({ name }) => name),
          became: becameOf(entry),
          failed: (entry.ended?.failed ?? []).map(({ name }) => name),
        }))
    },
  }
}
