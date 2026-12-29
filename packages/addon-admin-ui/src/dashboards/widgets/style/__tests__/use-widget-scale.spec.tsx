/** The sizes a corner of a widget may be dragged to, by what is known of its device. */
import type { DashboardWidget } from '@dominevo/types/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { widget } from '../../../__fixtures__/documents'
import { dimmerOn } from '../../../__fixtures__/controls'
import { lockLocked } from '../../../__fixtures__/tiles'
import type { TileRead } from '../../../data/page-tiles'
import { sizesOfStyle } from '../../../model/style-sizes'
import { useSizesOfWidget } from '../use-widget-scale'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({}),
}))
vi.mock('../../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'bob' } }) }))
afterEach(cleanup)

const CONTROL: DashboardWidget = {
  ...widget('tile0001', 'device-tile', [1]),
  look: { style: 'control' },
}

function sizesWith(read: TileRead, one: DashboardWidget = CONTROL) {
  const queries = new QueryClient()
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  )
  return renderHook(() => useSizesOfWidget([one], () => read)(one), { wrapper }).result.current
}

it.each<TileRead>([
  { status: 'gone' },
  { status: 'failed' },
])('a widget whose device is $status keeps the sizes of its style', (read) => {
  expect(sizesWith(read)).toEqual(sizesOfStyle(CONTROL))
  const simple = sizesWith(read, { ...CONTROL, look: { style: 'simple' } })
  expect(simple).toContainEqual({ w: 3, h: 1 })
  expect(simple).not.toContainEqual({ w: 2, h: 2 })
})

it('has none while its device is read, and then those of the device', () => {
  expect(sizesWith({ status: 'pending' })).toEqual([])
  expect(sizesWith({ status: 'ok', tile: lockLocked(1) })).toEqual([
    { w: 1, h: 1 },
    { w: 2, h: 1 },
    { w: 2, h: 2 },
  ])
})

it('has the ones of the card of what its device is', () => {
  const card = { ...CONTROL, look: { style: 'full' } }
  expect(sizesWith({ status: 'pending' }, card)).toEqual([])
  expect(sizesWith({ status: 'ok', tile: dimmerOn(1) }, card)).toEqual([
    { w: 4, h: 4 },
    { w: 4, h: 5 },
    { w: 4, h: 6 },
    { w: 6, h: 5 },
  ])
})

it('knows those of a widget of no device without one', () => {
  const weather = { ...widget('tile0001', 'weather', []), look: { style: 'chart' } }
  expect(sizesWith({ status: 'pending' }, weather)).toEqual([
    { w: 2, h: 2 },
    { w: 4, h: 2 },
    { w: 6, h: 2 },
  ])
})

it('lists each size once', () => {
  const words = sizesOfStyle(CONTROL).map(({ w, h }) => `${w}x${h}`)
  expect(new Set(words).size).toBe(words.length)
})
