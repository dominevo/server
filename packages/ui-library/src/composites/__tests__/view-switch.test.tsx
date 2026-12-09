// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

  it('moves the choice with the arrow keys, skipping disabled options', () => {
    const onChange = vi.fn<(id: 'a' | 'b' | 'c') => void>()
    render(
      <ViewSwitch
        ariaLabel="G"
        value="a"
        onChange={onChange}
        options={[
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B', disabled: true },
          { id: 'c', label: 'C' },
        ]}
      />,
    )
    fireEvent.keyDown(screen.getByRole('radio', { name: 'A' }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('c')
    fireEvent.keyDown(screen.getByRole('radio', { name: 'A' }), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith('c')
  })
})
