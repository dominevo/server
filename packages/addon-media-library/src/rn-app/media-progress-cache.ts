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
 * The answers to one player's writes. Nothing is kept per periodic write, which would redraw the
 * player: `settled` returns the position to keep only once the last write asked said "stopped", or
 * while the cache holds no position at all. A stop whose own write failed keeps the last one that
 * landed, whichever order the answers come in.
 */
export interface WrittenProgress {
  readonly asked: (itemId: string, playing: boolean) => void
  readonly settled: (
    itemId: string,
    answer: MediaProgress | null,
    cached: MediaProgress | null | undefined,
  ) => MediaProgress | null
}

export function createWrittenProgress(): WrittenProgress {
  const playingNow = new Map<string, boolean>()
  const landed = new Map<string, MediaProgress>()
  return {
    asked: (itemId, playing) => void playingNow.set(itemId, playing),
    settled: (itemId, answer, cached) => {
      if (answer !== null) landed.set(itemId, newerProgress(landed.get(itemId), answer))
      const last = landed.get(itemId) ?? null
      const stopped = playingNow.get(itemId) === false
      return stopped || cached === null || cached === undefined ? last : null
    },
  }
}
