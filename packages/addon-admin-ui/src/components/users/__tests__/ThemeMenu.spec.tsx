/**
 * The sidebar theme menu and the profile select set each mode through
 * `useThemeMode`, and mark the current one.
 */
import { selectOption, selectOptionLabels } from '@dominevo/ui-library/testing'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'

let mode: 'system' | 'light' | 'dark'
const setMode = vi.fn()

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useThemeMode: () => ({ mode, resolvedMode: 'dark', setMode, toggleMode: vi.fn() }),
  }
})

import { ThemeMenu } from '../ThemeMenu'
import { ThemeSelect } from '../ThemeSelect'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  setMode.mockReset()
  mode = 'dark'
})

function openMenu(): void {
  const trigger = screen.getByLabelText('Appearance')
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.click(trigger)
}

describe('ThemeMenu', () => {
  it.each([
    ['Automatic (system)', 'system'],
    ['Light', 'light'],
    ['Dark', 'dark'],
  ])('%s sets the %s mode', (name, value) => {
    mode = value === 'dark' ? 'light' : 'dark'
    render(<ThemeMenu triggerClassName="x" />)
    openMenu()
    fireEvent.click(screen.getByText(name))
    expect(setMode).toHaveBeenCalledWith(value)
  })

  it('marks the current mode', () => {
    mode = 'light'
    render(<ThemeMenu triggerClassName="x" />)
    openMenu()
    const items = screen.getAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
  })
})

describe('ThemeSelect', () => {
  it('offers the three modes and sets the picked one', () => {
    render(<ThemeSelect />)
    const select = screen.getByLabelText('Appearance')
    expect(selectOptionLabels(select)).toEqual(['Automatic (system)', 'Light', 'Dark'])
    selectOption(select, 'light')
    expect(setMode).toHaveBeenCalledWith('light')
  })
})
