/** Who the widgets of a page are of: an answer that did not change gives the same object. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { waitFor } from '@testing-library/react'
import { renderHook } from '../../__fixtures__/in-host'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import '../../../i18n'
import { HOUSE_PLACE, phoneOf } from '../../__fixtures__/demo-people'
import { widget } from '../../__fixtures__/documents'
import { usePeopleRead } from '../people'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const CLIENT = vi.hoisted(() => ({
  deviceManager: { listAll: { query: vi.fn() } },
  places: { list: { query: vi.fn() } },
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => CLIENT,
  useLiveEvent: () => undefined,
}))

it.each([
  ['with such a widget', [widget('people01', 'people', [], { homePlaceId: HOUSE_PLACE.id })]],
  ['without one', []],
])('stays the same on a page %s that is drawn again', async (_page, widgets) => {
  CLIENT.deviceManager.listAll.query.mockResolvedValue([phoneOf(1, 'u1')])
  CLIENT.places.list.query.mockResolvedValue([HOUSE_PLACE])
  const queries = new QueryClient()
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  )
  const { result, rerender } = renderHook(() => usePeopleRead('alice', widgets), { wrapper })
  const [one] = widgets
  if (one) await waitFor(() => expect(result.current.readOf(one).status).toBe('ok'))
  const before = result.current
  rerender()
  rerender()
  expect(result.current).toBe(before)
})
