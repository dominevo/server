import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SelectorInlineList } from '../SelectorInlineList'
import { CAMERAS, DESKTOP, setWindowSize } from './selector-test-utils'

afterEach(cleanup)

function row(value: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-value="${value}"]`)
  if (el === null) throw new Error(`no row ${value}`)
  return el
}

describe('SelectorInlineList multi', () => {
  it('ticks and unticks rows through onChange, the owner keeps the value', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    const onChange = vi.fn()
    render(
      <SelectorInlineList
        kind="multi"
        label="Cameras"
        options={CAMERAS}
        value={['c1']}
        onChange={onChange}
        emptyMessage="none"
        labels={{ noMatches: 'no matches' }}
      />,
    )
    fireEvent.click(row('c2'))
    expect(onChange).toHaveBeenLastCalledWith(['c1', 'c2'])
    fireEvent.click(row('c1'))
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })

  it('does not toggle a disabled row', () => {
    const onChange = vi.fn()
    render(
      <SelectorInlineList
        kind="multi"
        label="Cameras"
        options={[{ value: 'a', label: 'A', disabled: true }]}
        value={[]}
        onChange={onChange}
        emptyMessage="none"
        labels={{ noMatches: 'no matches' }}
      />,
    )
    fireEvent.click(row('a'))
    expect(onChange).not.toHaveBeenCalled()
  })
})
