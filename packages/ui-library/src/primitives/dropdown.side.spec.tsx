/** `side="top"` anchors the menu's bottom edge above the trigger instead of its top edge below it. */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from './dropdown'

function open(side?: 'top' | 'bottom'): HTMLElement {
  render(
    <Dropdown>
      <DropdownTrigger>menu</DropdownTrigger>
      <DropdownContent side={side}>
        <DropdownItem>first</DropdownItem>
      </DropdownContent>
    </Dropdown>,
  )
  fireEvent.click(screen.getByText('menu'))
  return screen.getByRole('menu')
}

describe('DropdownContent side', () => {
  it('opens below the trigger by default', () => {
    const menu = open()
    expect(menu.style.top).not.toBe('')
    expect(menu.style.bottom).toBe('')
  })

  it('opens above the trigger with side="top"', () => {
    const menu = open('top')
    expect(menu.style.bottom).not.toBe('')
    expect(menu.style.top).toBe('')
  })
})
