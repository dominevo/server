// @vitest-environment jsdom
/**
 * The Devices layout choice: the address wins over what the browser remembers, a store that
 * throws falls back to the list, and choosing a view writes it into the address by replace.
 */
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEVICES_VIEW_STORAGE_KEY, useDevicesView } from '../devices-view-preference'

function renderView(entry: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
  )
  return renderHook(
    () => ({
      view: useDevicesView(),
      location: useLocation(),
      navigationType: useNavigationType(),
    }),
    { wrapper },
  )
}

describe('useDevicesView', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('defaults to the list', () => {
    expect(renderView('/devices').result.current.view[0]).toBe('list')
  })

  it('lets ?view= win over the remembered choice, both ways', () => {
    localStorage.setItem(DEVICES_VIEW_STORAGE_KEY, 'list')
    expect(renderView('/devices?view=integration').result.current.view[0]).toBe('integration')
    localStorage.setItem(DEVICES_VIEW_STORAGE_KEY, 'integration')
    expect(renderView('/devices?view=list').result.current.view[0]).toBe('list')
  })

  it('uses the remembered choice when the address says nothing', () => {
    localStorage.setItem(DEVICES_VIEW_STORAGE_KEY, 'integration')
    expect(renderView('/devices').result.current.view[0]).toBe('integration')
  })

  it('falls back to the list when the store throws, and still switches for the page', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderView('/devices')
    expect(result.current.view[0]).toBe('list')
    act(() => result.current.view[1]('integration'))
    expect(result.current.view[0]).toBe('integration')
  })

  it('writes the chosen view into the address by replace, keeping the other params', () => {
    const { result } = renderView('/devices?dlg=add-device')
    act(() => result.current.view[1]('integration'))
    expect(new URLSearchParams(result.current.location.search).get('view')).toBe('integration')
    expect(new URLSearchParams(result.current.location.search).get('dlg')).toBe('add-device')
    expect(result.current.navigationType).toBe('REPLACE')
    expect(localStorage.getItem(DEVICES_VIEW_STORAGE_KEY)).toBe('integration')
  })
})
