// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Lightbulb, Table } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ViewSwitch } from '../view-switch'

afterEach(cleanup)

describe('ViewSwitch', () => {
  it('marks the chosen option and reports a click', () => {
    const onChange = vi.fn<(id: 'table' | 'grid') => void>()
    render(
      <ViewSwitch
        ariaLabel="Layout"
        value="table"
        onChange={onChange}
        options={[
          { id: 'table', label: 'Table' },
          { id: 'grid', label: 'Grid' },
        ]}
        testId="layout"
      />,
    )
    const table = screen.getByRole('radio', { name: 'Table' })
    const grid = screen.getByRole('radio', { name: 'Grid' })
    expect(table.getAttribute('aria-checked')).toBe('true')
    expect(grid.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(grid)
    expect(onChange).toHaveBeenCalledWith('grid')
    expect(screen.getByTestId('layout-grid')).toBe(grid)
  })

  it('draws only the icons when asked, and keeps the name of an option without one', () => {
    render(
      <ViewSwitch
        ariaLabel="Layout"
        value="table"
        onChange={() => undefined}
        iconsOnly
        options={[
          { id: 'table', label: 'Table', icon: Table },
          { id: 'grid', label: 'Grid' },
        ]}
      />,
    )
    const table = screen.getByRole('radio', { name: 'Table' })
    expect(table.textContent).toBe('')
    expect(table.title).toBe('Table')
    expect(screen.getByRole('radio', { name: 'Grid' }).textContent).toBe('Grid')
  })

  it('renders nothing when there is only one option', () => {
    const { container } = render(
      <ViewSwitch
        ariaLabel="Layout"
        value="table"
        onChange={() => undefined}
        options={[{ id: 'table', label: 'Table' }]}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('keeps a lone option when allowSingle is set', () => {
    render(
      <ViewSwitch
        ariaLabel="Node"
        allowSingle
        value={undefined}
        onChange={() => undefined}
        options={[{ id: 'hub', label: 'hub', description: 'ready', trailing: <i>badge</i> }]}
        appearance="cards"
      />,
    )
    expect(screen.getByRole('radio', { name: /hub/ }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('ready')).toBeTruthy()
    expect(screen.getByText('badge')).toBeTruthy()
  })

  it('draws the icon of a card, and none for a card without one', () => {
    render(
      <ViewSwitch
        ariaLabel="Form"
        value="a"
        onChange={() => undefined}
        options={[
          { id: 'a', label: 'A', icon: Lightbulb },
          { id: 'b', label: 'B' },
        ]}
        appearance="cards"
      />,
    )
    expect(screen.getByRole('radio', { name: 'A' }).querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('radio', { name: 'B' }).querySelector('svg')).toBeNull()
  })

  it('does not report a click on a disabled option or a disabled group', () => {
    const onChange = vi.fn<(id: 'a' | 'b') => void>()
    const options = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B', disabled: true },
    ] as const
    const { rerender } = render(
      <ViewSwitch ariaLabel="G" value="a" onChange={onChange} options={options} />,
    )
    fireEvent.click(screen.getByRole('radio', { name: 'B' }))
    expect(onChange).not.toHaveBeenCalled()
    rerender(<ViewSwitch ariaLabel="G" value="a" onChange={onChange} options={options} disabled />)
    expect(screen.getByRole('radio', { name: 'A' }).hasAttribute('disabled')).toBe(true)
  })

  const three = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B', disabled: true },
    { id: 'c', label: 'C' },
  ] as const
  type Id = 'a' | 'b' | 'c'
  const key = (name: string, k: string): void => {
    fireEvent.keyDown(screen.getByRole('radio', { name }), { key: k })
  }

  it('moves the choice with the arrow keys, skipping disabled options and wrapping', () => {
    const onChange = vi.fn<(id: Id) => void>()
    const { rerender } = render(
      <ViewSwitch ariaLabel="G" value="a" onChange={onChange} options={three} />,
    )
    key('A', 'ArrowRight')
    expect(onChange).toHaveBeenLastCalledWith('c')
    rerender(<ViewSwitch ariaLabel="G" value="c" onChange={onChange} options={three} />)
    key('C', 'ArrowRight')
    expect(onChange).toHaveBeenLastCalledWith('a')
    key('C', 'ArrowLeft')
    expect(onChange).toHaveBeenLastCalledWith('a')
    rerender(<ViewSwitch ariaLabel="G" value="a" onChange={onChange} options={three} />)
    key('A', 'ArrowLeft')
    expect(onChange).toHaveBeenLastCalledWith('c')
    key('A', 'End')
    expect(onChange).toHaveBeenLastCalledWith('c')
    expect(onChange).toHaveBeenCalledTimes(5)
  })

  it('never reports the option that is already selected', () => {
    const onChange = vi.fn<(id: Id) => void>()
    render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        allowSingle
        onChange={onChange}
        options={[{ id: 'a', label: 'A' }]}
      />,
    )
    key('A', 'ArrowRight')
    key('A', 'Home')
    fireEvent.click(screen.getByRole('radio', { name: 'A' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('has exactly one tab stop', () => {
    render(<ViewSwitch ariaLabel="G" value="c" onChange={() => undefined} options={three} />)
    const stops = screen.getAllByRole('radio').filter((r) => r.getAttribute('tabindex') === '0')
    expect(stops.map((r) => r.textContent)).toEqual(['C'])
  })

  it('with no value nothing is checked; ArrowRight lands first, ArrowLeft last', () => {
    const onChange = vi.fn<(id: Id) => void>()
    render(<ViewSwitch ariaLabel="G" value={undefined} onChange={onChange} options={three} />)
    expect(
      screen.getAllByRole('radio').some((r) => r.getAttribute('aria-checked') === 'true'),
    ).toBe(false)
    key('A', 'ArrowRight')
    expect(onChange).toHaveBeenLastCalledWith('a')
    key('A', 'ArrowLeft')
    expect(onChange).toHaveBeenLastCalledWith('c')
  })

  it('Home and End jump to the first and last enabled option', () => {
    const onChange = vi.fn<(id: Id) => void>()
    render(<ViewSwitch ariaLabel="G" value="b" onChange={onChange} options={three} />)
    key('B', 'End')
    expect(onChange).toHaveBeenLastCalledWith('c')
    key('B', 'Home')
    expect(onChange).toHaveBeenLastCalledWith('a')
  })

  it('manual activation moves focus only; Enter (a click) picks', async () => {
    const onChange = vi.fn<(id: Id) => void>()
    render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        activation="manual"
        onChange={onChange}
        options={three}
      />,
    )
    screen.getByRole('radio', { name: 'A' }).focus()
    key('A', 'ArrowRight')
    expect(onChange).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'C' }))
    fireEvent.click(screen.getByRole('radio', { name: 'C' }))
    expect(onChange).toHaveBeenCalledWith('c')
  })

  it('option testId and controls override the defaults', () => {
    render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        testId="g"
        onChange={() => undefined}
        options={[
          { id: 'a', label: 'A', testId: 'custom-a', controls: 'panel-a' },
          { id: 'b', label: 'B' },
        ]}
      />,
    )
    const a = screen.getByRole('radio', { name: 'A' })
    expect(screen.getByTestId('custom-a')).toBe(a)
    expect(a.getAttribute('aria-controls')).toBe('panel-a')
    expect(screen.getByTestId('g-b')).toBe(screen.getByRole('radio', { name: 'B' }))
  })

  it('size touch is 36 px on a phone, 28 px from md up; compact stays 28 px', () => {
    const { rerender } = render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        size="touch"
        onChange={() => undefined}
        options={three}
      />,
    )
    expect(screen.getByRole('radio', { name: 'A' }).className).toMatch(/\bh-9\b.*\bmd:h-7\b/)
    rerender(<ViewSwitch ariaLabel="G" value="a" onChange={() => undefined} options={three} />)
    expect(screen.getByRole('radio', { name: 'A' }).className).not.toMatch(/\bh-9\b/)
  })

  it('size large is 44 px on a phone, in the text size of a form', () => {
    render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        size="large"
        onChange={() => undefined}
        options={three}
      />,
    )
    const { className } = screen.getByRole('radio', { name: 'A' })
    expect(className).toMatch(/\bh-11\b.*\btext-sm\b.*\bmd:h-9\b/)
    expect(className).not.toMatch(/\btext-xs\b/)
  })

  it('swatches name each dot by its label and mark the picked one', () => {
    const onChange = vi.fn<(id: Id) => void>()
    render(
      <ViewSwitch
        ariaLabel="Colour"
        appearance="swatches"
        value="b"
        onChange={onChange}
        options={[
          { id: 'a', label: 'Colour 1', swatchClassName: 'bg-primary' },
          { id: 'b', label: 'Colour 2', swatchClassName: 'bg-danger' },
          { id: 'c', label: 'Colour 3', swatchClassName: 'bg-success' },
        ]}
      />,
    )
    const picked = screen.getByRole('radio', { name: 'Colour 2' })
    expect(picked.getAttribute('aria-checked')).toBe('true')
    expect(picked.className).toMatch(/\bbg-danger\b/)
    // Room for the ring around the first dot: a scrolling form clips what is outside the group.
    expect(screen.getByRole('radiogroup').className).toMatch(/\bp-1\b/)
    expect(picked.querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('radio', { name: 'Colour 1' }).querySelector('svg')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Colour 3' }))
    expect(onChange).toHaveBeenCalledWith('c')
  })
  it('fill stretches the strip and shares the width; the default strip scrolls inside itself', () => {
    const opts = [
      { id: 'a', label: 'One' },
      { id: 'b', label: 'Two' },
    ]
    const { rerender } = render(
      <ViewSwitch options={opts} value="a" onChange={() => {}} ariaLabel="Mode" />,
    )
    const group = screen.getByRole('radiogroup')
    expect(group.className).toMatch(/\bmax-w-full\b/)
    expect(group.className).toMatch(/\boverflow-x-auto\b/)
    expect(group.className).not.toMatch(/(^| )w-full( |$)/)
    rerender(<ViewSwitch options={opts} value="a" onChange={() => {}} ariaLabel="Mode" fill />)
    expect(screen.getByRole('radiogroup').className).toMatch(/(^| )w-full( |$)/)
    expect(screen.getByRole('radio', { name: 'One' }).className).toMatch(/\bflex-1\b/)
  })
})
