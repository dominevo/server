/** What the admin UI gives the dashboards: one value, and another only for another person or language. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook as renderBare, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import i18n from '../../../i18n'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { renderHook } from '../../__fixtures__/in-host'
import { useDashboardHost, useHubConnected } from '../../data/host'
import { useWidgetRead } from '../../data/widget-read'

const session = vi.hoisted(() => ({ id: 'alice' }))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: session.id } }),
}))

beforeEach(() => {
  session.id = 'alice'
})
afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  act(() => reportSdkConnectionState('connected'))
  await act(async () => void (await i18n.changeLanguage('en')))
})

describe('the host of the admin UI', () => {
  it('has to be there: the data says which provider is missing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderBare(() => useDashboardHost())).toThrow('AdminDashboardHost')
  })

  it('is the same value while nothing of it changed', () => {
    const { result, rerender } = renderHook(() => useDashboardHost())
    const first = result.current
    rerender()
    act(() => reportSdkConnectionState('disconnected'))
    act(() => reportSdkConnectionState('connected'))
    rerender()
    expect(result.current).toBe(first)
  })

  it('speaks the language of the app, and follows it', async () => {
    const { result } = renderHook(() => useDashboardHost())
    expect(result.current.language).toBe('en')
    expect(result.current.words.homeWords).toEqual(expect.arrayContaining(['Home', 'Casa']))
    const { owner, nameless } = result.current.words
    await act(async () => void (await i18n.changeLanguage('it')))
    expect(result.current.language).toBe('it')
    expect(result.current.words.owner).not.toBe(owner)
    expect(result.current.words.nameless).not.toBe(nameless)
  })

  it('says since when the hub is there or away, once it saw it change', () => {
    vi.spyOn(Date, 'now').mockReturnValue(5_000)
    const { result } = renderHook(() => ({
      host: useDashboardHost(),
      connected: useHubConnected(),
    }))
    expect(result.current.connected).toBe(true)
    act(() => reportSdkConnectionState('disconnected'))
    expect(result.current.connected).toBe(false)
    expect(result.current.host.connection.since()).toBe(5_000)
  })

  it('shows nothing of one person to the next', async () => {
    const queries = new QueryClient()
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    )
    const read = vi.fn(async () => `of ${session.id}`)
    const { result, rerender } = renderHook(
      () => useWidgetRead({ key: ['mine'], read, everyMs: 60_000 }),
      { wrapper },
    )
    await waitFor(() => expect(result.current).toEqual({ status: 'ok', data: 'of alice' }))
    session.id = 'bob'
    read.mockImplementation(() => new Promise<string>(() => undefined))
    rerender()
    expect(result.current).toEqual({ status: 'pending' })
  })
})
