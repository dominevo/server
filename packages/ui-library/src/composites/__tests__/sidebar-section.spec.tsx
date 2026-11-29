import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, renderHook, act, screen } from '@testing-library/react'
import { Camera } from 'lucide-react'
import { SidebarSectionGroup } from '../app-shell/sidebar-section'
import { useCollapsedSections } from '../../hooks/use-collapsed-sections'

beforeEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

function group(collapsed: boolean, forcedOpen: boolean, onToggle: () => void) {
  return (
    <SidebarSectionGroup
      label="Detection"
      icon={Camera}
      accent="detection"
      collapsed={collapsed}
      forcedOpen={forcedOpen}
      onToggle={onToggle}
    >
      <a href="/x">item</a>
    </SidebarSectionGroup>
  )
}

describe('SidebarSectionGroup', () => {
  it('toggles through the header and reports aria-expanded', () => {
    const onToggle = vi.fn()
    const { rerender } = render(group(false, false, onToggle))
    const header = screen.getByRole('button', { name: /detection/i })
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(header.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(header)
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(group(true, false, onToggle))
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('item').parentElement?.hidden).toBe(true)
  })

  it('stays open and ignores the header while forced open', () => {
    const onToggle = vi.fn()
    render(group(true, true, onToggle))
    const header = screen.getByRole('button', { name: /detection/i })
    expect(header.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(header)
    expect(onToggle).not.toHaveBeenCalled()
    expect(header.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText('item').parentElement?.hidden).toBe(false)
  })
})

describe('useCollapsedSections', () => {
  it('persists and restores the folded ids', () => {
    const first = renderHook(() => useCollapsedSections('k'))
    act(() => first.result.current.toggle('a'))
    expect(first.result.current.isCollapsed('a')).toBe(true)
    expect(window.localStorage.getItem('k')).toBe('["a"]')
    const second = renderHook(() => useCollapsedSections('k'))
    expect(second.result.current.isCollapsed('a')).toBe(true)
    act(() => second.result.current.toggle('a'))
    expect(second.result.current.isCollapsed('a')).toBe(false)
  })

  it('keeps working when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useCollapsedSections('k'))
    expect(result.current.isCollapsed('a')).toBe(false)
    act(() => result.current.toggle('a'))
    expect(result.current.isCollapsed('a')).toBe(true)
  })
})
