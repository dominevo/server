/**
 * @vitest-environment jsdom
 *
 * The media reads carry the UI language, and it is part of every query key.
 */
import React from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { withMediaLanguage } from '../media-language.js'

const h = vi.hoisted(() => ({
  language: 'it',
  calls: [] as { method: string; input: Record<string, unknown> }[],
}))

vi.mock('@dominevo/viewer-kit', () => ({
  useKitLanguage: () => ({ preference: h.language, resolved: h.language }),
  useKitMediaOrigin: () => ({ origin: null, ready: true }),
  useAuthHeaders: () => () => undefined,
  useKitStorage: () => ({
    ready: true,
    getItem: async () => null,
    setItem: async () => undefined,
    removeItem: async () => undefined,
  }),
  useCapClient: () => ({
    query: async (_cap: string, method: string, input: Record<string, unknown>) => {
      h.calls.push({ method, input })
      return { items: [], total: 0 }
    },
    mutate: async () => null,
  }),
}))

import { DEFAULT_CHOICE } from '../media-browse.js'
import { useItem } from '../use-media.js'
import { useBrowsePages } from '../use-media-browse.js'

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: qc }, children)
}

describe('withMediaLanguage', () => {
  it('adds the language and keeps the rest of the input', () => {
    expect(withMediaLanguage({ itemId: 'a' }, 'it')).toEqual({ itemId: 'a', language: 'it' })
  })
})

describe('media reads carry the language', () => {
  beforeEach(() => {
    h.calls.length = 0
    h.language = 'it'
  })

  it('sends it on getItem and browse', async () => {
    const item = renderHook(() => useItem('x'), { wrapper: wrapper() })
    const browse = renderHook(
      () =>
        useBrowsePages({
          section: 'series',
          choice: DEFAULT_CHOICE,
          personId: null,
          from: null,
          enabled: true,
        }),
      { wrapper: wrapper() },
    )
    await waitFor(() => expect(h.calls.length).toBeGreaterThanOrEqual(2))
    expect(h.calls.find((c) => c.method === 'getItem')?.input).toMatchObject({
      itemId: 'x',
      language: 'it',
    })
    expect(h.calls.find((c) => c.method === 'browse')?.input).toMatchObject({
      section: 'series',
      language: 'it',
    })
    item.unmount()
    browse.unmount()
  })

  it('refetches when the language changes', async () => {
    const { rerender } = renderHook(() => useItem('x'), { wrapper: wrapper() })
    await waitFor(() => expect(h.calls).toHaveLength(1))
    h.language = 'en'
    rerender()
    await waitFor(() => expect(h.calls).toHaveLength(2))
    expect(h.calls[1]?.input).toMatchObject({ language: 'en' })
  })
})
