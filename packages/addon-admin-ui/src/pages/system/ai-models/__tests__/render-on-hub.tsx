/** Draws a part of the AI page over the hub in memory (`fake-hub.ts`). */
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'

/** The dialogs' address is the real URL (`useUrlQueryParam` reads `window.location`). */
export function renderOnHub(page: ReactElement, search = '', state?: unknown): QueryClient {
  window.history.replaceState(null, '', `/system/ai${search}`)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: '/system/ai', search, state }]}>
        <ConfirmDialogProvider>{page}</ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}
