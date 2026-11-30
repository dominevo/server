/**
 * A fake live-event channel for specs of anything built on
 * `useEventInvalidation` / `useLiveEvent`: a real, never-connected `System`
 * whose `subscribeEvent` is replaced by an in-memory registry (`fire`
 * delivers an event to the subscribers of a category), a real `QueryClient`
 * with `invalidateQueries` spied, and the wrapper that provides both.
 */
import type { ReactElement, ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { System, type SystemLiveEvent } from '@dominevo/sdk'
import { SystemProvider } from '@dominevo/ui-library'
import { vi, type MockInstance } from 'vitest'

type AnyLiveListener = (event: SystemLiveEvent) => void

export interface LiveEventHarness {
  readonly system: System
  readonly client: QueryClient
  readonly invalidate: MockInstance<QueryClient['invalidateQueries']>
  readonly wrapper: (props: { readonly children: ReactNode }) => ReactElement
  /** Deliver one event to every subscriber of `category`. */
  readonly fire: (category: string, data?: unknown) => void
  /** Categories with at least one live subscriber. */
  readonly subscribed: () => readonly string[]
}

export function makeLiveEventHarness(): LiveEventHarness {
  const listeners = new Map<string, Set<AnyLiveListener>>()
  const system = new System({ serverUrl: 'http://hub.invalid', useWebSocket: false })
  vi.spyOn(system, 'subscribeEvent').mockImplementation((category, cb) => {
    const set = listeners.get(category) ?? new Set<AnyLiveListener>()
    const listener: AnyLiveListener = (event) => cb(event)
    set.add(listener)
    listeners.set(category, set)
    return () => {
      set.delete(listener)
    }
  })

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactElement => (
    <QueryClientProvider client={client}>
      <SystemProvider system={system}>{children}</SystemProvider>
    </QueryClientProvider>
  )

  let seq = 0
  const fire = (category: string, data?: unknown): void => {
    seq += 1
    const event: SystemLiveEvent = {
      id: `evt-${String(seq)}`,
      timestamp: new Date(0),
      source: { type: 'test', id: 'harness' },
      category,
      data,
    }
    for (const listener of [...(listeners.get(category) ?? [])]) listener(event)
  }
  const subscribed = (): readonly string[] =>
    [...listeners].filter(([, set]) => set.size > 0).map(([category]) => category)

  return { system, client, invalidate, wrapper, fire, subscribed }
}
