/** The code of a widget that did not load: a screen nobody touches asks for it again, and rarely. */
import { cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tilesOf } from '../../__fixtures__/addon-widgets'
import { PageTilesContext } from '../../data/page-tiles'
import { useBundleRetry } from '../bundle-retry'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

const page = { connected: true }
const Page = ({ children }: { readonly children: ReactNode }) => (
  <PageTilesContext.Provider
    value={{ ...tilesOf({ status: 'pending' }), connected: page.connected }}
  >
    {children}
  </PageTilesContext.Provider>
)

let remotes = 0
/** A cell whose code never loads: each try takes the message away and brings it back. */
function failing(remote = `remote${++remotes}`) {
  const retry = vi.fn()
  const mount = () => renderHook(() => useBundleRetry(remote, retry), { wrapper: Page })
  let shown = mount()
  retry.mockImplementation(() => {
    shown.unmount()
    shown = mount()
  })
  return { remote, retry, draw: () => shown.rerender(), leave: () => shown.unmount() }
}

const seen = (state: DocumentVisibilityState): void => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  page.connected = true
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('waits longer after each try, up to half an hour', () => {
  const { retry } = failing()
  const at: number[] = []
  const start = Date.now()
  const again = retry.getMockImplementation()
  retry.mockImplementation(() => {
    at.push((Date.now() - start) / MINUTE)
    again?.()
  })
  vi.advanceTimersByTime(2 * HOUR + 2 * MINUTE)
  expect(at).toEqual([1, 3, 7, 15, 31, 61, 91, 121])
})

it('tries when the page is seen again, and never while it is hidden', () => {
  const { retry } = failing()
  seen('hidden')
  vi.advanceTimersByTime(HOUR)
  expect(retry).not.toHaveBeenCalled()
  seen('visible')
  vi.advanceTimersByTime(0)
  expect(retry).toHaveBeenCalledOnce()
})

it('tries when the hub is back, and never while it is away', () => {
  const { retry, draw } = failing()
  page.connected = false
  draw()
  vi.advanceTimersByTime(HOUR)
  expect(retry).not.toHaveBeenCalled()
  page.connected = true
  draw()
  vi.advanceTimersByTime(0)
  expect(retry).toHaveBeenCalledOnce()
})

it('tries sooner when the network returns', () => {
  const { retry } = failing()
  vi.advanceTimersByTime(2 * MINUTE)
  expect(retry).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(0)
  expect(retry).toHaveBeenCalledTimes(2)
})

it('keeps half a minute between two tries however often the network comes and goes', () => {
  const { retry } = failing()
  for (let i = 0; i < 5 * 60; i++) {
    window.dispatchEvent(new Event('online'))
    vi.advanceTimersByTime(SECOND)
  }
  expect(retry.mock.calls.length).toBeLessThanOrEqual(10)
})

it('is one try for all the widgets of the same code', () => {
  const first = failing()
  vi.advanceTimersByTime(20 * SECOND)
  const second = failing(first.remote)
  vi.advanceTimersByTime(40 * SECOND)
  expect(first.retry).toHaveBeenCalledOnce()
  expect(second.retry).toHaveBeenCalledOnce()
})

it('asks nothing once the widget is drawn or gone', () => {
  const { retry, leave } = failing()
  leave()
  window.dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(HOUR)
  expect(retry).not.toHaveBeenCalled()
})
