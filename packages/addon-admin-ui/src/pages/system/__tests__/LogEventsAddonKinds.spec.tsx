/**
 * The events tab offers the declared addon kinds only while the stream follows `addon.event`,
 * shows loading (never "none") until the kinds query answers (D315), and keeps the
 * selection in `?addonKinds=`.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const query = vi.fn<() => Promise<unknown>>()

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    EventStream: ({ entryFilter }: { entryFilter?: unknown }) => (
      <div data-testid="stream" data-filtered={entryFilter === undefined ? 'no' : 'yes'} />
    ),
    useSystem: () => ({ trpcClient: { nodes: { listAddonEventKinds: { query } } } }),
  }
})
vi.mock('../../../components/AdminPage', () => ({
  AdminPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))

import { LogEventsTab } from '../LogEvents'

function mount(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <LogEventsTab />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LogEventsTab addon kind filter', () => {
  it('shows loading, not "none", while the kinds query has not answered', () => {
    query.mockReturnValue(new Promise(() => undefined))
    mount('/system/diagnostics?tab=logs&view=events&categories=addon.event')
    expect(screen.getByText('system.logEvents.addonKinds.loading')).toBeTruthy()
    expect(screen.queryByText('system.logEvents.addonKinds.none')).toBeNull()
  })

  it('is absent when the stream does not follow addon.event', () => {
    query.mockReturnValue(new Promise(() => undefined))
    mount('/system/diagnostics?tab=logs&view=events&categories=agent.online')
    expect(screen.queryByTestId('events-addon-kinds')).toBeNull()
  })

  it('filters the stream from the URL once kinds are declared', async () => {
    query.mockResolvedValue([
      {
        id: 'series-scraper/new-episode',
        addonId: 'series-scraper',
        kind: 'new-episode',
        nodeId: 'hub',
        label: { key: 'k', en: 'New episode' },
        group: 'addon',
        noise: false,
      },
    ])
    mount(
      '/system/diagnostics?tab=logs&view=events&categories=addon.event&addonKinds=series-scraper/new-episode',
    )
    await waitFor(() => expect(screen.getByTestId('events-addon-kinds')).toBeTruthy())
    expect(screen.getByTestId('stream').getAttribute('data-filtered')).toBe('yes')
  })
})
