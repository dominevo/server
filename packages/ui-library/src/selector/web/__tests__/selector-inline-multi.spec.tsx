import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SelectorInlineList } from '../SelectorInlineList'
import { Selector } from '../Selector'
import { CAMERAS, DESKTOP, setWindowSize } from './selector-test-utils'

afterEach(cleanup)

describe('SelectorInlineList multi', () => {
  it('ticks and unticks a row, keeping the owner in charge of the value', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    const onChange = vi.fn()
    render(
      <SelectorInlineList
        kind="multi"
        label="Cameras"
        options={CAMERAS}
        value={[CAMERAS[0]?.value ?? '']}
        onChange={onChange}
        emptyMessage="none"
        labels={{ noMatches: 'no match' }}
      />,
    )
    const [first, second] = screen.getAllByRole('option')
    if (first === undefined || second === undefined) throw new Error('rows missing')
    expect(first.getAttribute('aria-selected')).toBe('true')
    expect(second.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(second)
    expect(onChange).toHaveBeenLastCalledWith([CAMERAS[0]?.value, CAMERAS[1]?.value])
    fireEvent.click(first)
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe('Selector multi summary', () => {
  it('shows the host-worded summary on the trigger instead of the count', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    render(
      <Selector
        kind="multi"
        emptyMeans="none"
        label="Points"
        summary="Points 1/2"
        options={CAMERAS}
        value={[CAMERAS[0]?.value ?? '']}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    expect(screen.getByTestId('sel').textContent).toBe('Points 1/2')
  })
})
