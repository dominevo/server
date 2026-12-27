/**
 * Which answers of a conversation are known to hold nothing of the home (planning#1665).
 *
 * A question travels with the turns before it, and an earlier answer may say what was read in the
 * home. The hub keeps no conversation and takes nobody's word for it: it remembers, for each person,
 * a digest of every answer it wrote WITHOUT the home. Any other answer in a request counts as one
 * that may hold it, the ones from before a restart and of another model included, so a model online
 * gets it only with the person's yes.
 *
 * An answer that was stopped is held by the app up to some piece of it: the last pieces each have a
 * digest of their own. In memory only, and never the text.
 */
import { createHash } from 'node:crypto'
import type { ChatTurn } from './chat-contract.js'

/** How far behind the hub an app that was cut off may be. */
export const PIECES_BEHIND = 32
/** Digests per person: many conversations' worth. */
const MAX_PER_PERSON = 4_000

const digestOf = (text: string): string => createHash('sha256').update(text).digest('base64url')

export class HomeFreeAnswers {
  private readonly byPerson = new Map<string, readonly string[]>()

  /** `pieces`: the answer as it was handed on. */
  note(userId: string, pieces: readonly string[]): void {
    const behind = Math.min(PIECES_BEHIND, pieces.length)
    const digests = Array.from({ length: behind }, (_, back) =>
      digestOf(pieces.slice(0, pieces.length - back).join('')),
    )
    const known = [...(this.byPerson.get(userId) ?? []), ...digests]
    this.byPerson.set(userId, known.slice(-MAX_PER_PERSON))
  }

  /** The turns without the answers that may hold something of the home. */
  freeTurns(userId: string, turns: readonly ChatTurn[]): readonly ChatTurn[] {
    const known = new Set(this.byPerson.get(userId) ?? [])
    return turns.filter(
      ({ role, text }) => role === 'person' || text === '' || known.has(digestOf(text)),
    )
  }
}
