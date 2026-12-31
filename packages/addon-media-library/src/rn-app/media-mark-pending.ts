/**
 * media-mark-pending — which items have a watched mark on its way, one store per query cache.
 * A row subscribes to its own item only, so a mark turns a wheel on it and draws nothing else
 * again. Two marks of one item are numbered: only the answer of the latest one is applied.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'

export interface MarkPending {
  /** Count one mark of `itemId` as on its way; the returned function ends it (once). */
  readonly hold: (itemId: string) => () => void
  readonly busy: (itemId: string) => boolean
  /** The number of a new mark of `itemId`. */
  readonly turn: (itemId: string) => number
  readonly isLatest: (itemId: string, turn: number) => boolean
  readonly subscribe: (listener: () => void) => () => void
}

function createMarkPending(): MarkPending {
  const held = new Map<string, number>()
  const turns = new Map<string, number>()
  const listeners = new Set<() => void>()
  const tell = (): void => listeners.forEach((listener) => listener())
  const count = (itemId: string, by: number): void => {
    held.set(itemId, (held.get(itemId) ?? 0) + by)
    tell()
  }
  return {
    hold: (itemId) => {
      count(itemId, 1)
      let done = false
      return () => {
        if (done) return
        done = true
        count(itemId, -1)
      }
    },
    busy: (itemId) => (held.get(itemId) ?? 0) > 0,
    turn: (itemId) => {
      const next = (turns.get(itemId) ?? 0) + 1
      turns.set(itemId, next)
      return next
    },
    isLatest: (itemId, turn) => turns.get(itemId) === turn,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const stores = new WeakMap<QueryClient, MarkPending>()

export function markPendingOf(client: QueryClient): MarkPending {
  const found = stores.get(client) ?? createMarkPending()
  stores.set(client, found)
  return found
}

/** Whether a mark of this item is on its way; draws the caller again only when that changes. */
export function useMarkPending(itemId: string): boolean {
  const store = markPendingOf(useQueryClient())
  const read = useCallback(() => store.busy(itemId), [store, itemId])
  return useSyncExternalStore(store.subscribe, read, read)
}
