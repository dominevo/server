/**
 * A key held on the web page ends with everything that takes the person away from it
 * (planning#1697): the window losing the keyboard, the tab hidden, the tile gone, the hub lost.
 * Otherwise the hub goes on repeating it until its own limit.
 */
import type * as UiLibraryModule from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../../i18n'
import { personClient } from '../../../__fixtures__/person-client'
import type { KeyRests } from '../../../model/quick-keys'
import { useRemoteKeys } from '../use-remote-keys'

const hub = vi.hoisted(() => ({
  client: { current: null as unknown },
  send: vi.fn(),
  holdStart: vi.fn(),
  holdStop: vi.fn(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof UiLibraryModule>()),
  useTrpcClient: () => hub.client.current,
}))
vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('../../../admin/send-now', () => ({
  sendNow: (send: (signal: AbortSignal) => Promise<unknown>) => send(new AbortController().signal),
}))

const HOLD_DELAY_MS = 400
const LIVE: KeyRests = { inert: false }
const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)
const keysOf = (rests: KeyRests = LIVE) =>
  renderHook((now: KeyRests) => useRemoteKeys(1, now, () => undefined), {
    wrapper,
    initialProps: rests,
  })
const wait = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
let hidden = false

/** A finger left on a key until the hub holds it. */
async function held(keys: ReturnType<typeof keysOf>, role = 'volume_up'): Promise<void> {
  act(() => keys.result.current.down(role))
  await wait(HOLD_DELAY_MS)
}
const stops = (): readonly unknown[] => hub.holdStop.mock.calls.map(([input]) => input)

beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    hidden ? 'hidden' : 'visible',
  )
  let started = 0
  hub.send.mockReset().mockResolvedValue({ status: 'sent', sends: 1 })
  hub.holdStart.mockReset().mockImplementation(() => {
    started += 1
    return Promise.resolve({
      status: 'started',
      holdId: `hold${started}`,
      leaseMs: 3000,
      periodMs: 200,
    })
  })
  hub.holdStop.mockReset().mockResolvedValue({ stopped: true })
  hub.client.current = personClient({
    'remote.sendCommand': hub.send,
    'remote.holdStart': hub.holdStart,
    'remote.holdRenew': () => Promise.resolve({ active: true }),
    'remote.holdStop': hub.holdStop,
  }).client
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('a key held on the web page', () => {
  it('ends when the window loses the keyboard', async () => {
    const keys = keysOf()
    await held(keys)
    expect(hub.holdStart).toHaveBeenCalledTimes(1)
    expect(stops()).toEqual([])
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(stops()).toEqual([{ holdId: 'hold1' }])
  })

  it('ends when the tab is hidden, and not when it is shown', async () => {
    const keys = keysOf()
    await held(keys)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(stops()).toEqual([])
    hidden = true
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(stops()).toEqual([{ holdId: 'hold1' }])
  })

  it('ends when the page is left', async () => {
    const keys = keysOf()
    await held(keys)
    act(() => void window.dispatchEvent(new Event('pagehide')))
    expect(stops()).toEqual([{ holdId: 'hold1' }])
  })

  it('never starts when the window went before the press was long', async () => {
    const keys = keysOf()
    act(() => keys.result.current.down('volume_up'))
    act(() => void window.dispatchEvent(new Event('blur')))
    await wait(HOLD_DELAY_MS * 2)
    expect(hub.holdStart).not.toHaveBeenCalled()
  })

  it('ends as soon as the hub answers, when the window went while it was asked', async () => {
    let answer: (value: unknown) => void = () => undefined
    hub.holdStart.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const keys = keysOf()
    await held(keys)
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(stops()).toEqual([])
    answer({ status: 'started', holdId: 'late', leaseMs: 3000, periodMs: 200 })
    await wait(0)
    expect(stops()).toEqual([{ holdId: 'late' }])
  })

  it('ends when the tile goes', async () => {
    const keys = keysOf()
    await held(keys)
    keys.unmount()
    expect(stops()).toEqual([{ holdId: 'hold1' }])
  })

  it('ends when the hub is lost, and when the keys come to rest', async () => {
    const keys = keysOf()
    await held(keys)
    keys.rerender({ inert: true })
    expect(stops()).toEqual([{ holdId: 'hold1' }])
    keys.rerender(LIVE)
    await held(keys)
    keys.rerender({ inert: false, only: 'power' })
    expect(stops()).toEqual([{ holdId: 'hold1' }, { holdId: 'hold2' }])
  })

  it('is one at a time: the next key ends it, and the lift of the first ends nothing more', async () => {
    const keys = keysOf()
    await held(keys, 'volume_up')
    await held(keys, 'channel_up')
    expect(stops()).toEqual([{ holdId: 'hold1' }])
    act(() => keys.result.current.up('volume_up'))
    expect(stops()).toEqual([{ holdId: 'hold1' }])
    act(() => keys.result.current.up('channel_up'))
    expect(stops()).toEqual([{ holdId: 'hold1' }, { holdId: 'hold2' }])
  })
})

describe('keys at rest', () => {
  it('send nothing, but for the one that stays live', async () => {
    const keys = keysOf({ inert: false, only: 'power' })
    await held(keys)
    act(() => keys.result.current.tap('volume_up'))
    expect(hub.holdStart).not.toHaveBeenCalled()
    expect(hub.send).not.toHaveBeenCalled()
    act(() => keys.result.current.tap('power'))
    expect(hub.send).toHaveBeenCalledTimes(1)
  })
})
