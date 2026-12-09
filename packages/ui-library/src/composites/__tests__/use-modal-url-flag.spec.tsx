// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { isFormOpenEntry, useUrlQueryParam } from '../../hooks/use-url-query'
import { renderHook, act, waitFor } from '@testing-library/react'
import {
  useItemFormUrl,
  useModalUrlFlag,
  useModalUrlOpenState,
  useModalUrlSlot,
} from '../use-item-form-url'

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

describe('useModalUrlSlot', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/page?tab=x')
  })

  it('only the instance named in the param is open; Back closes it', async () => {
    const a = renderHook(() => useModalUrlSlot('dlg', 'a'))
    const b = renderHook(() => useModalUrlSlot('dlg', 'b'))
    act(() => b.result.current.openModal())
    expect(window.location.search).toContain('dlg=b')
    expect(a.result.current.open).toBe(false)
    expect(b.result.current.open).toBe(true)
    const popped = nextPopstate()
    act(() => window.history.back())
    await popped
    await waitFor(() => expect(b.result.current.open).toBe(false))
    expect(window.location.search).toBe('?tab=x')
  })

  it('close() of a slot that is not the open one does nothing', () => {
    const a = renderHook(() => useModalUrlSlot('dlg', 'a'))
    const b = renderHook(() => useModalUrlSlot('dlg', 'b'))
    act(() => b.result.current.openModal())
    act(() => a.result.current.close())
    expect(b.result.current.open).toBe(true)
  })
})

describe('useModalUrlOpenState', () => {
  it('behaves like useState<boolean> but owns a history entry', async () => {
    window.history.replaceState(null, '', '/page')
    const { result } = renderHook(() => useModalUrlOpenState('dlg', 'row-1'))
    expect(result.current[0]).toBe(false)
    act(() => result.current[1](true))
    expect(result.current[0]).toBe(true)
    const popped = nextPopstate()
    act(() => result.current[1](false))
    await popped
    await waitFor(() => expect(result.current[0]).toBe(false))
    expect(window.location.search).toBe('')
  })
})

describe('use-modal-url-flag review fixes', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/page?tab=x')
  })

  it('swapTo on a deep link (not an open entry) replaces: Back never reopens the first modal', async () => {
    window.history.replaceState(null, '', '/page?tab=x&scan=1')
    const scan = renderHook(() => useModalUrlFlag('scan'))
    const wizard = renderHook(() => useModalUrlFlag('wizard'))
    const length = window.history.length
    act(() => scan.result.current.swapTo('wizard'))
    expect(window.history.length).toBe(length)
    expect(wizard.result.current.open).toBe(true)
    expect(window.location.search).toBe('?tab=x&wizard=1')
    const popped = nextPopstate()
    act(() => window.history.back())
    await popped
    expect(scan.result.current.open).toBe(false)
  })

  it('re-opening the same modal inside the pending back window ends open', async () => {
    window.history.pushState(null, '', '/page?tab=x&before=1')
    window.history.pushState(null, '', '/page?tab=x')
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    act(() => result.current.openModal())
    act(() => {
      result.current.close()
      result.current.openModal()
    })
    await waitFor(() => expect(window.location.search).toBe('?tab=x&wizard=1'))
    await new Promise((r) => setTimeout(r, 50))
    expect(result.current.open).toBe(true)
    expect(window.location.search).toBe('?tab=x&wizard=1')
  })

  it('opening ANOTHER modal inside the pending back window opens it after the back', async () => {
    window.history.pushState(null, '', '/page?tab=x&before=1')
    window.history.pushState(null, '', '/page?tab=x')
    const a = renderHook(() => useModalUrlFlag('a'))
    const b = renderHook(() => useModalUrlFlag('b'))
    act(() => a.result.current.openModal())
    act(() => {
      a.result.current.close()
      b.result.current.openModal()
    })
    await waitFor(() => expect(b.result.current.open).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    expect(a.result.current.open).toBe(false)
    expect(b.result.current.open).toBe(true)
  })

  it('close, open, close in one window ends closed', async () => {
    window.history.pushState(null, '', '/page?tab=x&before=1')
    window.history.pushState(null, '', '/page?tab=x')
    const { result } = renderHook(() => useModalUrlFlag('wizard'))
    act(() => result.current.openModal())
    act(() => {
      result.current.close()
      result.current.openModal()
      result.current.close()
    })
    await new Promise((r) => setTimeout(r, 80))
    expect(result.current.open).toBe(false)
  })

  it('another param written while the modal is open keeps the open-entry marker, so close still goes back', async () => {
    const modal = renderHook(() => useModalUrlFlag('wizard'))
    const other = renderHook(() => useUrlQueryParam('view'))
    act(() => modal.result.current.openModal())
    act(() => other.result.current[1]('grid'))
    expect(window.location.search).toContain('view=grid')
    const popped = nextPopstate()
    act(() => modal.result.current.close())
    await popped
    await waitFor(() => expect(modal.result.current.open).toBe(false))
    expect(window.location.search).toBe('?tab=x')
  })

  it('a react-router style replaceState of the open entry keeps the marker', () => {
    const modal = renderHook(() => useModalUrlFlag('wizard'))
    act(() => modal.result.current.openModal())
    act(() =>
      window.history.replaceState({ usr: null, key: 'k', idx: 3 }, '', '/page?tab=x&wizard=1&z=1'),
    )
    expect(isFormOpenEntry()).toBe(true)
  })

  it('openModal can consume a param in the same step (replace it away, then push)', () => {
    window.history.replaceState(null, '', '/page?tab=x&add=1')
    const { result } = renderHook(() => useModalUrlFlag('add-device'))
    act(() => result.current.openModal('1', { consume: ['add'] }))
    expect(window.location.search).toBe('?tab=x&add-device=1')
    expect(isFormOpenEntry()).toBe(true)
    act(() => window.history.back())
  })
})

describe('a parent close with a nested modal open (planning#1069)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/page')
  })

  it('closing the parent removes the nested entry too', async () => {
    const parent = renderHook(() => useModalUrlFlag('dlg'))
    const child = renderHook(() => useModalUrlFlag('sub'))
    act(() => parent.result.current.openModal('a'))
    act(() => child.result.current.openModal('b'))
    act(() => parent.result.current.close())
    await waitFor(() => expect(parent.result.current.open).toBe(false))
    expect(child.result.current.open).toBe(false)
    expect(window.location.pathname).toBe('/page')
    expect(window.location.search).toBe('')
  })

  it('a child close then a parent close in the same tick closes both', async () => {
    const parent = renderHook(() => useModalUrlFlag('dlg'))
    const child = renderHook(() => useModalUrlFlag('sub'))
    act(() => parent.result.current.openModal('a'))
    act(() => child.result.current.openModal('b'))
    act(() => {
      child.result.current.close()
      parent.result.current.close()
    })
    await waitFor(() => expect(parent.result.current.open).toBe(false))
    expect(child.result.current.open).toBe(false)
    expect(window.location.search).toBe('')
  })

  it('on a deep link the parent close drops the nested param as well', () => {
    window.history.replaceState(null, '', '/deep-link?dlg=a&sub=b')
    const parent = renderHook(() => useModalUrlFlag('dlg'))
    act(() => parent.result.current.close())
    expect(window.location.search).toBe('')
  })
})
