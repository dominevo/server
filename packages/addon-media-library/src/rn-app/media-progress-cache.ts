/**
 * media-progress-cache — keeps the cached answer of `getProgress` at least as new as what this app
 * wrote. The player reads the saved position once and then writes; if the next read fails, the page
 * and the player believe the cache, and a position older than the last write would lose the place.
 *
 * "Newer" is the hub's own rule, the later `updatedAt`: never the larger position, because a person
 * may start over.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { MediaProgress } from './media-model.js'

/** The later of two answers about one title; the same moment takes `next`. */
export function newerProgress(
  current: MediaProgress | null | undefined,
  next: MediaProgress,
): MediaProgress {
  return current !== null && current !== undefined && current.updatedAt > next.updatedAt
    ? current
    : next
}

/** Put what the hub answered to a write where the next read looks, unless a newer answer is there. */
export function keepProgress(client: QueryClient, key: QueryKey, written: MediaProgress): void {
  const current = client.getQueryData<MediaProgress | null>(key)
  if (newerProgress(current, written) !== written) return
  client.setQueryData<MediaProgress | null>(key, written)
  // Another device may move it later: the next screen that opens still asks.
  void client.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' })
}

/**
 * Run a read, and drop its answer when a write was kept while it was on its way and is newer: the
 * read left before the write reached the hub. A read that nothing overtook is the truth as it is.
 */
export async function readPastWrites(
  client: QueryClient,
  key: QueryKey,
  read: () => Promise<MediaProgress | null>,
): Promise<MediaProgress | null> {
  const before = client.getQueryData<MediaProgress | null>(key)
  const answer = await read()
  const now = client.getQueryData<MediaProgress | null>(key)
  if (now === before || now === null || now === undefined) return answer
  return answer === null ? now : newerProgress(now, answer)
}

/**
 * Titles this app sent to a TV, per cache. From then on the hub writes the position: the one this
 * device remembers, or still writes while its player closes, is old.
 */
const sentToTv = new WeakMap<QueryClient, ReadonlySet<string>>()
const onTv = (client: QueryClient): ReadonlySet<string> => sentToTv.get(client) ?? new Set()

/** Whether a TV took the title, and this device has not played it since. */
export function isOnTv(client: QueryClient, itemId: string): boolean {
  return onTv(client).has(itemId)
}

/** This device plays the title again: what it writes counts. */
export function playsHere(client: QueryClient, itemId: string): void {
  if (isOnTv(client, itemId))
    sentToTv.set(client, new Set([...onTv(client)].filter((id) => id !== itemId)))
}

type ProgressKeyOf = (itemId: string) => QueryKey

/**
 * How many times a TV took or left each title, per cache. A position this device wrote in an earlier
 * turn is older than where the TV got to. Counted, not timed: the hub's clock is not this device's.
 */
const tvTurns = new WeakMap<QueryClient, ReadonlyMap<string, number>>()

export function tvTurn(client: QueryClient, itemId: string): number {
  return tvTurns.get(client)?.get(itemId) ?? 0
}

/** Not known any more: an open page asks again, the others when they open. */
function forget(client: QueryClient, keyOf: ProgressKeyOf, itemId: string): void {
  const turns = new Map(tvTurns.get(client))
  tvTurns.set(client, turns.set(itemId, tvTurn(client, itemId) + 1))
  void client.resetQueries({ queryKey: keyOf(itemId), exact: true })
}

/** A TV took the title. It may have replaced an earlier one, so those are forgotten with it. */
export function castStarted(client: QueryClient, keyOf: ProgressKeyOf, itemId: string): void {
  const sent = new Set([...onTv(client), itemId])
  sentToTv.set(client, sent)
  for (const id of sent) forget(client, keyOf, id)
}

/** This person stopped the TV: where it got to is the hub's to say. */
export function castStopped(client: QueryClient, keyOf: ProgressKeyOf, itemId: string): void {
  playsHere(client, itemId)
  forget(client, keyOf, itemId)
}

/** The hub says the playback ended. Heard again later, or after a stop, it changes nothing. */
export function castEnded(client: QueryClient, keyOf: ProgressKeyOf, itemId: string): void {
  if (isOnTv(client, itemId)) castStopped(client, keyOf, itemId)
}

/**
 * The hub no longer knows a playback (it restarted, or ended it long ago): the TV moved the position
 * and nobody will say where to. `itemId: null` = this app does not know what it played, so every
 * title it sent to a TV and has not played since is asked again.
 */
export function castLost(client: QueryClient, keyOf: ProgressKeyOf, itemId: string | null): void {
  if (itemId !== null) castStopped(client, keyOf, itemId)
  else for (const id of onTv(client)) forget(client, keyOf, id)
}

/**
 * The answers to one player's writes. Nothing is kept per periodic write, which would redraw the
 * player: `settled` returns the position to keep only once the last write asked said "stopped", or
 * while the cache holds no position at all. `asked` returns, for a stop, the last one that landed:
 * it is kept before the stop is answered, because that answer may never come. A stop whose own
 * write failed keeps it too, whichever order the answers come in. `turn` is `tvTurn` when the write
 * was asked: what landed before a TV took or left the title is never returned after it.
 */
export interface WrittenProgress {
  readonly asked: (itemId: string, playing: boolean, turn: number) => MediaProgress | null
  readonly settled: (
    itemId: string,
    answer: MediaProgress | null,
    cached: MediaProgress | null | undefined,
    turn: number,
  ) => MediaProgress | null
}

export function createWrittenProgress(): WrittenProgress {
  const playingNow = new Map<string, boolean>()
  const landed = new Map<string, { readonly turn: number; readonly progress: MediaProgress }>()
  const landedIn = (itemId: string, turn: number): MediaProgress | null => {
    const last = landed.get(itemId)
    return last?.turn === turn ? last.progress : null
  }
  return {
    asked: (itemId, playing, turn) => {
      playingNow.set(itemId, playing)
      return playing ? null : landedIn(itemId, turn)
    },
    settled: (itemId, answer, cached, turn) => {
      // an answer from before a TV took or left the title never replaces what landed after it
      if (answer !== null && (landed.get(itemId)?.turn ?? turn) <= turn)
        landed.set(itemId, { turn, progress: newerProgress(landedIn(itemId, turn), answer) })
      const last = landedIn(itemId, turn)
      const stopped = playingNow.get(itemId) === false
      return stopped || cached === null || cached === undefined ? last : null
    },
  }
}
