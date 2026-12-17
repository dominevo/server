// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfigColorFieldControl, normalizeHexColor } from '../config-color-field'

expect.extend(jestDomMatchers)

describe('normalizeHexColor', () => {
  it('spells one colour one way: uppercase #RRGGBB', () => {
    expect(normalizeHexColor('#3b82f6')).toBe('#3B82F6')
    expect(normalizeHexColor('3b82f6')).toBe('#3B82F6')
    expect(normalizeHexColor(' #3B82F6 ')).toBe('#3B82F6')
  })

  it('refuses a short code, an alpha channel and a non-hex digit', () => {
    expect(normalizeHexColor('#3B8')).toBeNull()
    expect(normalizeHexColor('#3B82F680')).toBeNull()
    expect(normalizeHexColor('#3B82FG')).toBeNull()
    expect(normalizeHexColor('')).toBeNull()
  })
})

describe('ConfigColorFieldControl', () => {
  it('writes a complete typed colour upper-cased, and nothing for a half-typed one', () => {
    const onChange = vi.fn()
    render(<ConfigColorFieldControl value="#000000" onChange={onChange} />)
    const code = screen.getByLabelText('Colour code')
    fireEvent.change(code, { target: { value: '#3b82' } })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('six hex digits')
    fireEvent.change(code, { target: { value: '#3b82f6' } })
    expect(onChange).toHaveBeenCalledWith('#3B82F6')
  })

  it('a swatch writes its colour and shows which one is current', () => {
    const onChange = vi.fn()
    render(
      <ConfigColorFieldControl
        value="#17A2B8"
        swatches={['#17a2b8', '#FD7E14']}
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('button', { name: 'Use #17A2B8' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Use #FD7E14' }))
    expect(onChange).toHaveBeenCalledWith('#FD7E14')
  })

  it('leaving the box puts the stored colour back', () => {
    render(<ConfigColorFieldControl value="#17A2B8" onChange={() => undefined} />)
    const code = screen.getByLabelText('Colour code')
    fireEvent.change(code, { target: { value: '#12' } })
    fireEvent.blur(code)
    expect(code).toHaveValue('#17A2B8')
  })

  it('an unset colour shows the unset state and writes nothing until one is picked', () => {
    const onChange = vi.fn()
    render(<ConfigColorFieldControl value={undefined} onChange={onChange} />)
    expect(screen.getByText('No colour set. Pick one or type a code.')).toBeInTheDocument()
    expect(screen.getByLabelText('Colour code')).toHaveValue('')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows a stored colour in the spelling it has, and upper-cases only what is written', () => {
    render(<ConfigColorFieldControl value="#11a64c" onChange={vi.fn()} />)
    expect(screen.getByLabelText('Colour code')).toHaveValue('#11a64c')
  })
})
