import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PopoverButton } from '../parts/PopoverButton'
import { CardGatingProvider } from '../shell/gating'

function Subject(): ReactElement {
  return (
    <PopoverButton label="Vertical" ariaLabel="Vertical axis" testId="axis">
      <span>panel body</span>
    </PopoverButton>
  )
}

describe('PopoverButton', () => {
  it('opens a labelled dialog and closes on Escape and on an outside press', () => {
    render(
      <div>
        <Subject />
        <p>outside</p>
      </div>,
    )
    expect(screen.queryByText('panel body')).toBeNull()
    fireEvent.click(screen.getByTestId('axis'))
    expect(screen.getByRole('dialog', { name: 'Vertical axis' })).toBeTruthy()
    expect(screen.getByText('panel body')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('panel body')).toBeNull()
    fireEvent.click(screen.getByTestId('axis'))
    fireEvent.mouseDown(screen.getByText('outside'))
    expect(screen.queryByText('panel body')).toBeNull()
  })

  it('a blocked card cannot open the panel: the trigger is disabled and says why', () => {
    render(
      <CardGatingProvider value={{ blocked: true, reason: 'Device offline' }}>
        <Subject />
      </CardGatingProvider>,
    )
    const trigger = screen.getByTestId('axis')
    expect((trigger as HTMLButtonElement).disabled).toBe(true)
    expect(trigger.getAttribute('title')).toBe('Device offline')
    fireEvent.click(trigger)
    expect(screen.queryByText('panel body')).toBeNull()
  })
})
