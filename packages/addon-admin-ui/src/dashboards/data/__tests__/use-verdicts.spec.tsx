/** When the conditions of a page are judged again. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { renderHook } from '../../__fixtures__/in-host'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createFakePort } from '../fake-port'
import { SAFETY_READ_MS } from '../safety-read'
import type { DashboardCondition, DashboardsPort } from '../port'
import { DashboardsPortContext } from '../use-dashboards'
import { useVerdicts } from '../use-verdicts'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const live = vi.hoisted(() => ({ current: (_event: unknown): void => undefined }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useLiveEvent: (_category: string, listener: (event: unknown) => void) => {
    live.current = listener
  },
}))

const LOCK: DashboardCondition = {
  widgetId: 'camentry',
  when: { kind: 'device-fault-is', deviceId: 116, codes: [] },
}
const judge = vi.fn<DashboardsPort['judgeConditions']>()
const passes = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const changed = (deviceId: number): Promise<void> => {
  act(() => live.current({ data: { deviceId }, source: { type: 'device', id: deviceId } }))
  return passes(500)
}

async function ask(...conditions: readonly DashboardCondition[]) {
  const people = [{ id: 'alice', admin: true }]
  const port = { ...createFakePort({ caller: 'alice', people }), judgeConditions: judge }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>{children}</DashboardsPortContext.Provider>
    </QueryClientProvider>
  )
  const view = renderHook(() => useVerdicts('alice', conditions), { wrapper })
  await passes(0)
  return () => view.result.current('camentry')
}

beforeEach(() => {
  vi.useFakeTimers()
  judge.mockReset().mockResolvedValue([{ widgetId: 'camentry', verdict: 'hidden' }])
})
afterEach(() => void vi.useRealTimers())

it('asks nothing for a page without conditions', async () => {
  await ask()
  await passes(SAFETY_READ_MS)
  expect(judge).not.toHaveBeenCalled()
})

it('asks again when a device it reads changes, and now and then for the clock', async () => {
  const verdict = await ask(LOCK)
  expect(verdict()).toBe('hidden')
  await changed(117)
  expect(judge).toHaveBeenCalledTimes(1)
  judge.mockResolvedValue([{ widgetId: 'camentry', verdict: 'shown' }])
  await changed(116)
  expect(verdict()).toBe('shown')
  await passes(SAFETY_READ_MS)
  expect(judge).toHaveBeenCalledTimes(3)
})

it('keeps the last answer when the hub does not give another', async () => {
  const verdict = await ask(LOCK)
  judge.mockRejectedValue(new Error('away'))
  await changed(116)
  expect(judge).toHaveBeenCalledTimes(2)
  expect(verdict()).toBe('hidden')
})
