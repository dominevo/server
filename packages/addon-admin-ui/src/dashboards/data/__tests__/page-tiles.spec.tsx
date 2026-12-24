/** How a page reads its tiles: together, again when something changes, and not while unseen. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lampOff, lampOn } from '../../__fixtures__/tiles'
import { SAFETY_READ_MS, usePageTiles } from '../page-tiles'

interface TilesInput {
  readonly deviceIds: readonly number[]
  readonly ifChangedSince?: string
}
interface LiveEvent {
  readonly data: unknown
  readonly source: { readonly type: string; readonly id: string | number }
}

const hub = vi.hoisted(() => ({
  getTiles: vi.fn(),
  listener: { current: (_event: unknown): void => undefined },
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { getTiles: { query: hub.getTiles } } }),
  useLiveEvent: (_category: string, listener: (event: unknown) => void) => {
    hub.listener.current = listener
  },
}))

const answer = ({ deviceIds }: TilesInput) => ({
  unchanged: false,
  revision: 'r1',
  tiles: deviceIds.map((id) => lampOff(id)),
})
const ids = (count: number): readonly number[] => Array.from({ length: count }, (_, i) => 101 + i)
const passes = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const tell = (event: LiveEvent): void => act(() => hub.listener.current(event))

function see(visibility: DocumentVisibilityState): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
  act(() => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
}

async function open(deviceIds: readonly number[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const view = renderHook(() => usePageTiles('alice', deviceIds), { wrapper })
  await passes(0)
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  hub.getTiles.mockReset().mockImplementation(async (input: TilesInput) => answer(input))
})
afterEach(() => {
  see('visible')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('usePageTiles', () => {
  it('asks for 40 devices in one call, each once', async () => {
    const { result } = await open([...ids(40), 101])
    expect(hub.getTiles).toHaveBeenCalledTimes(1)
    expect(hub.getTiles.mock.calls[0]?.[0].deviceIds).toEqual(ids(40))
    expect(result.current.tileOf(140)).toMatchObject({ status: 'ok' })
  })

  it('never asks for more than 64 in a call', async () => {
    await open(ids(65))
    expect(hub.getTiles.mock.calls.map(([input]) => input.deviceIds.length)).toEqual([64, 1])
  })

  it('asks nothing for a page without devices', async () => {
    await open([])
    await passes(SAFETY_READ_MS)
    expect(hub.getTiles).not.toHaveBeenCalled()
  })

  it('reads again after 30 s, only what changed, and keeps the tiles when nothing did', async () => {
    const { result } = await open([101])
    hub.getTiles.mockResolvedValue({ unchanged: true, revision: 'r1' })
    await passes(SAFETY_READ_MS)
    expect(hub.getTiles).toHaveBeenLastCalledWith(expect.objectContaining({ ifChangedSince: 'r1' }))
    expect(result.current.tileOf(101)).toMatchObject({ status: 'ok' })
  })

  it('stops while the page is hidden and reads once when it is seen again', async () => {
    await open([101])
    see('hidden')
    tell({ data: { deviceId: 101 }, source: { type: 'device', id: 101 } })
    await passes(SAFETY_READ_MS * 3)
    expect(hub.getTiles).toHaveBeenCalledTimes(1)
    see('visible')
    await passes(0)
    expect(hub.getTiles).toHaveBeenCalledTimes(2)
  })

  it('reads once for a burst of changes of its devices, and not for another device', async () => {
    await open([101, 102])
    tell({ data: { deviceId: 900 }, source: { type: 'device', id: 900 } })
    tell({ data: {}, source: { type: 'addon', id: 101 } })
    await passes(1_000)
    expect(hub.getTiles).toHaveBeenCalledTimes(1)
    tell({ data: { deviceId: 101 }, source: { type: 'addon', id: 'demo' } })
    tell({ data: {}, source: { type: 'device', id: 102 } })
    await passes(1_000)
    expect(hub.getTiles).toHaveBeenCalledTimes(2)
  })

  it('tells gone, failed and not read yet apart', async () => {
    hub.getTiles.mockResolvedValue({ unchanged: false, revision: 'r1', tiles: [null] })
    expect((await open([101])).result.current.tileOf(101)).toEqual({ status: 'gone' })
    hub.getTiles.mockRejectedValue(new Error('down'))
    expect((await open([102])).result.current.tileOf(102)).toEqual({ status: 'failed' })
    hub.getTiles.mockReturnValue(new Promise(() => undefined))
    expect((await open([103])).result.current.tileOf(103)).toEqual({ status: 'pending' })
  })

  it('keeps the tiles of before when a later read fails, and says they are old', async () => {
    const { result } = await open([101])
    hub.getTiles.mockRejectedValue(new Error('down'))
    await passes(SAFETY_READ_MS + 10)
    expect(result.current.stale).toBe(true)
    expect(result.current.tileOf(101)).toMatchObject({ status: 'ok' })
  })

  it('shows the tile a command answered, then reads everything again', async () => {
    const { result } = await open([101])
    act(() => result.current.replace(101, lampOn(101)))
    await passes(0)
    expect(result.current.tileOf(101)).toMatchObject({ tile: { state: 'on' } })
    await passes(SAFETY_READ_MS)
    expect(hub.getTiles.mock.lastCall?.[0]).not.toHaveProperty('ifChangedSince')
  })
})
