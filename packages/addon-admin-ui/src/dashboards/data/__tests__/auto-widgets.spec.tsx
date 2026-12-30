/** How a page asks for what the hub works out: once for all of it, and not at every change. */
import { RESOLVE_WIDGETS_MAX, type ResolveWidgetItem } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { renderHook } from '../../__fixtures__/in-host'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAutoWidgetsRead } from '../auto-widgets'
import { SAFETY_READ_MS } from '../safety-read'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const hub = vi.hoisted(() => ({
  resolve: vi.fn(),
  listener: { current: (_event: unknown): void => undefined },
  health: { kind: 'connected' },
}))
vi.mock('../../../lib/connection-health', () => ({
  getConnectionHealthStore: () => ({
    subscribe: () => () => undefined,
    getSnapshot: () => hub.health,
  }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { resolveWidgets: { query: hub.resolve } } }),
  useLiveEvent: (_category: string, listener: (event: unknown) => void) => {
    hub.listener.current = listener
  },
}))

const item = (widgetId: string, title = ''): ResolveWidgetItem => ({
  widgetId,
  widget: 'auto-list',
  config: { rule: { kind: 'light', test: 'active' }, title },
})
const items = (count: number) => Array.from({ length: count }, (_, i) => item(`w${i}`))
const passes = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const change = (deviceId: number): void =>
  act(() => hub.listener.current({ data: { deviceId }, source: { type: 'device', id: deviceId } }))

const listOf = (widgetId: string, rows: readonly number[], unread = 0) => ({
  kind: 'list',
  widgetId,
  rows: rows.map((deviceId) => ({ deviceId, room: null, value: null })),
  unit: '',
  decimals: null,
  matched: rows.length,
  checked: 4,
  unread,
})

async function open(asked: readonly ResolveWidgetItem[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const view = renderHook(({ now }) => useAutoWidgetsRead('alice', now), {
    wrapper,
    initialProps: { now: asked },
  })
  await passes(0)
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  hub.health = { kind: 'connected' }
  hub.resolve
    .mockReset()
    .mockImplementation(async (input: { items: readonly ResolveWidgetItem[] }) => ({
      unchanged: false,
      revision: 'r1',
      widgets: input.items.map(({ widgetId }) => listOf(widgetId, [7])),
      watch: [7, 8],
    }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('asks for a whole page in one call, and in more only over the limit', async () => {
  const { result } = await open(items(20))
  expect(hub.resolve).toHaveBeenCalledTimes(1)
  expect(result.current.readOf('w19').status).toBe('ok')
  expect(result.current.deviceIds).toContain(7)
  hub.resolve.mockClear()
  await open(items(RESOLVE_WIDGETS_MAX + 1))
  expect(hub.resolve.mock.calls.map(([{ items: sent }]) => sent.length)).toEqual([
    RESOLVE_WIDGETS_MAX,
    1,
  ])
})

it('asks nothing for a page without such widgets', async () => {
  await open([])
  await passes(SAFETY_READ_MS)
  expect(hub.resolve).not.toHaveBeenCalled()
})

it('asks again when a device that counts changes, two seconds apart, and not for another', async () => {
  await open(items(1))
  await passes(5_000)
  change(99)
  await passes(3_000)
  expect(hub.resolve).toHaveBeenCalledTimes(1)
  change(8)
  await passes(400)
  expect(hub.resolve).toHaveBeenCalledTimes(2)
  for (let ms = 0; ms < 1_500; ms += 100) {
    change(8)
    await passes(100)
  }
  expect(hub.resolve).toHaveBeenCalledTimes(2)
  await passes(500)
  expect(hub.resolve).toHaveBeenCalledTimes(3)
})

it('keeps them apart also while the hub is slow to answer', async () => {
  await open(items(1))
  await passes(5_000)
  const answer = hub.resolve.getMockImplementation()
  hub.resolve.mockClear().mockImplementation(async (input: unknown) => {
    await new Promise((done) => setTimeout(done, 1_000))
    return answer?.(input)
  })
  for (let ms = 0; ms < 6_000; ms += 100) {
    change(8)
    await passes(100)
  }
  expect(hub.resolve.mock.calls.length).toBeLessThanOrEqual(3)
})

it('says the hub needs an update when it does not know the question, and stops asking', async () => {
  hub.resolve.mockRejectedValue(
    new Error('No procedure found on path "deviceTiles.resolveWidgets"'),
  )
  const { result } = await open(items(1))
  expect(result.current.readOf('w0')).toEqual({ status: 'needs-update' })
  await passes(SAFETY_READ_MS * 3)
  expect(hub.resolve).toHaveBeenCalledTimes(1)
})

it('a call that fails is a failure, not an old hub', async () => {
  hub.resolve.mockRejectedValue(new Error('timeout'))
  const { result } = await open(items(1))
  expect(result.current.readOf('w0')).toEqual({ status: 'failed' })
})

it('is empty only when everything it looked at answered', async () => {
  hub.resolve.mockResolvedValue({
    unchanged: false,
    revision: 'r',
    widgets: [listOf('w0', []), listOf('w1', [], 1)],
    watch: [],
  })
  const { result } = await open(items(2))
  expect(result.current.isEmpty('w0')).toBe(true)
  expect(result.current.isEmpty('w1')).toBe(false)
  expect(result.current.isEmpty('not-asked')).toBe(false)
})

it('a new name is not a new question', async () => {
  const { rerender } = await open([item('w0', 'Lights')])
  rerender({ now: [item('w0', 'My lights')] })
  await passes(0)
  expect(hub.resolve).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(hub.resolve.mock.calls)).not.toContain('Lights')
})

describe('an answer that is not confirmed any more', () => {
  const nothingFound = {
    unchanged: false,
    revision: 'r',
    widgets: [listOf('w0', [])],
    watch: [],
  }

  it('is said to be old after a failed read, and hides nothing', async () => {
    hub.resolve.mockResolvedValueOnce(nothingFound).mockRejectedValueOnce(new Error('timeout'))
    const { result } = await open(items(1))
    expect(result.current.stale).toBe(false)
    expect(result.current.isEmpty('w0')).toBe(true)
    await passes(SAFETY_READ_MS + 100)
    expect(hub.resolve).toHaveBeenCalledTimes(2)
    expect(result.current.readOf('w0').status).toBe('ok')
    expect(result.current.stale).toBe(true)
    expect(result.current.isEmpty('w0')).toBe(false)
    // Confirmed again.
    hub.resolve.mockResolvedValue(nothingFound)
    await passes(SAFETY_READ_MS + 100)
    expect(result.current.stale).toBe(false)
    expect(result.current.isEmpty('w0')).toBe(true)
  })

  it('is old too while the hub is away', async () => {
    hub.resolve.mockResolvedValue(nothingFound)
    const { result, rerender } = await open(items(1))
    hub.health = { kind: 'hub-unreachable' }
    rerender({ now: items(1) })
    expect(result.current.stale).toBe(true)
    expect(result.current.isEmpty('w0')).toBe(false)
  })
})

it('a changed rule waits for its own answer, and the others keep theirs', async () => {
  const { result, rerender } = await open(items(2))
  hub.resolve.mockReturnValue(new Promise(() => undefined))
  const changed = {
    ...item('w0'),
    config: { rule: { kind: 'light', test: 'inactive' }, title: '' },
  }
  rerender({ now: [changed, item('w1')] })
  await passes(0)
  expect(result.current.readOf('w0')).toEqual({ status: 'pending' })
  expect(result.current.rowsOf('w0')).toEqual([])
  expect(result.current.readOf('w1').status).toBe('ok')
  // Another order or limit is the same rule.
  rerender({ now: [item('w0'), { ...item('w1'), config: { ...changed.config, sort: 'name' } }] })
  await passes(0)
  expect(result.current.readOf('w0').status).toBe('ok')
  expect(result.current.readOf('w1')).toEqual({ status: 'pending' })
  rerender({
    now: [{ ...item('w0'), config: { rule: { kind: 'light', test: 'active' }, sort: 'name' } }],
  })
  await passes(0)
  expect(result.current.readOf('w0').status).toBe('ok')
})
