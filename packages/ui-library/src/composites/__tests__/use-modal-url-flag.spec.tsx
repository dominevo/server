// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useItemFormUrl, useModalUrlFlag } from '../use-item-form-url'

function nextPopstate(): Promise<void> {
  return new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true }),
  )
}

describe('useModalUrlFlag', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/page?tab=x')
  })

  it('opening pushes ONE entry and Back closes the modal, staying on the page', async () => {
    const start = window.history.length
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    expect(result.current.open).toBe(false)
    act(() => result.current.openModal())
    expect(result.current.open).toBe(true)
    expect(window.history.length).toBe(start + 1)
    expect(window.location.search).toContain('wizard=1')
    expect(window.location.search).toContain('tab=x')

    const popped = nextPopstate()
    act(() => window.history.back())
    await popped
    await new Promise((r) => setTimeout(r, 50))
    await waitFor(() => expect(result.current.open).toBe(false))
    expect(window.location.pathname).toBe('/page')
    expect(window.location.search).toBe('?tab=x')
  })

  it('close() goes back over the entry it pushed, so no stale entry is left', async () => {
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    act(() => result.current.openModal())
    const popped = nextPopstate()
    act(() => result.current.close())
    await popped
    await new Promise((r) => setTimeout(r, 50))
    await waitFor(() => expect(result.current.open).toBe(false))
    expect(window.location.search).toBe('?tab=x')
    expect(window.history.state).toBeNull()
  })

  it('a double close (Esc and the X in one tick) goes back ONCE', async () => {
    window.history.pushState(null, '', '/page?tab=x&before=1')
    window.history.pushState(null, '', '/page?tab=x')
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    act(() => result.current.openModal())
    const popped = nextPopstate()
    act(() => {
      result.current.close()
      result.current.close()
    })
    await popped
    await new Promise((r) => setTimeout(r, 50))
    await waitFor(() => expect(result.current.open).toBe(false))
    expect(window.location.search).toBe('?tab=x')
  })

  it('close() with the modal already shut does not navigate', () => {
    window.history.pushState(null, '', '/page?tab=x&other=1')
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    act(() => result.current.close())
    expect(window.location.search).toBe('?tab=x&other=1')
  })

  it('a deep link (no pushed entry) closes by replacing the param, not by going back', () => {
    window.history.replaceState(null, '', '/page?tab=x&wizard=1')
    const before = window.history.length
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    expect(result.current.open).toBe(true)
    act(() => result.current.close())
    expect(result.current.open).toBe(false)
    expect(window.location.search).toBe('?tab=x')
    expect(window.history.length).toBe(before)
  })

  it('nested modals: Back closes only the top one', async () => {
    const outer = renderHook(() => useModalUrlFlag('device'))
    const inner = renderHook(() => useModalUrlFlag('sub'))
    act(() => outer.result.current.openModal())
    act(() => inner.result.current.openModal())
    expect(outer.result.current.open).toBe(true)
    expect(inner.result.current.open).toBe(true)
    const popped = nextPopstate()
    act(() => window.history.back())
    await popped
    await new Promise((r) => setTimeout(r, 50))
    await waitFor(() => expect(inner.result.current.open).toBe(false))
    expect(outer.result.current.open).toBe(true)
  })
})

describe('useItemFormUrl push close guard', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/page?tab=x')
  })

  it('a double close goes back once', async () => {
    window.history.pushState(null, '', '/page?tab=x&before=1')
    window.history.pushState(null, '', '/page?tab=x')
    const { result } = renderHook(() => useItemFormUrl({ push: true, editKey: 'block' }))
    act(() => result.current.openEdit('abc'))
    const popped = nextPopstate()
    act(() => {
      result.current.close()
      result.current.close()
    })
    await popped
    await new Promise((r) => setTimeout(r, 50))
    await waitFor(() => expect(result.current.state.mode).toBe('closed'))
    expect(window.location.search).toBe('?tab=x')
  })
})

describe('useModalUrlFlag swapTo', () => {
  it('hands over on the same entry; Back from the second lands on the page', async () => {
    window.history.replaceState(null, '', '/page?tab=x')
    const scan = renderHook(() => useModalUrlFlag('scan'))
    const wizard = renderHook(() => useModalUrlFlag('wizard'))
    act(() => scan.result.current.openModal())
    const length = window.history.length
    act(() => scan.result.current.swapTo('wizard'))
    expect(window.history.length).toBe(length)
    expect(scan.result.current.open).toBe(false)
    expect(wizard.result.current.open).toBe(true)
    const popped = nextPopstate()
    act(() => wizard.result.current.close())
    await popped
    await waitFor(() => expect(wizard.result.current.open).toBe(false))
    expect(window.location.search).toBe('?tab=x')
  })
})

describe('useModalUrlFlag with a subject', () => {
  it('carries the value, a reload shows it, switching subject pushes again', () => {
    window.history.replaceState(null, '', '/page?device=7')
    const { result } = renderHook(() => useModalUrlFlag('device'))
    expect(result.current.value).toBe('7')
    act(() => result.current.openModal('9'))
    expect(result.current.value).toBe('9')
    expect(window.location.search).toBe('?device=9')
    expect(window.history.state).not.toBeNull()
  })
})
