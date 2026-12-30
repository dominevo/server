/** A widget the hub has not listed yet: the page looks for it until it is there. */
import type { WidgetRegistry } from '@dominevo/ui-library'
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addonWidget, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { widget } from '../../__fixtures__/documents'
import { SAFETY_READ_MS } from '../../data/safety-read'
import { useAddonWidgetsReread } from '../use-addon-widgets'

const page = vi.hoisted(() => ({ registry: null as WidgetRegistry | null, reload: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useOptionalWidgetRegistry: () => page.registry,
}))

const OTHER = listed({ widgetId: 'other/one', addonId: 'other', stableId: 'one' })
const knows = (...entries: Parameters<typeof registryOf>[0]): void => {
  page.registry = { ...registryOf(entries), reload: page.reload }
}
const pageOf = (...widgets: ReturnType<typeof addonWidget>[]) => ({
  id: 'pagehome',
  title: 'Home',
  sections: [{ id: 'kitchen1', title: 'Kitchen', widgets }],
  layouts: {},
})
const visible = (state: DocumentVisibilityState) =>
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)

beforeEach(() => {
  vi.useFakeTimers()
  page.reload.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('reads the list again every 30 s while one is missing from it, and stops when it is there', () => {
  knows(OTHER)
  const { rerender } = renderHook(() => useAddonWidgetsReread(pageOf(addonWidget('clock001'))))
  vi.advanceTimersByTime(SAFETY_READ_MS * 2)
  expect(page.reload).toHaveBeenCalledTimes(2)
  knows(OTHER, listed())
  rerender()
  vi.advanceTimersByTime(SAFETY_READ_MS * 2)
  expect(page.reload).toHaveBeenCalledTimes(2)
})

it('asks nothing for a page without widgets of addons, nor while the page is hidden', () => {
  knows()
  renderHook(() => useAddonWidgetsReread(pageOf(widget('lamp0001', 'device-tile', [101]))))
  vi.advanceTimersByTime(SAFETY_READ_MS)
  expect(page.reload).not.toHaveBeenCalled()
  renderHook(() => useAddonWidgetsReread(pageOf(addonWidget('clock001'))))
  visible('hidden')
  vi.advanceTimersByTime(SAFETY_READ_MS)
  expect(page.reload).not.toHaveBeenCalled()
  visible('visible')
  vi.advanceTimersByTime(SAFETY_READ_MS)
  expect(page.reload).toHaveBeenCalledOnce()
})
